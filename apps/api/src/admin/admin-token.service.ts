import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Minimal HMAC-signed bearer token (no external JWT dep): `<body>.<sig>` where
// body is base64url(JSON payload) and sig is HMAC-SHA256(body, ADMIN_JWT_SECRET).
const DEFAULT_TTL_SECONDS = 12 * 60 * 60;
const FALLBACK_SECRET = 'dev-admin-secret-change-me';

interface AdminTokenPayload {
  role: 'admin';
  exp: number; // unix seconds
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

@Injectable()
export class AdminTokenService {
  constructor(private readonly config: ConfigService) {}

  private secret(): string {
    return this.config.get<string>('ADMIN_JWT_SECRET') || FALLBACK_SECRET;
  }

  private sig(body: string): string {
    return b64url(createHmac('sha256', this.secret()).update(body).digest());
  }

  sign(ttlSeconds = DEFAULT_TTL_SECONDS): { token: string; expiresIn: number } {
    const payload: AdminTokenPayload = { role: 'admin', exp: nowSeconds() + ttlSeconds };
    const body = b64url(Buffer.from(JSON.stringify(payload)));
    return { token: `${body}.${this.sig(body)}`, expiresIn: ttlSeconds };
  }

  verify(token: string | undefined): boolean {
    if (!token) return false;
    const [body, sig] = token.split('.');
    if (!body || !sig) return false;

    const expected = this.sig(body);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

    try {
      const json = Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
      const payload = JSON.parse(json) as AdminTokenPayload;
      return payload.role === 'admin' && typeof payload.exp === 'number' && payload.exp > nowSeconds();
    } catch {
      return false;
    }
  }
}
