import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Button, Caption, Text } from '@telegram-apps/telegram-ui';
import { openTelegramLink } from '@telegram-apps/sdk-react';
import type { DigestItemDto, DigestMediaDto } from '@nexus/shared';
import { useI18n } from '../i18n';
import { formatRelativeTime, formatSourceCount } from '../lib/format';

const HOT_THRESHOLD = 0.85;
const INITIAL_SOURCES = 3;
const SOURCES_STEP = 10;

/**
 * Card media (one photo/video). Clicks are contained so interacting with the media
 * (e.g. video controls) never toggles the card's expand/collapse. If the object is
 * gone (S3 lifecycle expiry), hide it.
 */
function MediaBlock({ media }: { media: DigestMediaDto }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;

  const mediaStyle: CSSProperties = {
    width: '100%',
    maxHeight: 240,
    objectFit: 'cover',
    display: 'block',
  };

  return (
    <div
      style={{ marginBottom: 12, overflow: 'hidden', borderRadius: 12, lineHeight: 0 }}
      onClick={(e) => e.stopPropagation()}
    >
      {media.type === 'video' ? (
        <video
          src={media.url}
          poster={media.posterUrl}
          controls
          preload="metadata"
          playsInline
          style={mediaStyle}
          onError={() => setFailed(true)}
        />
      ) : (
        <img src={media.url} alt="" loading="lazy" style={mediaStyle} onError={() => setFailed(true)} />
      )}
    </div>
  );
}

const clamp2: CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
};

function FeedIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="currentColor"
      aria-hidden
      style={{ flexShrink: 0 }}
    >
      <circle cx="6.18" cy="17.82" r="2.18" />
      <path d="M4 4.44v2.83c7.03 0 12.73 5.7 12.73 12.73h2.83c0-8.59-6.97-15.56-15.56-15.56zm0 5.66v2.83c3.9 0 7.07 3.17 7.07 7.07h2.83c0-5.47-4.43-9.9-9.9-9.9z" />
    </svg>
  );
}

function openSource(url: string): void {
  try {
    openTelegramLink(url);
  } catch {
    window.open(url, '_blank');
  }
}

export function DigestItemCard({ item }: { item: DigestItemDto }) {
  const [open, setOpen] = useState(false);
  const [visibleSources, setVisibleSources] = useState(INITIAL_SOURCES);
  const { t, lang } = useI18n();
  const hot = item.importance >= HOT_THRESHOLD;
  const sourceLinks = item.sources.filter((s) => s.url);
  const shownSources = sourceLinks.slice(0, visibleSources);

  const toggle = () => setOpen((v) => !v);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  };

  const cardStyle: CSSProperties = {
    borderRadius: 16,
    padding: 16,
    border: hot ? '1px solid rgba(255,120,80,0.30)' : '1px solid rgba(255,255,255,0.07)',
    background: hot
      ? 'linear-gradient(135deg, rgba(255,86,48,0.18) 0%, rgba(255,86,48,0.05) 55%, rgba(255,255,255,0.02) 100%)'
      : 'var(--tgui--section_bg_color, rgba(255,255,255,0.035))',
    boxShadow: hot ? '0 8px 28px rgba(255,86,48,0.10)' : 'none',
    cursor: 'pointer',
  };

  const dividerColor = hot ? 'rgba(255,150,120,0.18)' : 'rgba(255,255,255,0.07)';

  return (
    <div role="button" tabIndex={0} onClick={toggle} onKeyDown={onKeyDown} style={cardStyle}>
      {item.media && <MediaBlock media={item.media} />}
      <Text weight="2" style={{ display: 'block', color: 'var(--tgui--text_color)', lineHeight: '22px' }}>
        {hot ? '🔥 ' : ''}
        {item.title}
      </Text>

      <Caption
        level="1"
        style={{
          display: 'block',
          marginTop: 4,
          color: 'var(--tgui--hint_color)',
          ...(open ? {} : clamp2),
        }}
      >
        {item.summary}
      </Caption>

      {(item.details || sourceLinks.length > 0) && (
        <div
          style={{
            display: 'grid',
            gridTemplateRows: open ? '1fr' : '0fr',
            transition: 'grid-template-rows 0.25s ease',
          }}
        >
          <div style={{ overflow: 'hidden', minHeight: 0 }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                paddingTop: 10,
                opacity: open ? 1 : 0,
                transition: 'opacity 0.2s ease',
              }}
            >
              {item.details && (
                <Text style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{item.details}</Text>
              )}
              {sourceLinks.length > 0 && (
                <div
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {shownSources.map((s, i) => (
                    <Button key={i} size="s" mode="bezeled" onClick={() => openSource(s.url as string)}>
                      {/* Ellipsize the channel title, never the time suffix. */}
                      <span style={{ display: 'flex', alignItems: 'baseline', minWidth: 0, maxWidth: '100%' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                          🔗 {s.channelTitle ?? t('item.sourceFallback', { n: i + 1 })}
                        </span>
                        {s.publishedAt && (
                          <span style={{ opacity: 0.55, fontWeight: 400, whiteSpace: 'pre', flexShrink: 0 }}>
                            {' · '}
                            {formatRelativeTime(s.publishedAt, lang)}
                          </span>
                        )}
                      </span>
                    </Button>
                  ))}
                  {sourceLinks.length > visibleSources && (
                    <Button
                      size="s"
                      mode="plain"
                      onClick={() => setVisibleSources((v) => v + SOURCES_STEP)}
                    >
                      {t('item.moreSources')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div
        style={{
          marginTop: 14,
          paddingTop: 12,
          borderTop: `1px solid ${dividerColor}`,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          color: 'var(--tgui--hint_color)',
        }}
      >
        <FeedIcon />
        <Caption level="2" style={{ color: 'var(--tgui--hint_color)' }}>
          {formatSourceCount(item.sourceCount, lang)}
        </Caption>
      </div>
    </div>
  );
}
