import { Caption, List, Placeholder, Section, Skeleton, Subheadline } from '@telegram-apps/telegram-ui';
import type { DigestItemDto } from '@nexus/shared';
import { useLatestDigest } from '../api/queries';
import { DigestItemCard } from '../components/DigestItemCard';
import { formatDate } from '../lib/format';

function groupBySection(items: DigestItemDto[]): { section: string; items: DigestItemDto[] }[] {
  const groups: { section: string; items: DigestItemDto[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.section === item.section) last.items.push(item);
    else groups.push({ section: item.section, items: [item] });
  }
  return groups;
}

function LoadingState() {
  return (
    <List>
      <div style={{ padding: '14px 22px 6px' }}>
        <Skeleton visible style={{ width: 160, height: 20, borderRadius: 6 }} />
      </div>
      <Section>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ padding: '12px 22px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Skeleton visible style={{ width: '85%', height: 16, borderRadius: 6 }} />
            <Skeleton visible style={{ width: '60%', height: 12, borderRadius: 6 }} />
          </div>
        ))}
      </Section>
    </List>
  );
}

export function DigestScreen() {
  const { data, isLoading, error } = useLatestDigest();

  if (isLoading) return <LoadingState />;

  if (error) {
    const empty = error.status === 404;
    return (
      <Placeholder
        header={empty ? 'Ще немає дайджесту' : 'Не вдалося завантажити'}
        description={empty ? 'Згенеруй його командою /digest у боті' : error.message}
      >
        <div style={{ fontSize: 56 }}>{empty ? '🗞' : '⚠️'}</div>
      </Placeholder>
    );
  }

  if (!data) return null;
  const groups = groupBySection(data.items);

  return (
    <List style={{ paddingBottom: 24 }}>
      <div style={{ padding: '14px 22px 2px', display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Subheadline level="1" weight="1">
          🗞 Дайджест
        </Subheadline>
        <Caption style={{ color: 'var(--tgui--hint_color)' }}>
          {formatDate(data.date)} · {data.itemCount} новин
        </Caption>
      </div>
      {groups.map((g) => (
        <Section key={g.section} header={g.section}>
          {g.items.map((item) => (
            <DigestItemCard key={item.id} item={item} />
          ))}
        </Section>
      ))}
    </List>
  );
}
