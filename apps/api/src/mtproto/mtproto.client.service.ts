import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TelegramClient, User } from '@mtcute/node';
import { resolveSessionPath } from './session-path';

@Injectable()
export class MtprotoClientService implements OnModuleDestroy {
  private readonly logger = new Logger(MtprotoClientService.name);
  private client?: TelegramClient;
  private started = false;

  constructor(private readonly config: ConfigService) {}

  /** Lazily build the read-only mtcute client bound to the stored session. */
  getClient(): TelegramClient {
    if (!this.client) {
      const apiId = Number(this.config.get<string>('TG_API_ID'));
      const apiHash = this.config.get<string>('TG_API_HASH');
      if (!apiId || !apiHash) {
        throw new Error('TG_API_ID / TG_API_HASH are not set in .env');
      }
      this.client = new TelegramClient({
        apiId,
        apiHash,
        storage: resolveSessionPath(this.config.get<string>('TG_SESSION')),
      });
    }
    return this.client;
  }

  /** Returns the logged-in user, or throws if the session is missing/invalid. */
  async getMe(): Promise<User> {
    return this.getClient().getMe();
  }

  /**
   * Ensure the client is connected and its storage (incl. peers repository) is
   * loaded before issuing history/peer calls. Uses getMe() which connects using
   * the stored session and throws clearly if not authorized (no interactive prompt).
   */
  async ensureStarted(): Promise<void> {
    if (this.started) return;
    await this.getClient().getMe();
    this.started = true;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      try {
        await this.client.destroy();
      } catch (err) {
        this.logger.warn(`Error while closing mtcute client: ${(err as Error).message}`);
      }
    }
  }
}
