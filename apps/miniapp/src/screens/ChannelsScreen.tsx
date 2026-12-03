import { useEffect, useState } from 'react';
import {
  Avatar,
  Caption,
  Cell,
  IconButton,
  Input,
  List,
  Section,
  Skeleton,
  Spinner,
  Switch,
} from '@telegram-apps/telegram-ui';
import {
  useAddChannel,
  useChannels,
  useDeleteChannel,
  useSearchChannels,
  useSetChannelActive,
} from '../api/queries';
import { formatCount } from '../lib/format';
import { useI18n } from '../i18n';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

function acronym(title: string): string {
  return (title.trim()[0] ?? '?').toUpperCase();
}

export function ChannelsScreen() {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 450);
  const searching = dq.trim().length >= 2;

  const { data: channels, isLoading } = useChannels();
  const search = useSearchChannels(dq);
  const add = useAddChannel();
  const setActive = useSetChannelActive();
  const del = useDeleteChannel();

  return (
    <List style={{ paddingBottom: 'calc(88px + var(--app-safe-bottom))' }}>
      <Section header={t('channels.addHeader')} footer={t('channels.addFooter')}>
        <div style={{ padding: '6px 16px' }}>
          <Input placeholder={t('channels.searchPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Section>

      {searching ? (
        <Section header={t('channels.searchResults')}>
          {search.isLoading && (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
              <Spinner size="m" />
            </div>
          )}
          {search.data && search.data.length === 0 && (
            <Cell style={{ color: 'var(--tgui--hint_color)' }}>{t('channels.nothingFound')}</Cell>
          )}
          {search.data?.map((r) => (
            <Cell
              key={r.tgId}
              before={<Avatar size={40} src={r.avatar ?? undefined} acronym={acronym(r.title)} />}
              subtitle={`${r.username ? `@${r.username} · ` : ''}${formatCount(r.subscribers, lang)} ${t('channels.subscribers')}`}
              after={
                r.added ? (
                  <Caption style={{ color: 'var(--tgui--hint_color)' }}>{t('channels.added')}</Caption>
                ) : (
                  <IconButton
                    mode="bezeled"
                    onClick={() => r.username && add.mutate(r.username)}
                    disabled={add.isPending}
                  >
                    ＋
                  </IconButton>
                )
              }
            >
              {r.title}
            </Cell>
          ))}
        </Section>
      ) : (
        <Section header={`${t('channels.mine')}${channels ? ` (${channels.length})` : ''}`}>
          {isLoading &&
            [0, 1, 2].map((i) => (
              <Cell key={i} before={<Skeleton visible style={{ width: 40, height: 40, borderRadius: 20 }} />}>
                <Skeleton visible style={{ width: '60%', height: 16, borderRadius: 6 }} />
              </Cell>
            ))}
          {channels && channels.length === 0 && (
            <Cell style={{ color: 'var(--tgui--hint_color)' }}>{t('channels.empty')}</Cell>
          )}
          {channels?.map((ch) => (
            <Cell
              key={ch.id}
              before={<Avatar size={40} src={ch.avatar ?? undefined} acronym={acronym(ch.title)} />}
              subtitle={`${ch.username ? `@${ch.username} · ` : ''}${formatCount(ch.subscribers, lang)} ${t('channels.subscribers')}`}
              after={
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Switch
                    checked={ch.isActive}
                    onChange={() => setActive.mutate({ id: ch.id, isActive: !ch.isActive })}
                  />
                  <IconButton mode="plain" onClick={() => del.mutate(ch.id)}>
                    🗑
                  </IconButton>
                </div>
              }
            >
              {ch.title}
            </Cell>
          ))}
        </Section>
      )}
    </List>
  );
}
