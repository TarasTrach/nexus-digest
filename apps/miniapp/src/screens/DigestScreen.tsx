import { Caption, Placeholder, Skeleton } from '@telegram-apps/telegram-ui';
import type { DigestItemDto } from '@nexus/shared';
import { useLatestDigest } from '../api/queries';
import { DigestItemCard } from '../components/DigestItemCard';
import { formatDate } from '../lib/format';
import { useI18n, useTopicName } from '../i18n';

const PAGE_BG = 'var(--tgui--secondary_bg_color)';
const CARD_BG = 'var(--tgui--section_bg_color, rgba(255,255,255,0.035))';

function groupByTopic(items: DigestItemDto[]): { topicKey: string; items: DigestItemDto[] }[] {
  const groups: { topicKey: string; items: DigestItemDto[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.topicKey === item.topicKey) last.items.push(item);
    else groups.push({ topicKey: item.topicKey, items: [item] });
  }
  return groups;
}

function SectionHeader({ title }: { title: string }) {
  return (
    <div style={{ padding: '18px 4px 10px' }}>
      <Caption
        level="2"
        style={{
          textTransform: 'uppercase',
          letterSpacing: '0.09em',
          fontWeight: 600,
          color: 'var(--tgui--hint_color)',
        }}
      >
        {title}
      </Caption>
    </div>
  );
}

function LoadingState() {
  return (
    <div style={{ minHeight: '100vh', background: PAGE_BG, padding: '16px 16px calc(88px + var(--app-safe-bottom))' }}>
      <Skeleton visible style={{ width: 140, height: 13, borderRadius: 6 }} />
      <div style={{ height: 20 }} />
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            marginBottom: 12,
            borderRadius: 16,
            padding: 16,
            border: '1px solid rgba(255,255,255,0.07)',
            background: CARD_BG,
          }}
        >
          <Skeleton visible style={{ width: '85%', height: 16, borderRadius: 6 }} />
          <div style={{ height: 8 }} />
          <Skeleton visible style={{ width: '60%', height: 12, borderRadius: 6 }} />
          <div style={{ height: 18 }} />
          <Skeleton visible style={{ width: 84, height: 10, borderRadius: 6 }} />
        </div>
      ))}
    </div>
  );
}

export function DigestScreen() {
  const { data, isLoading, error } = useLatestDigest();
  const { t, lang } = useI18n();
  const topicName = useTopicName();

  if (isLoading) return <LoadingState />;

  if (error) {
    const empty = error.status === 404;
    return (
      <Placeholder
        header={empty ? t('digest.emptyTitle') : t('digest.errorTitle')}
        description={empty ? t('digest.emptyDesc') : error.message}
      >
        <div style={{ fontSize: 56 }}>{empty ? '🗞' : '⚠️'}</div>
      </Placeholder>
    );
  }

  if (!data) return null;
  const groups = groupByTopic(data.items);

  return (
    <div style={{ minHeight: '100vh', background: PAGE_BG, paddingBottom: 'calc(88px + var(--app-safe-bottom))' }}>
      <div style={{ padding: '14px 20px 2px' }}>
        <Caption style={{ color: 'var(--tgui--hint_color)' }}>
          {t('digest.meta', { date: formatDate(data.date, lang), count: data.itemCount })}
        </Caption>
      </div>

      {groups.map((g) => (
        <section key={g.topicKey} style={{ padding: '0 16px' }}>
          <SectionHeader title={topicName(g.topicKey)} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {g.items.map((item) => (
              <DigestItemCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
