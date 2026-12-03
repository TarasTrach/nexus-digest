import { Body, Controller, Get, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AdminLoginInput, AdminLoginResult } from '@nexus/shared';
import { AdminTokenService } from './admin-token.service';
import { AdminGuard } from './admin.guard';

@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly config: ConfigService,
    private readonly tokens: AdminTokenService,
  ) {}

  @Post('login')
  login(@Body() body: AdminLoginInput): AdminLoginResult {
    const expected = this.config.get<string>('ADMIN_PASSWORD');
    if (!expected) throw new UnauthorizedException('Admin login is not configured (set ADMIN_PASSWORD)');
    if (!body?.password || body.password !== expected) {
      throw new UnauthorizedException('Invalid password');
    }
    return this.tokens.sign();
  }

  // Lets the client validate a stored token on load.
  @UseGuards(AdminGuard)
  @Get('me')
  me(): { ok: true } {
    return { ok: true };
  }
}
