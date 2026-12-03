import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { User } from '@prisma/client';

/** Resolves the authenticated User attached by InitDataGuard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): User => {
    const req = ctx.switchToHttp().getRequest<{ user?: User }>();
    if (!req.user) {
      throw new UnauthorizedException('No authenticated user (InitDataGuard missing?)');
    }
    return req.user;
  },
);
