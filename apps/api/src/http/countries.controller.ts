import { Controller, Get, UseGuards } from '@nestjs/common';
import type { CountryDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { PrismaService } from '../prisma/prisma.service';

@UseGuards(InitDataGuard)
@Controller('api/countries')
export class CountriesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(): Promise<CountryDto[]> {
    const countries = await this.prisma.country.findMany({
      where: { isActive: true },
      orderBy: { title: 'asc' },
    });
    return countries.map((c) => ({
      code: c.code,
      title: c.title,
      defaultLanguage: c.defaultLanguage,
    }));
  }
}
