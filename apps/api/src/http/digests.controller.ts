import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import type { DigestDto, DigestSummaryDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { DigestMapper } from './digest.mapper';

@UseGuards(InitDataGuard)
@Controller('api/digests')
export class DigestsController {
  constructor(private readonly mapper: DigestMapper) {}

  @Get()
  list(): Promise<DigestSummaryDto[]> {
    return this.mapper.listSummaries();
  }

  // Must be declared before ":id" so it is not captured as an id.
  @Get('latest')
  async latest(): Promise<DigestDto> {
    const id = await this.mapper.latestId();
    if (!id) throw new NotFoundException('No digest yet');
    const dto = await this.mapper.toDto(id);
    if (!dto) throw new NotFoundException('No digest yet');
    return dto;
  }

  @Get(':id')
  async byId(@Param('id') id: string): Promise<DigestDto> {
    const dto = await this.mapper.toDto(id);
    if (!dto) throw new NotFoundException('Digest not found');
    return dto;
  }
}
