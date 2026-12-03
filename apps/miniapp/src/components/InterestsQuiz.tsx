import { Cell, Section, Spinner } from '@telegram-apps/telegram-ui';
import type { InterestStance } from '@nexus/shared';
import { useI18n, useTopicName } from '../i18n';
import { useTopics } from '../api/queries';

export type Stances = Record<string, InterestStance>;

function StanceButton({
  active,
  label,
  activeColor,
  onClick,
}: {
  active: boolean;
  label: string;
  activeColor: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        border: 'none',
        cursor: 'pointer',
        borderRadius: 999,
        width: 38,
        height: 30,
        fontSize: 16,
        lineHeight: '30px',
        padding: 0,
        background: active ? activeColor : 'var(--tgui--secondary_fill, rgba(127,127,127,0.16))',
        opacity: active ? 1 : 0.6,
        transition: 'background 120ms ease, opacity 120ms ease',
      }}
    >
      {label}
    </button>
  );
}

/**
 * Config-driven interest quiz: topics come from the API (data, not code), names
 * are localized on render. Controlled — the parent owns the stance map.
 * Tapping the active stance again clears it back to neutral.
 */
export function InterestsQuiz({
  value,
  onChange,
}: {
  value: Stances;
  onChange: (next: Stances) => void;
}) {
  const { t } = useI18n();
  const topicName = useTopicName();
  const { data: topics, isLoading } = useTopics();

  const setStance = (key: string, stance: InterestStance) => {
    const current = value[key] ?? 'neutral';
    onChange({ ...value, [key]: current === stance ? 'neutral' : stance });
  };

  if (isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}>
        <Spinner size="m" />
      </div>
    );
  }

  return (
    <Section header={t('interests.title')} footer={t('interests.desc')}>
      {(topics ?? []).map((tp) => {
        const stance = value[tp.key] ?? 'neutral';
        return (
          <Cell
            key={tp.key}
            after={
              <div style={{ display: 'flex', gap: 8 }}>
                <StanceButton
                  active={stance === 'like'}
                  label="👍"
                  activeColor="var(--tgui--link_color, #2ea6ff)"
                  onClick={() => setStance(tp.key, 'like')}
                />
                <StanceButton
                  active={stance === 'dislike'}
                  label="🙈"
                  activeColor="var(--tgui--destructive_text_color, #e53935)"
                  onClick={() => setStance(tp.key, 'dislike')}
                />
              </div>
            }
          >
            {topicName(tp.key, tp.title)}
          </Cell>
        );
      })}
    </Section>
  );
}

/** Convert a stance map into the API payload (neutral = omitted). */
export function stancesToInterests(value: Stances): { topicKey: string; stance: InterestStance }[] {
  return Object.entries(value)
    .filter(([, stance]) => stance === 'like' || stance === 'dislike')
    .map(([topicKey, stance]) => ({ topicKey, stance }));
}

/** Convert API interests into a stance map for the controlled quiz. */
export function interestsToStances(
  interests: { topicKey: string; stance: InterestStance }[] | undefined,
): Stances {
  const out: Stances = {};
  for (const it of interests ?? []) out[it.topicKey] = it.stance;
  return out;
}
