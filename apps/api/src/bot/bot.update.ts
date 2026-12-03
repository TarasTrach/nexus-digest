import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Action, Command, Ctx, InjectBot, On, Start, Update } from 'nestjs-telegraf';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Context, Markup, Telegraf } from 'telegraf';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';
import { ChannelsService } from '../channels/channels.service';
import { UsersService } from '../users/users.service';
import { bt } from '../i18n/bot.i18n';
import { DeliveryService } from './delivery.service';

@Update()
export class BotUpdate {
  private readonly logger = new Logger(BotUpdate.name);
  // Single-user: in-memory flag for the "add channel" input step.
  private awaitingChannel = false;

  constructor(
    @InjectBot() private readonly bot: Telegraf,
    @InjectQueue(DIGEST_QUEUE) private readonly queue: Queue<DigestJobData>,
    private readonly config: ConfigService,
    private readonly channels: ChannelsService,
    private readonly users: UsersService,
    private readonly delivery: DeliveryService,
  ) {}

  private get ownerId(): number {
    return Number(this.config.get<string>('DIGEST_USER_ID'));
  }

  private get ownerUserId(): string {
    return String(this.ownerId);
  }

  private isOwner(ctx: Context): boolean {
    return ctx.from?.id === this.ownerId;
  }

  /** Resolve the sender's UI language and refresh their Telegram profile snapshot. */
  private async langFor(ctx: Context): Promise<string> {
    const from = ctx.from;
    if (!from?.id) return 'uk';
    const user = await this.users.resolveOrCreate({
      id: String(from.id),
      firstName: from.first_name,
      lastName: from.last_name,
      username: from.username,
      languageCode: from.language_code,
      isPremium: !!from.is_premium,
      addedToAttachmentMenu: !!from.added_to_attachment_menu,
      isBot: !!from.is_bot,
    });
    return user.language;
  }

  /** Inline keyboard that launches the Mini App, or undefined when no URL is configured. */
  private appKeyboard(lang: string): ReturnType<typeof Markup.inlineKeyboard> | undefined {
    const url = this.config.get<string>('WEBAPP_URL');
    if (!url) return undefined;
    return Markup.inlineKeyboard([[Markup.button.webApp(bt(lang, 'appButton'), url)]]);
  }

  // Open to everyone: the bot is the launcher into the multi-tenant Mini App.
  @Start()
  async start(@Ctx() ctx: Context): Promise<void> {
    const lang = await this.langFor(ctx);
    await ctx.reply(bt(lang, 'start'), this.appKeyboard(lang));
  }

  @Command('digest')
  async digest(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    await this.queue.add(
      'manual',
      { trigger: 'command', userId: this.ownerUserId },
      { removeOnComplete: true, removeOnFail: 20 },
    );
    await ctx.reply(bt(await this.langFor(ctx), 'digestQueued'));
  }

  // Open to everyone: hand any user the Mini App launch button.
  @Command('app')
  async app(@Ctx() ctx: Context): Promise<void> {
    const lang = await this.langFor(ctx);
    const keyboard = this.appKeyboard(lang);
    if (!keyboard) {
      await ctx.reply(bt(lang, 'appNoUrl'));
      return;
    }
    await ctx.reply(bt(lang, 'appOpen'), keyboard);
  }

  @Command('channels')
  async channels_(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const { text, keyboard } = await this.renderChannels(await this.langFor(ctx));
    await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
  }

  @Action(/^di:(.+)$/)
  async onItemDetails(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const id = (ctx as unknown as { match: RegExpExecArray }).match[1];
    await ctx.answerCbQuery();
    await this.delivery.sendItemDetails(id, ctx.from?.id ?? this.ownerId);
  }

  @Action('ch:add')
  async onAdd(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    this.awaitingChannel = true;
    await ctx.answerCbQuery();
    await ctx.reply(bt(await this.langFor(ctx), 'addPrompt'));
  }

  @Action(/^ch:tg:(.+)$/)
  async onToggle(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const id = (ctx as unknown as { match: RegExpExecArray }).match[1];
    const lang = await this.langFor(ctx);
    await this.channels.toggle(id, this.ownerUserId);
    await ctx.answerCbQuery(bt(lang, 'done'));
    await this.refresh(ctx, lang);
  }

  @Action(/^ch:del:(.+)$/)
  async onDelete(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const id = (ctx as unknown as { match: RegExpExecArray }).match[1];
    const lang = await this.langFor(ctx);
    await this.channels.remove(id, this.ownerUserId);
    await ctx.answerCbQuery(bt(lang, 'removed'));
    await this.refresh(ctx, lang);
  }

  @On('text')
  async onText(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const text = (ctx.message as { text?: string })?.text ?? '';
    if (!this.awaitingChannel || text.startsWith('/')) return;

    this.awaitingChannel = false;
    const lang = await this.langFor(ctx);
    try {
      const channel = await this.channels.addByUsername(text, this.ownerUserId);
      await ctx.reply(
        bt(lang, 'added', { title: channel.title, username: channel.username ?? '-' }),
      );
    } catch (err) {
      await ctx.reply(bt(lang, 'addFailed', { error: (err as Error).message }));
    }
    const { text: listText, keyboard } = await this.renderChannels(lang);
    await ctx.reply(listText, { parse_mode: 'HTML', ...keyboard });
  }

  private async refresh(ctx: Context, lang: string): Promise<void> {
    const { text, keyboard } = await this.renderChannels(lang);
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
    } catch {
      await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
    }
  }

  private async renderChannels(lang: string): Promise<{
    text: string;
    keyboard: ReturnType<typeof Markup.inlineKeyboard>;
  }> {
    const channels = await this.channels.listForUser(this.ownerUserId);
    const text = channels.length
      ? bt(lang, 'channelsTitle', { count: channels.length })
      : bt(lang, 'channelsEmpty');

    const rows = channels.map((c) => [
      Markup.button.callback(
        `${c.followActive ? '🔔' : '🔕'} ${c.title}`.slice(0, 60),
        `ch:tg:${c.id}`,
      ),
      Markup.button.callback('🗑', `ch:del:${c.id}`),
    ]);
    rows.push([Markup.button.callback(bt(lang, 'addButton'), 'ch:add')]);

    return { text, keyboard: Markup.inlineKeyboard(rows) };
  }
}
