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
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 450);
  const searching = dq.trim().length >= 2;

  const { data: channels, isLoading } = useChannels();
  const search = useSearchChannels(dq);
  const add = useAddChannel();
  const setActive = useSetChannelActive();
  const del = useDeleteChannel();

  return (
    <List style={{ paddingBottom: 88 }}>
      <Section header="Додати канал" footer="Введи назву каналу — знайду в Telegram">
        <div style={{ padding: '6px 16px' }}>
          <Input placeholder="Пошук каналу…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Section>

      {searching ? (
        <Section header="Результати пошуку">
          {search.isLoading && (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
              <Spinner size="m" />
            </div>
          )}
          {search.data && search.data.length === 0 && (
            <Cell style={{ color: 'var(--tgui--hint_color)' }}>Нічого не знайдено</Cell>
          )}
          {search.data?.map((r) => (
            <Cell
              key={r.tgId}
              before={<Avatar size={40} src={r.avatar ?? undefined} acronym={acronym(r.title)} />}
              subtitle={`${r.username ? `@${r.username} · ` : ''}${formatCount(r.subscribers)} підписників`}
              after={
                r.added ? (
                  <Caption style={{ color: 'var(--tgui--hint_color)' }}>✓ додано</Caption>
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
        <Section header={`Мої канали${channels ? ` (${channels.length})` : ''}`}>
          {isLoading &&
            [0, 1, 2].map((i) => (
              <Cell key={i} before={<Skeleton visible style={{ width: 40, height: 40, borderRadius: 20 }} />}>
                <Skeleton visible style={{ width: '60%', height: 16, borderRadius: 6 }} />
              </Cell>
            ))}
          {channels && channels.length === 0 && (
            <Cell style={{ color: 'var(--tgui--hint_color)' }}>Ще немає каналів — скористайся пошуком вище</Cell>
          )}
          {channels?.map((ch) => (
            <Cell
              key={ch.id}
              before={<Avatar size={40} src={ch.avatar ?? undefined} acronym={acronym(ch.title)} />}
              subtitle={`${ch.username ? `@${ch.username} · ` : ''}${formatCount(ch.subscribers)} підписників`}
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
