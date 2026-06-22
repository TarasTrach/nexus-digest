import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface TgUser {
  id: number;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TgUser => {
    const req = ctx.switchToHttp().getRequest<{ tgUser?: TgUser }>();
    return req.tgUser ?? { id: 0 };
  },
);
