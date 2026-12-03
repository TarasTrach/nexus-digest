import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AdminTokenService } from './admin-token.service';

interface AdminRequest {
  headers: Record<string, string | undefined>;
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly tokens: AdminTokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const [scheme, token] = (req.headers['authorization'] ?? '').split(' ');
    if (scheme !== 'Bearer' || !this.tokens.verify(token)) {
      throw new UnauthorizedException('Invalid admin token');
    }
    return true;
  }
}
