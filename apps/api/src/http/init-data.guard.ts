import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import { parse, validate } from '@telegram-apps/init-data-node';
import { UsersService } from '../users/users.service';

const INIT_DATA_TTL_SECONDS = 86400;

function isOn(v: string | undefined): boolean {
  return ['1', 'true', 'yes'].includes((v ?? '').toLowerCase());
}

// init-data-node types user fields loosely (unknown); coerce strings safely.
function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

interface AuthedRequest {
  headers: Record<string, string | undefined>;
  user?: User;
}

@Injectable()
export class InitDataGuard implements CanActivate {
  private readonly logger = new Logger(InitDataGuard.name);

  constructor(
    private readonly config: ConfigService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const bypass = isOn(this.config.get<string>('API_DEV_AUTH_BYPASS'));

    const header = req.headers['authorization'] ?? '';
    const [scheme, raw] = header.split(' ');
    const token = this.config.get<string>('BOT_TOKEN');

    // Prefer real Telegram identity whenever signed initData is present — even in
    // dev with the bypass on — so multiple real users keep distinct identities.
    if (scheme === 'tma' && raw) {
      if (!token) throw new UnauthorizedException('Server is missing BOT_TOKEN');
      try {
        validate(raw, token, { expiresIn: INIT_DATA_TTL_SECONDS });
        const parsed = parse(raw);
        const u = parsed.user;
        if (!u) throw new Error('No user in Telegram init data');
        req.user = await this.users.resolveOrCreate({
          id: String(u.id),
          firstName: asString(u.firstName),
          lastName: asString(u.lastName),
          username: asString(u.username),
          languageCode: asString(u.languageCode),
          isPremium: !!u.isPremium,
          addedToAttachmentMenu: !!u.addedToAttachmentMenu,
          isBot: !!u.isBot,
          photoUrl: asString(u.photoUrl),
          allowsWriteToPm: !!u.allowsWriteToPm,
        });
        return true;
      } catch (err) {
        this.logger.warn(`initData validation failed: ${(err as Error).message}`);
        if (!bypass) throw new UnauthorizedException('Invalid Telegram init data');
        // else: fall through to the dev bypass below
      }
    }

    // Dev-only fallback for browser testing with mocked (unsigned) initData.
    if (bypass) {
      const devId = this.config.get<string>('DIGEST_USER_ID');
      if (!devId) throw new UnauthorizedException('DIGEST_USER_ID is not set for dev bypass');
      req.user = await this.users.resolveOrCreate({ id: String(devId) });
      return true;
    }

    throw new UnauthorizedException('Missing Telegram init data');
  }
}
