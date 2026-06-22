import { useState } from 'react';
import { Accordion, Badge, Button, Caption, Text } from '@telegram-apps/telegram-ui';
import { openTelegramLink } from '@telegram-apps/sdk-react';
import type { DigestItemDto } from '@nexus/shared';

function openSource(url: string): void {
  try {
    openTelegramLink(url);
  } catch {
    window.open(url, '_blank');
  }
}

export function DigestItemCard({ item, index }: { item: DigestItemDto; index: number }) {
  const [open, setOpen] = useState(false);
  const hot = item.importance >= 0.85;

  return (
    <Accordion expanded={open} onChange={setOpen}>
      <Accordion.Summary>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Text weight="2">
            {index}. {item.title} {hot ? '🔥' : ''}
          </Text>
          <Caption level="1" style={{ opacity: 0.7 }}>
            {item.summary}
          </Caption>
          <Caption level="2" style={{ opacity: 0.6 }}>
            📡 {item.sourceCount} джерел
          </Caption>
        </div>
      </Accordion.Summary>
      <Accordion.Content>
        <div style={{ padding: '8px 24px 16px' }}>
          {item.details && <Text style={{ whiteSpace: 'pre-wrap' }}>{item.details}</Text>}
          {item.sources.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              {item.sources
                .filter((s) => s.url)
                .map((s, i) => (
                  <Button
                    key={i}
                    size="s"
                    mode="bezeled"
                    onClick={() => openSource(s.url as string)}
                  >
                    {s.channelTitle ? `🔗 ${s.channelTitle}` : `🔗 джерело ${i + 1}`}
                  </Button>
                ))}
            </div>
          )}
          {item.sourceCount > 1 && (
            <Badge type="number" mode="secondary" style={{ marginTop: 8 }}>
              {item.sourceCount}
            </Badge>
          )}
        </div>
      </Accordion.Content>
    </Accordion>
  );
}
