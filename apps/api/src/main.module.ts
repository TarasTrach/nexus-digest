import { Module } from '@nestjs/common';
import { AppModule } from './app.module';
import { BotModule } from './bot/bot.module';

// Composition used only by the long-lived daemon (main.ts): everything in AppModule
// plus the Telegram bot, scheduler and queue worker. One-shot scripts use AppModule
// directly so they don't start a second bot poller.
@Module({
  imports: [AppModule, BotModule],
})
export class MainModule {}
