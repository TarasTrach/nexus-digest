import { Controller, Get, UseGuards } from '@nestjs/common';
import type { TopicDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { PrismaService } from '../prisma/prisma.service';

@UseGuards(InitDataGuard)
@Controller('api/topics')
export class TopicsController {
  constructor(private readonly prisma: PrismaService) {}

  /** Active taxonomy (data-driven quiz source). Display names are localized client-side. */
  @Get()
  async list(): Promise<TopicDto[]> {
    const topics = await this.prisma.topic.findMany({
      where: { isActive: true },
      orderBy: { order: 'asc' },
      select: { key: true, order: true, title: true },
    });
    return topics.map((t) => ({ key: t.key, order: t.order, title: t.title }));
  }
}
