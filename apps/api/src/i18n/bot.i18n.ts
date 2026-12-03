import type { Language } from '@nexus/shared';

// Lightweight bot message dictionary. Keys are language-neutral; values per language.
const uk = {
  start:
    'Привіт! Я твій новинний дайджест.\n\n' +
    '/digest — згенерувати свіжий дайджест\n' +
    '/app — відкрити Mini App\n' +
    '/channels — керувати каналами',
  digestQueued: 'Генерую дайджест… (~1-2 хв) Надішлю, щойно буде готово.',
  appOpen: 'Відкрити Nexus Digest:',
  appButton: '🗞 Відкрити дайджест',
  appNoUrl: 'WEBAPP_URL не задано в .env (постав публічний https-URL Mini App).',
  channelsTitle: '<b>Канали ({count}):</b>',
  channelsEmpty: 'Каналів ще немає. Натисни «➕ Додати канал».',
  addPrompt: 'Надішли @username каналу (або посилання t.me/...).',
  added: 'Додано: {title} (@{username})',
  addFailed: 'Не вдалося додати канал: {error}',
  addButton: '➕ Додати канал',
  done: 'Готово',
  removed: 'Видалено',
  emptyDigest: 'Сьогодні новин для дайджесту не знайшлося.',
  digestTitle: 'Дайджест',
  newsWord: 'новин',
  sourcesWord: 'джерел',
} as const;

type BotKey = keyof typeof uk;

const en: Record<BotKey, string> = {
  start:
    'Hi! I am your news digest.\n\n' +
    '/digest — generate a fresh digest\n' +
    '/app — open the Mini App\n' +
    '/channels — manage channels',
  digestQueued: 'Generating your digest… (~1-2 min). I will send it as soon as it is ready.',
  appOpen: 'Open Nexus Digest:',
  appButton: '🗞 Open digest',
  appNoUrl: 'WEBAPP_URL is not set in .env (set the public https URL of the Mini App).',
  channelsTitle: '<b>Channels ({count}):</b>',
  channelsEmpty: 'No channels yet. Tap “➕ Add channel”.',
  addPrompt: 'Send the channel @username (or a t.me/... link).',
  added: 'Added: {title} (@{username})',
  addFailed: 'Could not add the channel: {error}',
  addButton: '➕ Add channel',
  done: 'Done',
  removed: 'Removed',
  emptyDigest: 'No news for the digest today.',
  digestTitle: 'Digest',
  newsWord: 'stories',
  sourcesWord: 'sources',
};

const botDict: Record<Language, Record<BotKey, string>> = { uk, en };

function dictFor(language: string): Record<BotKey, string> {
  return botDict[(language as Language) in botDict ? (language as Language) : 'uk'];
}

/** Translate a bot message key with optional `{param}` interpolation. */
export function bt(
  language: string,
  key: BotKey,
  params?: Record<string, string | number>,
): string {
  let s = dictFor(language)[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

// Localized names for the topic taxonomy (keys are language-neutral Topic.key).
const topicNames: Record<Language, Record<string, string>> = {
  uk: {
    politics: 'Політика',
    war: 'Війна',
    economy: 'Економіка',
    tech: 'Технології',
    ai: 'AI',
    crypto: 'Крипто',
    sports: 'Спорт',
    science: 'Наука',
    world: 'Світ',
    society: 'Суспільство',
    culture: 'Культура',
    health: "Здоров'я",
    other: 'Інше',
  },
  en: {
    politics: 'Politics',
    war: 'War',
    economy: 'Economy',
    tech: 'Tech',
    ai: 'AI',
    crypto: 'Crypto',
    sports: 'Sports',
    science: 'Science',
    world: 'World',
    society: 'Society',
    culture: 'Culture',
    health: 'Health',
    other: 'Other',
  },
};

/** Localized display name for a topic key (falls back to uk, then the raw key). */
export function topicName(language: string, key: string): string {
  const lang: Language = (language as Language) in topicNames ? (language as Language) : 'uk';
  return topicNames[lang][key] ?? topicNames.uk[key] ?? key;
}
