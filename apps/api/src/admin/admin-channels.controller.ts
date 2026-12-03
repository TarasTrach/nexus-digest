import { BadRequestException, Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import type { AdminChannelDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelsService } from '../channels/channels.service';
import { AdminGuard } from './admin.guard';
import { toAdminChannelDto } from './admin.util';

@UseGuards(AdminGuard)
@Controller('admin/channels')
export class AdminChannelsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
  ) {}

  @Get()
  async list(): Promise<AdminChannelDto[]> {
    const rows = await this.prisma.channel.findMany({ orderBy: { title: 'asc' } });
    return rows.map(toAdminChannelDto);
  }

  @Post()
  async add(@Body('username') username: string): Promise<AdminChannelDto> {
    if (!username?.trim()) throw new BadRequestException('username is required');
    try {
      const channel = await this.channels.ensureGlobalChannel(username);
      return toAdminChannelDto(channel);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }
}
