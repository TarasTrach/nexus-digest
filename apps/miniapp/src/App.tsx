import { useEffect, useState, type ReactNode } from 'react';
import { Placeholder, Spinner, Tabbar } from '@telegram-apps/telegram-ui';
import { DigestScreen } from './screens/DigestScreen';
import { ChannelsScreen } from './screens/ChannelsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { useMe } from './api/queries';
import { useI18n, useT } from './i18n';

type Tab = 'digest' | 'channels' | 'settings';

function FullScreen({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {children}
    </div>
  );
}

export function App() {
  const { data: me, isLoading, error } = useMe();
  const { setLang } = useI18n();
  const t = useT();
  const [tab, setTab] = useState<Tab>('digest');

  // The user's saved language drives the whole UI.
  useEffect(() => {
    if (me?.language) setLang(me.language);
  }, [me?.language, setLang]);

  if (isLoading) {
    return (
      <FullScreen>
        <Spinner size="l" />
      </FullScreen>
    );
  }

  if (error) {
    return (
      <FullScreen>
        <Placeholder header={t('digest.errorTitle')} description={error.message}>
          <div style={{ fontSize: 56 }}>⚠️</div>
        </Placeholder>
      </FullScreen>
    );
  }

  if (!me) return null;

  if (!me.onboardedAt) {
    return <OnboardingScreen />;
  }

  return (
    <>
      {tab === 'digest' ? (
        <DigestScreen />
      ) : tab === 'channels' ? (
        <ChannelsScreen />
      ) : (
        <SettingsScreen />
      )}
      <Tabbar style={{ paddingBottom: 'calc(var(--app-safe-bottom))' }}>
        <Tabbar.Item text={t('tab.digest')} selected={tab === 'digest'} onClick={() => setTab('digest')}>
          🗞
        </Tabbar.Item>
        <Tabbar.Item text={t('tab.channels')} selected={tab === 'channels'} onClick={() => setTab('channels')}>
          📡
        </Tabbar.Item>
        <Tabbar.Item text={t('tab.settings')} selected={tab === 'settings'} onClick={() => setTab('settings')}>
          ⚙️
        </Tabbar.Item>
      </Tabbar>
    </>
  );
}
