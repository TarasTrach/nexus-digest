# Завдання: комерційна версія Nexus Digest — Етап 1 (multi-tenant фундамент + мова)

## Роль і контекст
Ти — інженер, що розвиває персональний прототип Telegram-дайджесту до **комерційного multi-tenant Telegram Mini App**. Прототип (Phase 0) уже працює і валідований на реальних даних. Зараз будуємо фундамент під багатьох користувачів. Працюємо в ТОМУ САМОМУ репозиторії (рефактор, не з нуля).

ВАЖЛИВО ПРО ПРОЦЕС: іди мілстоунами, тримай кроки малими. Спершу запропонуй план і постав уточнювальні питання — НЕ починай кодити одразу. Перед кожним мілстоуном коротко проговорюй архітектуру. Після кожного — перевіряй (build/lint, а де можливо — live).

---

## Поточний стан (Phase 0 — ГОТОВО, працює)
Наскрізний конвеєр: інжест Telegram-каналів (mtcute, 1 сервісний user-акаунт, read-only) → прибирання реклами/спаму → ембединги → крос-канальний дедуп → скоринг релевантності → багаторівневий дайджест (заголовок → TL;DR → деталі) → доставка ботом + читалка в Mini App.

### Стек
- Монорепо pnpm: `apps/api` (NestJS), `apps/miniapp` (React 18 + Vite + `@telegram-apps/sdk-react` + `@telegram-apps/telegram-ui`), `packages/shared` (спільні DTO-типи).
- Postgres + pgvector (vector(768), HNSW), Prisma. Redis + BullMQ (черга `digest`, cron). Docker Compose (хост-порти 5544/6399).
- LLM провайдер-агностичний шар: Gemini (`gemini-2.5-flash-lite` дефолт) + Anthropic (`claude-sonnet-4-6`) для chat; Gemini `gemini-embedding-001` (768d) для ембедингів. Облік токенів і вартості в `LlmCall`. Ретрай/бекоф на 429/5xx.
- Бот: `nestjs-telegraf`. Mini App auth: валідація `initData` (HMAC, `@telegram-apps/init-data-node`).

### Модулі `apps/api/src`
`prisma`, `llm` (types, model-catalog, providers: gemini.chat / anthropic.chat / gemini.embedding, llm.service з ретраєм і логуванням), `mtproto` (TelegramClient read-only, ensureStarted), `ingest`, `filter` (ad-rules + LLM, цикл по бектогу), `embedding` (raw SQL у vector, цикл), `dedup` (cosine greedy in-memory), `score` (нейтральний АБО за interestProfile), `digest` (compose + digest-pipeline), `queue` (BullMQ), `bot` (delivery, bot.update: `/start` `/digest` `/channels` `/app`, digest.processor, digest.scheduler), `channels` (спільний ChannelsService: пошук через contacts.search, getFullChat → підписники, аватар base64), `http` (InitDataGuard, digests.controller, channels.controller, digest.mapper).

### Поточна Prisma-схема (single-user)
`Channel`(tgId, username, title, isActive, subscribers, avatar), `Post`(@@unique(channelId,tgMessageId), embedding vector(768), adScore), `IngestState`, `Digest`(date, kind немає, model, params, costUsd, status, deliveredAt), `DigestItem`(title, summary, details, importance, section, sourceCount, sourcePostIds[], links[], order), `LlmCall`(ts, flow, model, in/outTokens, costUsd, digestId), `Settings`(singleton id='default', interestProfile?, scheduleCron, model, signalBudget). Поля `userId` уже є-заглушки де доречно.

### Команди / запуск
- `pnpm dev` — оркестратор: docker up + cloudflared тунель (пише `WEBAPP_URL` у .env) + api (watch) + miniapp (HMR). `pnpm dev:no-tunnel` — лише браузер.
- Скрипти api: `login` / `login:qr`, `add-channel`, `ingest`, `filter`, `embed`, `analyze`, `digest`, `seed`, `smoke:llm`, `refresh-channels`, `prisma:migrate`.
- env: `TG_API_ID/HASH/SESSION`, `BOT_TOKEN`, `DATABASE_URL`, `REDIS_URL`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `DIGEST_USER_ID`, `DIGEST_CRON`, `ENABLE_CRON` (0 у dev), `WEBAPP_URL`, `API_DEV_AUTH_BYPASS` (1 у dev), `DEFAULT_MODEL`.

---

## Мета комерційної версії (бачення — КОНТЕКСТ, не весь скоуп зараз)
Багатокористувацький Mini App із кількома тарифами, мовами та країнами, де **спільний контент перевикористовується** між користувачами для економіки.

### Зафіксовані концепції
1. **Дві НЕЗАЛЕЖНІ осі:**
   - `country` (UA, PL…) — ГЕОГРАФІЯ КОНТЕНТУ (який нац. дайджест і які міста доступні). «Про що».
   - `language` (uk, en…) — МОВА ВІДОБРАЖЕННЯ (UI, налаштування, мова згенерованого/перекладеного дайджесту). «Якою мовою».
   - Не зв'язані: користувач у UA може хотіти все англійською.
2. **Сегмент = контент-скоуп, прив'язаний до країни (НЕ до мови).** Типи: `national` (на країну), `city` (місто в межах країни). Аналіз сегмента мовно-нейтральний; мова додається лише на рендері.
3. **Спільний дайджест ідентифікується трійкою `(segment, language, date)`** і перевикористовується всіма користувачами з таким сегментом+мовою.
4. **Три тарифи:**
   - **free**: нац. дайджест (топ-N, скорочено), без персоналізації, маржинальна вартість ≈0 (reuse спільного). Воронка.
   - **regional** (дешевий): нац. дайджест + дайджест свого міста; reuse спільних сегментів; вартість O(сегменти×мови), не O(users).
   - **personal** (стандарт/преміум): свої канали + `interestProfile`; вартість на кожного користувача → тому преміум.
5. **Лінивий розрахунок** спільних дайджестів: рахуємо `(segment, language, date)` лише якщо є ≥1 активний користувач і лише для реально потрібних мов; результат кешуємо й переюзаємо. Аналіз (dedup+score) — раз на сегмент; на мови розгалужуємось дешевим перекладом коротких айтемів (не повний перерахунок). `filter`/`embed` — раз на канал при інжесті.
6. **Спільний інжест** одним сервісним акаунтом (пул акаунтів — на потім). Контент публічних каналів інжеститься раз на канал; користувач = лише вибір каналів + профіль.
7. **Облік витрат із розбивкою**: `LlmCall` отримує атрибуцію (`kind` ingest|segment|personal, `segmentId?`, `userId?`, `language?`); денний rollup `CostDaily` для дашборда «куди на що пішло» (спільне vs персональне, сегмент, мова, модель) і метрики «вартість на активного юзера за тарифом».

### Цільова модель даних (повна — закладаємо в Етапі 1, логіка частково потім)
- `User`(id = telegramId, `country`, `language`, `tier` free|regional|personal, `cityKey?`, `interestProfile?`, `scheduleCron?`, `timezone?`, createdAt).
- `Country`(code, title, defaultLanguage, isActive) — довідник.
- `Channel` — ГЛОБАЛЬНИЙ (як зараз).
- `Segment`(id, type national|city, countryCode, cityKey?, title).
- `SegmentChannel`(segmentId, channelId) — курація.
- `Subscription`(userId, channelId) — лише для personal.
- `Post` + embeddings — глобальні на канал. `IngestState` — на канал.
- `Digest`(id, `kind` segment|personal, `segmentId?`, `userId?`, `language`, date, status, model, costUsd) + `DigestItem` (як зараз).
- `LlmCall` (+ `kind`, `segmentId?`, `userId?`, `language?`).
- `CostDaily`(date, kind, flow, model, segmentId?, language?, costUsd, inTok, outTok).
- `Settings` singleton → переноситься в `User` (per-user); за потреби лишити глобальний `AppSettings` для дефолтів.

---

## ЕТАП 1 — що РОБИМО зараз (єдиний активний скоуп)
Фундамент мультитенантності та мови. БЕЗ логіки сегментів/тарифної доставки/перекладу/CostDaily-rollup (поля в схемі є, логіка — наступні етапи).

Стартові константи: країна **UA**; мови **uk + en**.

1. **БД з нуля**: скинути поточну БД, одна свіжа міграція з ПОВНОЮ цільовою схемою вище (включно з pgvector vector(768) + HNSW-індекс вручну, як у Phase 0). Сід `Country`=UA.
2. **User identity**: резолв/upsert `User` з `initData` (замість захардкодженого `DIGEST_USER_ID`-власника). `InitDataGuard` мапить `initData.user.id` → `User`. Ти стаєш першим користувачем.
3. **i18n-каркас**: словники UI Mini App (uk/en) + повідомлення бота (uk/en); легка бібліотека або власний словник. `language` користувача керує UI.
4. **Мова дайджесту як параметр**: провести `language` наскрізь до `ComposeService` (замість захардкодженої української). Системні промпти filter/score лишаються мовно-нейтральними.
5. **Флоу реєстрації в Mini App**: екран онбордингу — країна (зі списку active `Country`) → мова (дефолт з `initData.language_code`, змінювана) → тариф (free на старті). Запис у `User`. Перемикач мови в налаштуваннях.
6. **Сумісність пайплайну**: наявний персональний конвеєр працює для тебе як `User` з tier=personal і твоїми каналами; дайджест генерується обраною мовою.

### Критерії приймання Етапу 1
- `docker compose up` + `prisma migrate` проходять на свіжій повній схемі; HNSW присутній.
- Новий користувач відкриває Mini App → онбординг (країна/мова/тариф) → збережено в `User`.
- UI перемикається uk↔en; мова береться з `User`.
- `initData`-auth мапиться на `User` (не на статичний `DIGEST_USER_ID`).
- Персональний дайджест генерується мовою користувача; вартість логується в `LlmCall`.

---

## Поза скоупом зараз (на потім, не робити без запиту)
Логіка сегментів і лінивого розрахунку; тарифна доставка (free/regional reuse); переклад спільних дайджестів; `CostDaily`-rollup і дашборд; платежі (Telegram Stars); пул сервіс-акаунтів; forward-import каналів і discovery (схожі канали); мультимодальність (фото/відео/кружки/голос); міста крім курації UA. Усе це — окремі етапи після Етапу 1.

---

## Обмеження та гардрейли
- Жодних секретів у git; усе через `.env` (gitignored).
- LLM лише за інтерфейсом; логуй токени й вартість кожного виклику.
- Інжест read-only, делікатні ліміти, обробка FLOOD_WAIT/429 з backoff.
- Код простий і читабельний, малі одноцільові сервіси, без передчасних абстракцій.
- Один сервісний акаунт для інжесту (пул — на потім).
- Не виходь за скоуп Етапу 1; якщо вважаєш щось потрібним — спершу спитай.

---

## Відкриті питання (вирішити в новому чаті за потреби)
- Точні ціни тарифів і платіжний провайдер (Telegram Stars) — пізніше.
- Список міст UA для `city`-сегментів і курація `SegmentChannel` — пізніше.
- Коли вмикати реальний багатомовний переклад спільних дайджестів.
- Чи потрібен окремий адмін-інтерфейс для курації сегментів.

## Як почати
Прочитай поточний код (особливо `apps/api/src` модулі та `prisma/schema.prisma`), запропонуй план Етапу 1 по під-кроках і постав уточнювальні питання ПЕРЕД кодуванням. Далі йди малими кроками з перевіркою після кожного.
