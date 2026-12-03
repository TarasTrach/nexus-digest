import { useEffect, useState } from 'react';
import { Button, Cell, List, Section } from '@telegram-apps/telegram-ui';
import type { Language } from '@nexus/shared';
import { useInterests, useMe, useSetInterests, useSetLanguage } from '../api/queries';
import { useI18n } from '../i18n';
import {
  InterestsQuiz,
  interestsToStances,
  stancesToInterests,
  type Stances,
} from '../components/InterestsQuiz';

const LANGUAGES: Language[] = ['uk', 'en'];
const LANGUAGE_LABELS: Record<Language, string> = { uk: 'Українська', en: 'English' };

export function SettingsScreen() {
  const { t, lang, setLang } = useI18n();
  const { data: me } = useMe();
  const setLanguage = useSetLanguage();
  const { data: interests } = useInterests();
  const saveInterests = useSetInterests();

  const [stances, setStances] = useState<Stances>({});
  const [dirty, setDirty] = useState(false);

  // Seed the editor from saved interests whenever they (re)load.
  useEffect(() => {
    if (interests) {
      setStances(interestsToStances(interests));
      setDirty(false);
    }
  }, [interests]);

  const choose = (l: Language) => {
    setLang(l); // instant UI switch
    setLanguage.mutate(l); // persist to the user
  };

  const update = (next: Stances) => {
    setStances(next);
    setDirty(true);
  };

  const onSave = () =>
    saveInterests.mutate(
      { interests: stancesToInterests(stances) },
      { onSuccess: () => setDirty(false) },
    );

  return (
    <List style={{ paddingBottom: 'calc(88px + var(--app-safe-bottom))' }}>
      <Section header={t('settings.language')}>
        {LANGUAGES.map((l) => (
          <Cell
            key={l}
            onClick={() => choose(l)}
            after={lang === l ? <span style={{ color: 'var(--tgui--link_color)', fontSize: 18 }}>✓</span> : null}
          >
            {LANGUAGE_LABELS[l]}
          </Cell>
        ))}
      </Section>

      <InterestsQuiz value={stances} onChange={update} />
      <div style={{ padding: '4px 16px 8px' }}>
        <Button
          size="l"
          stretched
          loading={saveInterests.isPending}
          disabled={!dirty || saveInterests.isPending}
          onClick={onSave}
        >
          {!dirty && saveInterests.isSuccess ? t('interests.saved') : t('interests.save')}
        </Button>
      </div>

      {me && (
        <Section header={t('settings.title')}>
          <Cell after={me.country ?? '—'}>{t('settings.country')}</Cell>
          <Cell after={me.tier ?? '—'}>{t('settings.tier')}</Cell>
        </Section>
      )}
    </List>
  );
}
