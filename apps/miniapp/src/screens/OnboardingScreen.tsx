import { useEffect, useState, type ReactNode } from 'react';
import { Button, Cell, List, Section, Subheadline, Text } from '@telegram-apps/telegram-ui';
import type { Language, Tier } from '@nexus/shared';
import { useCompleteOnboarding, useCountries, useMe } from '../api/queries';
import { useI18n, normalizeLanguage } from '../i18n';
import type { UiKey } from '../i18n/dict';
import { InterestsQuiz, stancesToInterests, type Stances } from '../components/InterestsQuiz';

/** Telegram already tells us uk/en -> no need to ask for the language. */
function isUkOrEn(code: string | null | undefined): boolean {
  const c = (code ?? '').toLowerCase();
  return c.startsWith('uk') || c.startsWith('en');
}

const LANGUAGES: Language[] = ['uk', 'en'];
const LANGUAGE_LABELS: Record<Language, string> = { uk: 'Українська', en: 'English' };
const TIERS: Tier[] = ['free', 'regional', 'personal'];
const TIER_LABEL: Record<Tier, UiKey> = {
  free: 'tier.free',
  regional: 'tier.regional',
  personal: 'tier.personal',
};
const TIER_DESC: Record<Tier, UiKey> = {
  free: 'tier.freeDesc',
  regional: 'tier.regionalDesc',
  personal: 'tier.personalDesc',
};

function Check({ selected }: { selected: boolean }) {
  return selected ? <span style={{ color: 'var(--tgui--link_color)', fontSize: 18 }}>✓</span> : null;
}

export function OnboardingScreen() {
  const { t, lang, setLang } = useI18n();
  const { data: me } = useMe();
  const { data: countries } = useCountries();
  const complete = useCompleteOnboarding();

  // Ask for the language only when Telegram's code isn't already uk/en.
  const askLanguage = !isUkOrEn(me?.languageCode);

  const [step, setStep] = useState(0);
  const [language, setLanguageState] = useState<Language>(
    askLanguage ? lang : normalizeLanguage(me?.languageCode),
  );
  const [country, setCountry] = useState('');
  const [tier, setTier] = useState<Tier>('free');
  const [interests, setInterests] = useState<Stances>({});

  // Default to the first active country once the list loads.
  useEffect(() => {
    if (!country && countries && countries.length > 0) setCountry(countries[0].code);
  }, [countries, country]);

  // Picking a language live-switches the onboarding UI too.
  const chooseLanguage = (l: Language) => {
    setLanguageState(l);
    setLang(l);
  };

  const languageStep = {
    title: t('onboarding.stepLanguage'),
    body: (
      <Section>
        {LANGUAGES.map((l) => (
          <Cell key={l} onClick={() => chooseLanguage(l)} after={<Check selected={language === l} />}>
            {LANGUAGE_LABELS[l]}
          </Cell>
        ))}
      </Section>
    ),
    canAdvance: true,
  };

  const steps: { title: string; body: ReactNode; canAdvance: boolean }[] = [
    ...(askLanguage ? [languageStep] : []),
    {
      title: t('onboarding.stepCountry'),
      body: (
        <Section>
          {(countries ?? []).map((c) => (
            <Cell key={c.code} onClick={() => setCountry(c.code)} after={<Check selected={country === c.code} />}>
              {c.title}
            </Cell>
          ))}
        </Section>
      ),
      canAdvance: !!country,
    },
    {
      title: t('onboarding.stepInterests'),
      body: <InterestsQuiz value={interests} onChange={setInterests} />,
      canAdvance: true,
    },
    {
      title: t('onboarding.stepTier'),
      body: (
        <Section>
          {TIERS.map((tr) => (
            <Cell
              key={tr}
              onClick={() => setTier(tr)}
              subtitle={t(TIER_DESC[tr])}
              after={<Check selected={tier === tr} />}
            >
              {t(TIER_LABEL[tr])}
            </Cell>
          ))}
        </Section>
      ),
      canAdvance: true,
    },
  ];

  const current = steps[step];
  const isLast = step === steps.length - 1;
  const finish = () =>
    complete.mutate({ language, country, tier, interests: stancesToInterests(interests) });

  return (
    <List style={{ paddingBottom: 96 }}>
      <div style={{ padding: '18px 22px 4px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Subheadline level="1" weight="1">
          {t('onboarding.welcomeTitle')}
        </Subheadline>
        <Text style={{ color: 'var(--tgui--hint_color)' }}>{t('onboarding.welcomeDesc')}</Text>
      </div>
      <div style={{ padding: '10px 22px 0' }}>
        <Subheadline level="2" weight="2">
          {current.title}
        </Subheadline>
      </div>
      {current.body}

      <div
        style={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          padding: 16,
          display: 'flex',
          gap: 10,
          background: 'var(--tgui--bg_color)',
        }}
      >
        {step > 0 && (
          <Button
            size="l"
            mode="bezeled"
            stretched
            disabled={complete.isPending}
            onClick={() => setStep(step - 1)}
          >
            {t('onboarding.back')}
          </Button>
        )}
        {isLast ? (
          <Button
            size="l"
            stretched
            loading={complete.isPending}
            disabled={!current.canAdvance || complete.isPending}
            onClick={finish}
          >
            {complete.isPending ? t('onboarding.saving') : t('onboarding.finish')}
          </Button>
        ) : (
          <Button size="l" stretched disabled={!current.canAdvance} onClick={() => setStep(step + 1)}>
            {t('onboarding.next')}
          </Button>
        )}
      </div>
    </List>
  );
}
