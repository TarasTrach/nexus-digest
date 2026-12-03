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
import type { User } from '@prisma/client';
import type { ChannelDto, ChannelSearchResultDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { CurrentUser } from './tg-user.decorator';
import { ChannelsService, UserChannelView } from '../channels/channels.service';

function toDto(c: UserChannelView): ChannelDto {
  return {
    id: c.id,
    tgId: c.tgId.toString(),
    username: c.username,
    title: c.title,
    isActive: c.followActive,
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
  async list(@CurrentUser() user: User): Promise<ChannelDto[]> {
    return (await this.channels.listForUser(user.id)).map(toDto);
  }

  @Get('search')
  async search(
    @CurrentUser() user: User,
    @Query('q') q: string,
  ): Promise<ChannelSearchResultDto[]> {
    const results = await this.channels.search(q ?? '');
    const followed = await this.channels.followedTgIds(user.id);
    return results.map((r) => ({ ...r, added: followed.has(r.tgId) }));
  }

  @Post()
  async add(@CurrentUser() user: User, @Body('username') username: string): Promise<ChannelDto> {
    if (!username?.trim()) throw new BadRequestException('username is required');
    try {
      const channel = await this.channels.addByUsername(username, user.id);
      return toDto({ ...channel, followActive: true });
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

  @Patch(':id')
  async setActive(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body('isActive') isActive: boolean,
  ): Promise<ChannelDto> {
    const updated = await this.channels.setActive(id, !!isActive, user.id);
    if (!updated) throw new BadRequestException('Channel not found');
    return toDto(updated);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: User, @Param('id') id: string): Promise<{ ok: true }> {
    await this.channels.remove(id, user.id);
    return { ok: true };
  }
}
