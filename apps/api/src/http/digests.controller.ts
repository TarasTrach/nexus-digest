import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import type { DigestDto, DigestSummaryDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { CurrentUser } from './tg-user.decorator';
import { DigestMapper } from './digest.mapper';
import { DigestResolverService } from './digest-resolver.service';
import { FeedService } from './feed.service';

@UseGuards(InitDataGuard)
@Controller('api/digests')
export class DigestsController {
  constructor(
    private readonly mapper: DigestMapper,
    private readonly resolver: DigestResolverService,
    private readonly feed: FeedService,
  ) {}

  @Get()
  list(@CurrentUser() user: User): Promise<DigestSummaryDto[]> {
    return this.resolver.listSummaries(user);
  }

  // Must be declared before ":id" so it is not captured as an id.
  @Get('latest')
  async latest(@CurrentUser() user: User): Promise<DigestDto> {
    const dto = await this.feed.getLatest(user);
    if (!dto) throw new NotFoundException('No digest yet');
    return dto;
  }

  @Get(':id')
  async byId(@CurrentUser() user: User, @Param('id') id: string): Promise<DigestDto> {
    if (!(await this.resolver.canAccess(user, id))) {
      throw new ForbiddenException('Not allowed to read this digest');
    }
    const dto = await this.mapper.toDto(id);
    if (!dto) throw new NotFoundException('Digest not found');
    return dto;
  }
}
