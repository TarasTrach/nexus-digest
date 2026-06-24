import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { Channel } from '@prisma/client';
import type { ChannelDto, ChannelSearchResultDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { ChannelsService } from '../channels/channels.service';

function toDto(c: Channel): ChannelDto {
  return {
    id: c.id,
    tgId: c.tgId.toString(),
    username: c.username,
    title: c.title,
    isActive: c.isActive,
    subscribers: c.subscribers,
    avatar: c.avatar,
    addedAt: c.addedAt.toISOString(),
  };
}

@UseGuards(InitDataGuard)
@Controller('api/channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  async list(): Promise<ChannelDto[]> {
    return (await this.channels.list()).map(toDto);
  }

  @Get('search')
  async search(@Query('q') q: string): Promise<ChannelSearchResultDto[]> {
    const results = await this.channels.search(q ?? '');
    const added = new Set((await this.channels.list()).map((c) => c.tgId.toString()));
    return results.map((r) => ({ ...r, added: added.has(r.tgId) }));
  }

  @Post()
  async add(@Body('username') username: string): Promise<ChannelDto> {
    if (!username?.trim()) throw new BadRequestException('username is required');
    try {
      return toDto(await this.channels.addByUsername(username));
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

  @Patch(':id')
  async setActive(@Param('id') id: string, @Body('isActive') isActive: boolean): Promise<ChannelDto> {
    const updated = await this.channels.setActive(id, !!isActive);
    if (!updated) throw new BadRequestException('Channel not found');
    return toDto(updated);
  }

  @Delete(':id')
  async remove(@Param('id') id: string): Promise<{ ok: true }> {
    await this.channels.remove(id);
    return { ok: true };
  }
}
