import { useState, type CSSProperties } from 'react';
import { Accordion, Button, Caption, Text } from '@telegram-apps/telegram-ui';
import { openTelegramLink } from '@telegram-apps/sdk-react';
import type { DigestItemDto } from '@nexus/shared';

const clamp2: CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  color: 'var(--tgui--hint_color)',
};

function openSource(url: string): void {
  try {
    openTelegramLink(url);
  } catch {
    window.open(url, '_blank');
  }
}

export function DigestItemCard({ item }: { item: DigestItemDto }) {
  const [open, setOpen] = useState(false);
  const hot = item.importance >= 0.85;

  return (
    <Accordion expanded={open} onChange={setOpen}>
      <Accordion.Summary
        after={
          <Caption level="2" style={{ color: 'var(--tgui--hint_color)', whiteSpace: 'nowrap' }}>
            📡 {item.sourceCount}
          </Caption>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Text weight="2">
            {hot ? '🔥 ' : ''}
            {item.title}
          </Text>
          {!open && (
            <Caption level="1" style={clamp2}>
              {item.summary}
            </Caption>
          )}
        </div>
      </Accordion.Summary>
      <Accordion.Content>
        <div style={{ padding: '4px 22px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Caption level="1" weight="2" style={{ color: 'var(--tgui--hint_color)' }}>
            {item.summary}
          </Caption>
          {item.details && <Text style={{ whiteSpace: 'pre-wrap' }}>{item.details}</Text>}
          {item.sources.some((s) => s.url) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {item.sources
                .filter((s) => s.url)
                .map((s, i) => (
                  <Button key={i} size="s" mode="bezeled" onClick={() => openSource(s.url as string)}>
                    🔗 {s.channelTitle ?? `джерело ${i + 1}`}
                  </Button>
                ))}
            </div>
          )}
        </div>
      </Accordion.Content>
    </Accordion>
  );
}
