import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Action, Command, Ctx, InjectBot, On, Start, Update } from 'nestjs-telegraf';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Context, Markup, Telegraf } from 'telegraf';
import { DIGEST_QUEUE, DigestJobData } from '../queue/queue.constants';
import { ChannelsService } from '../channels/channels.service';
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
    private readonly delivery: DeliveryService,
  ) {}

  private get ownerId(): number {
    return Number(this.config.get<string>('DIGEST_USER_ID'));
  }

  private isOwner(ctx: Context): boolean {
    return ctx.from?.id === this.ownerId;
  }

  @Start()
  async start(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    await ctx.reply(
      'Привіт! Я твій новинний дайджест.\n\n' +
        '/digest — згенерувати свіжий дайджест\n' +
        '/app — відкрити Mini App\n' +
        '/channels — керувати каналами',
    );
  }

  @Command('digest')
  async digest(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    await this.queue.add('manual', { trigger: 'command' }, { removeOnComplete: true, removeOnFail: 20 });
    await ctx.reply('Генерую дайджест… (~1-2 хв) Надішлю, щойно буде готово.');
  }

  @Command('app')
  async app(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const url = this.config.get<string>('WEBAPP_URL');
    if (!url) {
      await ctx.reply('WEBAPP_URL не задано в .env (постав публічний https-URL Mini App).');
      return;
    }
    await ctx.reply(
      'Відкрити Nexus Digest:',
      Markup.inlineKeyboard([[Markup.button.webApp('🗞 Відкрити дайджест', url)]]),
    );
  }

  @Command('channels')
  async channels_(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const { text, keyboard } = await this.renderChannels();
    await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
  }

  @Action(/^di:(.+)$/)
  async onItemDetails(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const id = (ctx as unknown as { match: RegExpExecArray }).match[1];
    await ctx.answerCbQuery();
    await this.delivery.sendItemDetails(id);
  }

  @Action('ch:add')
  async onAdd(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    this.awaitingChannel = true;
    await ctx.answerCbQuery();
    await ctx.reply('Надішли @username каналу (або посилання t.me/...).');
  }

  @Action(/^ch:tg:(.+)$/)
  async onToggle(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const id = ((ctx as unknown as { match: RegExpExecArray }).match)[1];
    await this.channels.toggle(id);
    await ctx.answerCbQuery('Готово');
    await this.refresh(ctx);
  }

  @Action(/^ch:del:(.+)$/)
  async onDelete(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const id = ((ctx as unknown as { match: RegExpExecArray }).match)[1];
    await this.channels.remove(id);
    await ctx.answerCbQuery('Видалено');
    await this.refresh(ctx);
  }

  @On('text')
  async onText(@Ctx() ctx: Context): Promise<void> {
    if (!this.isOwner(ctx)) return;
    const text = (ctx.message as { text?: string })?.text ?? '';
    if (!this.awaitingChannel || text.startsWith('/')) return;

    this.awaitingChannel = false;
    try {
      const channel = await this.channels.addByUsername(text);
      await ctx.reply(`Додано: ${channel.title} (@${channel.username ?? '-'})`);
    } catch (err) {
      await ctx.reply(`Не вдалося додати канал: ${(err as Error).message}`);
    }
    const { text: listText, keyboard } = await this.renderChannels();
    await ctx.reply(listText, { parse_mode: 'HTML', ...keyboard });
  }

  private async refresh(ctx: Context): Promise<void> {
    const { text, keyboard } = await this.renderChannels();
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
    } catch {
      await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
    }
  }

  private async renderChannels(): Promise<{
    text: string;
    keyboard: ReturnType<typeof Markup.inlineKeyboard>;
  }> {
    const channels = await this.channels.list();
    const text = channels.length
      ? `<b>Канали (${channels.length}):</b>`
      : 'Каналів ще немає. Натисни «➕ Додати канал».';

    const rows = channels.map((c) => [
      Markup.button.callback(
        `${c.isActive ? '🔔' : '🔕'} ${c.title}`.slice(0, 60),
        `ch:tg:${c.id}`,
      ),
      Markup.button.callback('🗑', `ch:del:${c.id}`),
    ]);
    rows.push([Markup.button.callback('➕ Додати канал', 'ch:add')]);

    return { text, keyboard: Markup.inlineKeyboard(rows) };
  }
}
