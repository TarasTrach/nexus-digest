import { useState } from 'react';
import { Tabbar } from '@telegram-apps/telegram-ui';
import { DigestScreen } from './screens/DigestScreen';
import { ChannelsScreen } from './screens/ChannelsScreen';

type Tab = 'digest' | 'channels';

export function App() {
  const [tab, setTab] = useState<Tab>('digest');

  return (
    <>
      {tab === 'digest' ? <DigestScreen /> : <ChannelsScreen />}
      <Tabbar>
        <Tabbar.Item text="Дайджест" selected={tab === 'digest'} onClick={() => setTab('digest')}>
          🗞
        </Tabbar.Item>
        <Tabbar.Item text="Канали" selected={tab === 'channels'} onClick={() => setTab('channels')}>
          📡
        </Tabbar.Item>
      </Tabbar>
    </>
  );
}
