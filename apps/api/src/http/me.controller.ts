import { BadRequestException, Body, Controller, Get, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import type { InterestsInput, MeDto, OnboardingInput, UserInterestDto } from '@nexus/shared';
import { InitDataGuard } from './init-data.guard';
import { CurrentUser } from './tg-user.decorator';
import { UsersService } from '../users/users.service';
import { PrismaService } from '../prisma/prisma.service';

function toMeDto(u: User): MeDto {
  return {
    id: u.id,
    language: u.language as MeDto['language'],
    languageCode: u.languageCode,
    country: u.country,
    tier: u.tier as MeDto['tier'],
    cityKey: u.cityKey,
    onboardedAt: u.onboardedAt ? u.onboardedAt.toISOString() : null,
  };
}

@UseGuards(InitDataGuard)
@Controller('api/me')
export class MeController {
  constructor(
    private readonly users: UsersService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  me(@CurrentUser() user: User): MeDto {
    return toMeDto(user);
  }

  @Post('onboarding')
  async onboarding(
    @CurrentUser() user: User,
    @Body() body: OnboardingInput,
  ): Promise<MeDto> {
    if (!this.users.isLanguage(body?.language)) throw new BadRequestException('Invalid language');
    if (!this.users.isTier(body?.tier)) throw new BadRequestException('Invalid tier');
    const country = await this.prisma.country.findUnique({ where: { code: body?.country } });
    if (!country || !country.isActive) throw new BadRequestException('Invalid country');

    const updated = await this.users.completeOnboarding(user.id, {
      language: body.language,
      country: body.country,
      tier: body.tier,
    });
    if (Array.isArray(body?.interests)) {
      await this.users.setInterests(user.id, body.interests);
    }
    return toMeDto(updated);
  }

  @Patch('language')
  async setLanguage(
    @CurrentUser() user: User,
    @Body('language') language: unknown,
  ): Promise<MeDto> {
    if (!this.users.isLanguage(language)) throw new BadRequestException('Invalid language');
    return toMeDto(await this.users.setLanguage(user.id, language));
  }

  @Get('interests')
  interests(@CurrentUser() user: User): Promise<UserInterestDto[]> {
    return this.users.getInterests(user.id);
  }

  @Put('interests')
  setInterests(
    @CurrentUser() user: User,
    @Body() body: InterestsInput,
  ): Promise<UserInterestDto[]> {
    return this.users.setInterests(user.id, Array.isArray(body?.interests) ? body.interests : []);
  }
}
