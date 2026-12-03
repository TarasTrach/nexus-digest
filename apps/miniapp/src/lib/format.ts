import type { Language } from '@nexus/shared';

const LOCALES: Record<Language, string> = { uk: 'uk-UA', en: 'en-US' };

function localeFor(language: Language): string {
  return LOCALES[language] ?? LOCALES.uk;
}

/** 3129116 -> "3,1 млн" (uk) / "3.1M" (en) */
export function formatCount(n: number | null | undefined, language: Language = 'uk'): string {
  if (typeof n !== 'number') return '—';
  return new Intl.NumberFormat(localeFor(language), {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n);
}

/** "2026-06-22" -> "22 червня" (uk) / "June 22" (en) */
export function formatDate(iso: string, language: Language = 'uk'): string {
  try {
    return new Intl.DateTimeFormat(localeFor(language), {
      day: 'numeric',
      month: 'long',
    }).format(new Date(`${iso}T00:00:00`));
  } catch {
    return iso;
  }
}

/** ISO timestamp -> "2 год тому" (uk) / "2 hr. ago" (en); under a minute -> "щойно"/"just now". */
export function formatRelativeTime(iso: string, language: Language = 'uk'): string | null {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  // Clamp to zero so a client clock behind the server never yields "in 2 minutes".
  const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (minutes < 1) return language === 'en' ? 'just now' : 'щойно';
  const rtf = new Intl.RelativeTimeFormat(localeFor(language), { style: 'short' });
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  return rtf.format(-Math.floor(hours / 24), 'day');
}

/** 6 -> "6 джерел" (uk) / "6 sources" (en), with correct plural forms. */
export function formatSourceCount(n: number, language: Language = 'uk'): string {
  const category = new Intl.PluralRules(localeFor(language)).select(n);
  if (language === 'en') {
    return `${n} ${category === 'one' ? 'source' : 'sources'}`;
  }
  // Ukrainian: one -> джерело, few -> джерела, many/other -> джерел.
  const word = category === 'one' ? 'джерело' : category === 'few' ? 'джерела' : 'джерел';
  return `${n} ${word}`;
}
