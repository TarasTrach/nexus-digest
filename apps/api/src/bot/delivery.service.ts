import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectBot } from 'nestjs-telegraf';
import { Markup, Telegraf } from 'telegraf';
import { PrismaService } from '../prisma/prisma.service';

const MAX_MESSAGE_LEN = 3800;
const OVERVIEW_SUMMARY_LEN = 160;
const MAX_SOURCE_LINKS = 3;
const BUTTONS_PER_ROW = 5;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    @InjectBot() private readonly bot: Telegraf,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private get userId(): number {
    return Number(this.config.get<string>('DIGEST_USER_ID'));
  }

  /** Send the compact overview (one message when it fits) with per-item detail buttons. */
  async deliver(digestId: string): Promise<void> {
    const digest = await this.prisma.digest.findUnique({
      where: { id: digestId },
      include: { items: { orderBy: { order: 'asc' } } },
    });
    if (!digest) {
      this.logger.warn(`Digest ${digestId} not found for delivery`);
      return;
    }

    const userId = this.userId;
    if (!userId) {
      this.logger.warn('DIGEST_USER_ID is not set; cannot deliver');
      return;
    }

    if (digest.items.length === 0) {
      await this.bot.telegram.sendMessage(userId, 'Сьогодні новин для дайджесту не знайшлося.');
      await this.markDelivered(digestId);
      return;
    }

    // Build overview blocks (section header + compact item line).
    const blocks: string[] = [`🗞 <b>Дайджест</b> · ${digest.items.length} новин\n`];
    let currentSection = '';
    digest.items.forEach((item, i) => {
      let block = '';
      if (item.section !== currentSection) {
        currentSection = item.section;
        block += `\n<b>▌ ${esc(item.section)}</b>\n`;
      }
      block += `\n${i + 1}. <b>${esc(item.title)}</b>  📡${item.sourceCount}\n${esc(
        truncate(item.summary, OVERVIEW_SUMMARY_LEN),
      )}\n`;
      blocks.push(block);
    });

    // Number buttons (rows of BUTTONS_PER_ROW) → tap to expand details.
    const buttons = digest.items.map((item, i) =>
      Markup.button.callback(String(i + 1), `di:${item.id}`),
    );
    const rows: (typeof buttons)[] = [];
    for (let i = 0; i < buttons.length; i += BUTTONS_PER_ROW) {
      rows.push(buttons.slice(i, i + BUTTONS_PER_ROW));
    }
    const keyboard = Markup.inlineKeyboard(rows);

    const messages = this.pack(blocks);
    for (let i = 0; i < messages.length; i++) {
      const isLast = i === messages.length - 1;
      await this.bot.telegram.sendMessage(userId, messages[i], {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        // Detail buttons attach to the last overview message.
        ...(isLast ? keyboard : {}),
      });
    }

    await this.markDelivered(digestId);
    this.logger.log(`Delivered digest ${digestId} (${digest.items.length} items) to ${userId}`);
  }

  /** Send the full multi-level details for one item (used by the detail buttons). */
  async sendItemDetails(itemId: string): Promise<void> {
    const item = await this.prisma.digestItem.findUnique({ where: { id: itemId } });
    if (!item) return;

    const links = await this.sourceLinks(item.sourcePostIds);
    let msg = `<b>${esc(item.title)}</b>\n<i>${esc(item.section)} · 📡 ${item.sourceCount} джерел</i>\n\n`;
    msg += `${esc(item.summary)}\n`;
    if (item.details) msg += `\n${esc(item.details)}\n`;
    if (links) msg += `\n${links}`;

    await this.bot.telegram.sendMessage(this.userId, truncate(msg, 4096), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  }

  private async markDelivered(digestId: string): Promise<void> {
    await this.prisma.digest.update({
      where: { id: digestId },
      data: { deliveredAt: new Date(), status: 'delivered' },
    });
  }

  private async sourceLinks(sourcePostIds: string[]): Promise<string> {
    if (sourcePostIds.length === 0) return '';
    const posts = await this.prisma.post.findMany({
      where: { id: { in: sourcePostIds.slice(0, MAX_SOURCE_LINKS) } },
      select: { tgMessageId: true, channel: { select: { username: true } } },
    });
    const links = posts
      .filter((p) => p.channel.username)
      .map((p, i) => `<a href="https://t.me/${p.channel.username}/${p.tgMessageId}">${i + 1}</a>`);
    return links.length ? `🔗 ${links.join(' ')}` : '';
  }

  private pack(blocks: string[]): string[] {
    const messages: string[] = [];
    let current = '';
    for (const block of blocks) {
      if (current.length + block.length > MAX_MESSAGE_LEN && current.trim().length > 0) {
        messages.push(current);
        current = '';
      }
      current += block;
    }
    if (current.trim().length > 0) messages.push(current);
    return messages;
  }
}
