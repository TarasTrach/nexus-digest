import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { retrieveLaunchParams } from '@telegram-apps/sdk-react';
import type { Language } from '@nexus/shared';
import { dict, type UiKey } from './dict';

type Params = Record<string, string | number>;

function translate(lang: Language, key: UiKey, params?: Params): string {
  let s = dict[lang]?.[key] ?? dict.uk[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

export function normalizeLanguage(code: string | null | undefined): Language {
  return (code ?? '').toLowerCase().startsWith('en') ? 'en' : 'uk';
}

/** Best-effort initial language from the Telegram initData (before /api/me resolves). */
export function detectInitialLanguage(): Language {
  try {
    const lp = retrieveLaunchParams() as unknown as {
      tgWebAppData?: { user?: { languageCode?: string } };
    };
    return normalizeLanguage(lp.tgWebAppData?.user?.languageCode);
  } catch {
    return 'uk';
  }
}

interface I18nContextValue {
  lang: Language;
  setLang: (l: Language) => void;
  t: (key: UiKey, params?: Params) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initial,
  children,
}: {
  initial?: Language;
  children: ReactNode;
}) {
  const [lang, setLang] = useState<Language>(initial ?? 'uk');
  // Keep in sync if the detected/initial language changes (e.g. resolved later).
  useEffect(() => {
    if (initial) setLang(initial);
  }, [initial]);

  const t = useCallback((key: UiKey, params?: Params) => translate(lang, key, params), [lang]);
  const value = useMemo<I18nContextValue>(() => ({ lang, setLang, t }), [lang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}

export function useT(): (key: UiKey, params?: Params) => string {
  return useI18n().t;
}

/**
 * Localized topic name from a language-neutral Topic.key. Falls back to a
 * provided label (e.g. the API's dev title) or the raw key for unknown topics.
 */
export function useTopicName(): (key: string, fallback?: string) => string {
  const { t } = useI18n();
  return (key: string, fallback?: string) => {
    const dictKey = `topic.${key}` as UiKey;
    const label = t(dictKey);
    return label === dictKey ? (fallback ?? key) : label;
  };
}
