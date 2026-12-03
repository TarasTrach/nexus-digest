import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type {
  AdminBulkImportInput,
  AdminBulkImportStartedDto,
  AdminChannelDto,
  AdminImportJobDto,
  AdminSegmentChannelDto,
  AdminSegmentChannelInput,
  AdminSegmentDto,
  AdminSegmentInput,
  ChannelSearchResultDto,
} from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelsService } from '../channels/channels.service';
import { CHANNEL_IMPORT_QUEUE, ChannelImportProgress } from '../queue/queue.constants';
import { AdminGuard } from './admin.guard';
import { toAdminChannelDto } from './admin.util';

/** Parse a pasted list (newlines/commas/spaces) into clean, de-duped usernames. */
function parseUsernames(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tok of (text ?? '').split(/[\s,]+/)) {
    const u = tok
      .trim()
      .replace(/^https?:\/\/t\.me\//i, '')
      .replace(/^@/, '')
      .trim();
    if (!u) continue;
    const key = u.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u);
  }
  return out;
}

@UseGuards(AdminGuard)
@Controller('admin/segments')
export class AdminSegmentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    @InjectQueue(CHANNEL_IMPORT_QUEUE) private readonly importQueue: Queue,
  ) {}

  @Get()
  async list(): Promise<AdminSegmentDto[]> {
    const segs = await this.prisma.segment.findMany({
      orderBy: [{ countryCode: 'asc' }, { type: 'asc' }, { title: 'asc' }],
      include: { _count: { select: { channels: true } } },
    });
    return segs.map((s) => ({
      id: s.id,
      type: s.type,
      countryCode: s.countryCode,
      cityKey: s.cityKey,
      title: s.title,
      channelCount: s._count.channels,
    }));
  }

  @Post()
  async create(@Body() body: AdminSegmentInput): Promise<AdminSegmentDto> {
    if (!body?.type || !body?.countryCode || !body?.title?.trim()) {
      throw new BadRequestException('type, countryCode and title are required');
    }
    const country = await this.prisma.country.findUnique({ where: { code: body.countryCode } });
    if (!country) throw new BadRequestException('Unknown country');
    const seg = await this.prisma.segment.create({
      data: {
        type: body.type,
        countryCode: body.countryCode,
        cityKey: body.cityKey ?? null,
        title: body.title.trim(),
      },
    });
    return {
      id: seg.id,
      type: seg.type,
      countryCode: seg.countryCode,
      cityKey: seg.cityKey,
      title: seg.title,
      channelCount: 0,
    };
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: { title?: string }): Promise<AdminSegmentDto> {
    const seg = await this.prisma.segment
      .update({
        where: { id },
        data: { title: body?.title?.trim() },
        include: { _count: { select: { channels: true } } },
      })
      .catch(() => null);
    if (!seg) throw new NotFoundException('Segment not found');
    return {
      id: seg.id,
      type: seg.type,
      countryCode: seg.countryCode,
      cityKey: seg.cityKey,
      title: seg.title,
      channelCount: seg._count.channels,
    };
  }

  @Delete(':id')
  async remove(@Param('id') id: string): Promise<{ ok: true }> {
    await this.prisma.segment.delete({ where: { id } }).catch(() => undefined);
    return { ok: true };
  }

  @Get(':id/channels')
  async listChannels(@Param('id') id: string): Promise<AdminSegmentChannelDto[]> {
    const rows = await this.prisma.segmentChannel.findMany({
      where: { segmentId: id },
      include: { channel: true },
      orderBy: [{ active: 'desc' }, { channel: { title: 'asc' } }],
    });
    return rows.map((r) => ({ ...toAdminChannelDto(r.channel), active: r.active }));
  }

  // Global channel search (Telegram), with `added` = already linked to this segment.
  @Get(':id/channels/search')
  async searchChannels(
    @Param('id') id: string,
    @Query('q') q: string,
  ): Promise<ChannelSearchResultDto[]> {
    const results = await this.channels.search(q ?? '');
    if (results.length === 0) return [];
    const linked = await this.prisma.segmentChannel.findMany({
      where: { segmentId: id },
      select: { channel: { select: { tgId: true } } },
    });
    const linkedTgIds = new Set(linked.map((r) => r.channel.tgId.toString()));
    return results.map((r) => ({ ...r, added: linkedTgIds.has(r.tgId) }));
  }

  @Patch(':id/channels/:channelId')
  async setChannelActive(
    @Param('id') id: string,
    @Param('channelId') channelId: string,
    @Body('active') active: unknown,
  ): Promise<AdminSegmentChannelDto> {
    if (typeof active !== 'boolean') throw new BadRequestException('active must be a boolean');
    const row = await this.prisma.segmentChannel
      .update({
        where: { segmentId_channelId: { segmentId: id, channelId } },
        data: { active },
        include: { channel: true },
      })
      .catch(() => null);
    if (!row) throw new NotFoundException('Channel not linked to this segment');
    return { ...toAdminChannelDto(row.channel), active: row.active };
  }

  @Post(':id/channels/bulk')
  async bulkImport(
    @Param('id') id: string,
    @Body() body: AdminBulkImportInput,
  ): Promise<AdminBulkImportStartedDto> {
    const seg = await this.prisma.segment.findUnique({ where: { id }, select: { id: true } });
    if (!seg) throw new NotFoundException('Segment not found');
    const usernames = parseUsernames(body?.text ?? '');
    if (usernames.length === 0) throw new BadRequestException('No channels found in the list');

    const job = await this.importQueue.add(
      'import',
      { segmentId: id, usernames },
      { removeOnComplete: { age: 3600, count: 50 }, removeOnFail: { age: 3600, count: 50 } },
    );
    return { jobId: String(job.id), total: usernames.length };
  }

  @Get(':id/channels/import/:jobId')
  async importStatus(@Param('jobId') jobId: string): Promise<AdminImportJobDto> {
    const empty: AdminImportJobDto = {
      id: jobId,
      state: 'unknown',
      total: 0,
      done: 0,
      added: 0,
      linked: 0,
      skipped: 0,
      failed: 0,
      failures: [],
    };
    const job = await this.importQueue.getJob(jobId);
    if (!job) return empty;

    const raw = await job.getState();
    const state: AdminImportJobDto['state'] =
      raw === 'completed' || raw === 'failed' || raw === 'active' ? raw : 'waiting';
    const progress = job.progress;
    const p =
      (progress && typeof progress === 'object' ? (progress as ChannelImportProgress) : null) ??
      (job.returnvalue as ChannelImportProgress | undefined) ??
      null;

    return {
      id: String(job.id),
      state,
      total: p?.total ?? job.data?.usernames?.length ?? 0,
      done: p?.done ?? 0,
      added: p?.added ?? 0,
      linked: p?.linked ?? 0,
      skipped: p?.skipped ?? 0,
      failed: p?.failed ?? 0,
      failures: p?.failures ?? [],
      note: state === 'active' ? p?.note : undefined,
    };
  }

  @Post(':id/channels')
  async addChannel(
    @Param('id') id: string,
    @Body() body: AdminSegmentChannelInput,
  ): Promise<AdminChannelDto> {
    const seg = await this.prisma.segment.findUnique({ where: { id } });
    if (!seg) throw new NotFoundException('Segment not found');

    let channelId: string;
    if (body?.channelId) {
      const exists = await this.prisma.channel.findUnique({
        where: { id: body.channelId },
        select: { id: true },
      });
      if (!exists) throw new BadRequestException('Channel not found');
      channelId = exists.id;
    } else if (body?.username?.trim()) {
      try {
        channelId = (await this.channels.ensureGlobalChannel(body.username)).id;
      } catch (err) {
        throw new BadRequestException((err as Error).message);
      }
    } else {
      throw new BadRequestException('channelId or username is required');
    }

    await this.prisma.segmentChannel.upsert({
      where: { segmentId_channelId: { segmentId: id, channelId } },
      update: {},
      create: { segmentId: id, channelId },
    });
    const channel = await this.prisma.channel.findUniqueOrThrow({ where: { id: channelId } });
    return toAdminChannelDto(channel);
  }

  @Delete(':id/channels/:channelId')
  async removeChannel(
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ): Promise<{ ok: true }> {
    await this.prisma.segmentChannel.deleteMany({ where: { segmentId: id, channelId } });
    return { ok: true };
  }
}
