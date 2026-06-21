import { Injectable } from '@nestjs/common';
import type { Channel } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MtprotoClientService } from '../mtproto/mtproto.client.service';

@Injectable()
export class ChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: MtprotoClientService,
  ) {}

  list(): Promise<Channel[]> {
    return this.prisma.channel.findMany({ orderBy: { title: 'asc' } });
  }

  async addByUsername(input: string): Promise<Channel> {
    const username = input
      .trim()
      .replace(/^https?:\/\/t\.me\//i, '')
      .replace(/^@/, '');
    if (!username) throw new Error('Порожнє імʼя каналу');

    await this.mtproto.ensureStarted();
    const chat = await this.mtproto.getClient().getChat(username);

    const channel = await this.prisma.channel.upsert({
      where: { tgId: BigInt(chat.id) },
      update: { username: chat.username ?? null, title: chat.title ?? username, isActive: true },
      create: {
        tgId: BigInt(chat.id),
        username: chat.username ?? null,
        title: chat.title ?? username,
        isActive: true,
        userId: process.env.DIGEST_USER_ID || null,
      },
    });
    await this.prisma.ingestState.upsert({
      where: { channelId: channel.id },
      update: {},
      create: { channelId: channel.id, lastMessageId: 0 },
    });
    return channel;
  }

  async toggle(id: string): Promise<Channel | null> {
    const channel = await this.prisma.channel.findUnique({ where: { id } });
    if (!channel) return null;
    return this.prisma.channel.update({
      where: { id },
      data: { isActive: !channel.isActive },
    });
  }

  async remove(id: string): Promise<void> {
    await this.prisma.channel.delete({ where: { id } }).catch(() => undefined);
  }
}
