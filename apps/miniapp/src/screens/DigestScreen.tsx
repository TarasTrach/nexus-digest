import { List, Placeholder, Section, Spinner, Title } from '@telegram-apps/telegram-ui';
import type { DigestItemDto } from '@nexus/shared';
import { useLatestDigest } from '../api/queries';
import { DigestItemCard } from '../components/DigestItemCard';

interface SectionGroup {
  section: string;
  items: { item: DigestItemDto; index: number }[];
}

function groupBySection(items: DigestItemDto[]): SectionGroup[] {
  const groups: SectionGroup[] = [];
  items.forEach((item, i) => {
    const last = groups[groups.length - 1];
    if (last && last.section === item.section) {
      last.items.push({ item, index: i + 1 });
    } else {
      groups.push({ section: item.section, items: [{ item, index: i + 1 }] });
    }
  });
  return groups;
}

export function DigestScreen() {
  const { data, isLoading, error } = useLatestDigest();

  if (isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
        <Spinner size="l" />
      </div>
    );
  }

  if (error) {
    if (error.status === 404) {
      return (
        <Placeholder header="Ще немає дайджесту" description="Згенеруй його командою /digest у боті">
          <div style={{ fontSize: 56 }}>🗞</div>
        </Placeholder>
      );
    }
    return (
      <Placeholder header="Не вдалося завантажити" description={error.message}>
        <div style={{ fontSize: 56 }}>⚠️</div>
      </Placeholder>
    );
  }

  if (!data) return null;

  const groups = groupBySection(data.items);

  return (
    <List>
      <div style={{ padding: '16px 24px 4px' }}>
        <Title level="2" weight="1">
          🗞 Дайджест
        </Title>
        <div style={{ opacity: 0.6, fontSize: 14 }}>
          {data.date} · {data.itemCount} новин
        </div>
      </div>
      {groups.map((g) => (
        <Section key={g.section} header={g.section}>
          {g.items.map(({ item, index }) => (
            <DigestItemCard key={item.id} item={item} index={index} />
          ))}
        </Section>
      ))}
    </List>
  );
}
