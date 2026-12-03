import { Controller, Get, UseGuards } from '@nestjs/common';
import type { AdminUserDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard } from './admin.guard';

@UseGuards(AdminGuard)
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(): Promise<AdminUserDto[]> {
    const users = await this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { interests: true, channels: true } } },
    });
    return users.map((u) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      username: u.username,
      language: u.language as AdminUserDto['language'],
      languageCode: u.languageCode,
      country: u.country,
      tier: u.tier as AdminUserDto['tier'],
      cityKey: u.cityKey,
      isPremium: u.isPremium,
      onboardedAt: u.onboardedAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
      interestCount: u._count.interests,
      channelCount: u._count.channels,
    }));
  }
}
