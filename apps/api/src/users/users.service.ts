import { Injectable } from '@nestjs/common';
import type { User } from '@prisma/client';
import type { InterestStance, Language, Tier, UserInterestDto } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';

const LANGUAGES: Language[] = ['uk', 'en'];
const TIERS: Tier[] = ['free', 'regional', 'personal'];
const STANCES: InterestStance[] = ['like', 'dislike', 'neutral'];

/** Map a Telegram `language_code` to a supported UI language (default uk). */
export function normalizeLanguage(code: string | null | undefined): Language {
  return (code ?? '').toLowerCase().startsWith('en') ? 'en' : 'uk';
}

/** Telegram profile snapshot captured from /start (bot) and Mini App initData. */
export interface TgProfile {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  languageCode?: string | null;
  isPremium?: boolean;
  addedToAttachmentMenu?: boolean;
  isBot?: boolean;
  /** Mini App only. */
  photoUrl?: string | null;
  /** Mini App only. */
  allowsWriteToPm?: boolean;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Find or create the User for a Telegram id and refresh the profile snapshot.
   * Undefined fields are skipped (a bot touch never clobbers Mini App-only fields
   * like photoUrl); the chosen `language`/`country`/`tier` are left untouched.
   */
  resolveOrCreate(input: TgProfile): Promise<User> {
    const snapshot = {
      firstName: input.firstName ?? undefined,
      lastName: input.lastName ?? undefined,
      username: input.username ?? undefined,
      languageCode: input.languageCode ?? undefined,
      isPremium: input.isPremium ?? undefined,
      addedToAttachmentMenu: input.addedToAttachmentMenu ?? undefined,
      isBot: input.isBot ?? undefined,
      photoUrl: input.photoUrl ?? undefined,
      allowsWriteToPm: input.allowsWriteToPm ?? undefined,
      lastSeenAt: new Date(),
    };
    return this.prisma.user.upsert({
      where: { id: input.id },
      update: snapshot,
      create: { id: input.id, language: normalizeLanguage(input.languageCode), ...snapshot },
    });
  }

  getById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  /** Persist onboarding choices; stamp onboardedAt once. */
  async completeOnboarding(
    id: string,
    input: { language: Language; country: string; tier: Tier },
  ): Promise<User> {
    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { onboardedAt: true },
    });
    return this.prisma.user.update({
      where: { id },
      data: {
        language: input.language,
        country: input.country,
        tier: input.tier,
        onboardedAt: existing?.onboardedAt ?? new Date(),
      },
    });
  }

  setLanguage(id: string, language: Language): Promise<User> {
    return this.prisma.user.update({ where: { id }, data: { language } });
  }

  /** The user's structured interests (taxonomy order). */
  async getInterests(id: string): Promise<UserInterestDto[]> {
    const rows = await this.prisma.userInterest.findMany({
      where: { userId: id },
      select: { topicKey: true, stance: true, weight: true },
      orderBy: { topic: { order: 'asc' } },
    });
    return rows.map((r) => ({
      topicKey: r.topicKey,
      stance: r.stance as InterestStance,
      weight: r.weight ?? undefined,
    }));
  }

  /**
   * Replace the whole interest set. Unknown topics are ignored and a `neutral`
   * stance means "no opinion" (stored as absence), keeping the table lean.
   */
  async setInterests(
    id: string,
    input: { topicKey: string; stance: InterestStance }[],
  ): Promise<UserInterestDto[]> {
    const validKeys = new Set(
      (
        await this.prisma.topic.findMany({ where: { isActive: true }, select: { key: true } })
      ).map((t) => t.key),
    );

    const byKey = new Map<string, InterestStance>();
    for (const it of input ?? []) {
      if (!it || !validKeys.has(it.topicKey) || !this.isStance(it.stance)) continue;
      if (it.stance === 'neutral') byKey.delete(it.topicKey);
      else byKey.set(it.topicKey, it.stance);
    }

    const rows = [...byKey.entries()].map(([topicKey, stance]) => ({ userId: id, topicKey, stance }));
    await this.prisma.$transaction([
      this.prisma.userInterest.deleteMany({ where: { userId: id } }),
      ...(rows.length ? [this.prisma.userInterest.createMany({ data: rows })] : []),
      // Interests changed -> drop cached AI rerank overlays so the next read recomputes.
      this.prisma.personalRank.deleteMany({ where: { userId: id } }),
    ]);
    return this.getInterests(id);
  }

  setTier(id: string, tier: Tier): Promise<User> {
    return this.prisma.user.update({ where: { id }, data: { tier } });
  }

  isLanguage(v: unknown): v is Language {
    return typeof v === 'string' && LANGUAGES.includes(v as Language);
  }

  isTier(v: unknown): v is Tier {
    return typeof v === 'string' && TIERS.includes(v as Tier);
  }

  isStance(v: unknown): v is InterestStance {
    return typeof v === 'string' && STANCES.includes(v as InterestStance);
  }
}
