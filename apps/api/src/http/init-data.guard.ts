import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parse, validate } from '@telegram-apps/init-data-node';

const INIT_DATA_TTL_SECONDS = 86400;

function isOn(v: string | undefined): boolean {
  return ['1', 'true', 'yes'].includes((v ?? '').toLowerCase());
}

@Injectable()
export class InitDataGuard implements CanActivate {
  private readonly logger = new Logger(InitDataGuard.name);

  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      tgUser?: { id: number };
    }>();
    const ownerId = Number(this.config.get<string>('DIGEST_USER_ID'));

    // Dev-only escape hatch for browser testing with a mocked (unsigned) initData.
    if (isOn(this.config.get<string>('API_DEV_AUTH_BYPASS'))) {
      req.tgUser = { id: ownerId };
      return true;
    }

    const header = req.headers['authorization'] ?? '';
    const [scheme, raw] = header.split(' ');
    if (scheme !== 'tma' || !raw) {
      throw new UnauthorizedException('Missing Telegram init data');
    }

    const token = this.config.get<string>('BOT_TOKEN');
    if (!token) {
      throw new UnauthorizedException('Server is missing BOT_TOKEN');
    }

    try {
      validate(raw, token, { expiresIn: INIT_DATA_TTL_SECONDS });
    } catch (err) {
      this.logger.warn(`initData validation failed: ${(err as Error).message}`);
      throw new UnauthorizedException('Invalid Telegram init data');
    }

    const parsed = parse(raw);
    if (!parsed.user || parsed.user.id !== ownerId) {
      throw new UnauthorizedException('Not allowed');
    }

    req.tgUser = { id: parsed.user.id };
    return true;
  }
}
