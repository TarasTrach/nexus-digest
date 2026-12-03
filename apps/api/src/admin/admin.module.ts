import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { AdminTokenService } from './admin-token.service';
import { AdminGuard } from './admin.guard';
import { AdminAuthController } from './admin-auth.controller';
import { AdminUsersController } from './admin-users.controller';
import { AdminSegmentsController } from './admin-segments.controller';
import { AdminChannelsController } from './admin-channels.controller';

// Separate admin surface (desktop web app). Auth is a password -> HMAC token,
// independent of Telegram initData. PrismaService is global; ConfigService too.
@Module({
  imports: [ChannelsModule],
  controllers: [
    AdminAuthController,
    AdminUsersController,
    AdminSegmentsController,
    AdminChannelsController,
  ],
  providers: [AdminTokenService, AdminGuard],
})
export class AdminModule {}
