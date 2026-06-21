import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectBot } from 'nestjs-telegraf';
import { Telegraf } from 'telegraf';
import { PrismaService } from '../prisma/prisma.service';

const MAX_MESSAGE_LEN = 3800;
const MAX_SOURCE_LINKS = 3;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
      await this.bot.telegram.sendMessage(
        userId,
        'Сьогодні новин для дайджесту не знайшлося.',
      );
      await this.markDelivered(digestId);
      return;
    }

    const header = `🗞 <b>Дайджест</b> · ${digest.items.length} новин\n`;
    const blocks: string[] = [];
    let currentSection = '';

    for (const item of digest.items) {
      let block = '';
      if (item.section !== currentSection) {
        currentSection = item.section;
        block += `\n<b>▌ ${esc(item.section)}</b>\n\n`;
      }
      block += `<b>${esc(item.title)}</b>\n${esc(item.summary)}\n`;
      if (item.details) {
        block += `<blockquote expandable>${esc(item.details)}</blockquote>\n`;
      }
      const links = await this.sourceLinks(item.sourcePostIds);
      block += `📡 ${item.sourceCount}${links ? ' · ' + links : ''}\n`;
      blocks.push(block);
    }

    const messages = this.pack(header, blocks);
    for (const msg of messages) {
      await this.bot.telegram.sendMessage(userId, msg, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
    }

    await this.markDelivered(digestId);
    this.logger.log(`Delivered digest ${digestId} (${digest.items.length} items) to ${userId}`);
  }

  private async markDelivered(digestId: string): Promise<void> {
    await this.prisma.digest.update({
      where: { id: digestId },
      data: { deliveredAt: new Date(), status: 'delivered' },
    });
  }

  /** Build up to MAX_SOURCE_LINKS t.me links for the cluster's source posts. */
  private async sourceLinks(sourcePostIds: string[]): Promise<string> {
    if (sourcePostIds.length === 0) return '';
    const posts = await this.prisma.post.findMany({
      where: { id: { in: sourcePostIds.slice(0, MAX_SOURCE_LINKS) } },
      select: { tgMessageId: true, channel: { select: { username: true } } },
    });
    const links = posts
      .filter((p) => p.channel.username)
      .map(
        (p, i) =>
          `<a href="https://t.me/${p.channel.username}/${p.tgMessageId}">${i + 1}</a>`,
      );
    return links.length ? `🔗 ${links.join(' ')}` : '';
  }

  /** Greedily pack blocks into messages under the length limit; first message gets the header. */
  private pack(header: string, blocks: string[]): string[] {
    const messages: string[] = [];
    let current = header;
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
