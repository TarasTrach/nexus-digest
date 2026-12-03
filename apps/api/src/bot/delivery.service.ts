import { Injectable, Logger } from '@nestjs/common';
import { InjectBot } from 'nestjs-telegraf';
import { Markup, Telegraf } from 'telegraf';
import { PrismaService } from '../prisma/prisma.service';
import { bt, topicName } from '../i18n/bot.i18n';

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
  ) {}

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

    const userId = digest.userId ? Number(digest.userId) : null;
    if (!userId) {
      this.logger.warn(`Digest ${digestId} has no userId; cannot deliver`);
      return;
    }

    const lang = digest.language;
    if (digest.items.length === 0) {
      await this.bot.telegram.sendMessage(userId, bt(lang, 'emptyDigest'));
      await this.markDelivered(digestId);
      return;
    }

    // Build overview blocks (section header + compact item line).
    const blocks: string[] = [
      `🗞 <b>${esc(bt(lang, 'digestTitle'))}</b> · ${digest.items.length} ${esc(bt(lang, 'newsWord'))}\n`,
    ];
    let currentTopic = '';
    digest.items.forEach((item, i) => {
      let block = '';
      if (item.topicKey !== currentTopic) {
        currentTopic = item.topicKey;
        block += `\n<b>▌ ${esc(topicName(lang, item.topicKey))}</b>\n`;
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
  async sendItemDetails(itemId: string, recipientId: number): Promise<void> {
    const item = await this.prisma.digestItem.findUnique({
      where: { id: itemId },
      include: { digest: { select: { language: true } } },
    });
    if (!item) return;

    const lang = item.digest.language;
    const links = await this.sourceLinks(item.sourcePostIds);
    let msg = `<b>${esc(item.title)}</b>\n<i>${esc(topicName(lang, item.topicKey))} · 📡 ${item.sourceCount} ${esc(
      bt(lang, 'sourcesWord'),
    )}</i>\n\n`;
    msg += `${esc(item.summary)}\n`;
    if (item.details) msg += `\n${esc(item.details)}\n`;
    if (links) msg += `\n${links}`;

    await this.bot.telegram.sendMessage(recipientId, truncate(msg, 4096), {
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

  // sourcePostIds are persisted best-first (representative, then biggest channels),
  // so the first few are the strongest confirmations — keep their order.
  private async sourceLinks(sourcePostIds: string[]): Promise<string> {
    if (sourcePostIds.length === 0) return '';
    const ids = sourcePostIds.slice(0, MAX_SOURCE_LINKS);
    const posts = await this.prisma.post.findMany({
      where: { id: { in: ids } },
      select: { id: true, tgMessageId: true, channel: { select: { username: true } } },
    });
    const byId = new Map(posts.map((p) => [p.id, p]));
    const links = ids
      .map((id) => byId.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.channel.username))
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
