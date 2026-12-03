import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Language } from '@nexus/shared';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { LlmContext } from '../llm/types';
import { ClusterMember, ScoredCluster, selectionScore } from '../dedup/cluster.types';
import { cosine, parseVector } from '../dedup/vector.util';
import { isRoundup } from '../filter/ad-rules';

export const MIN_IMPORTANCE = 0.3;
// No single topic may take more than this share of the digest, so a dominant theme
// (e.g. war) cannot crowd everything else out. The cap is computed against the
// EFFECTIVE digest size (what actually passes the gate, bounded by maxItems) — not
// against maxItems, which previously let a topic overshoot its share on shorter days.
const MAX_TOPIC_SHARE = 0.3;
// High-confirmation override: a story reported by at least this many DISTINCT channels is
// genuine top news even if its topic already hit the diversity cap. On a mega-event day
// one story spawns ~15 near-top clusters in a single topic, so the flat cap otherwise
// drops strongly cross-sourced stories (a 16-channel war-crimes case, a 14-channel jet
// story) in favour of single-source back-fill in quieter topics. Near-duplicate fragments
// re-admitted here collapse in the post-compose merge, so the distinct stories are what
// survive. Set high (independent confirmation, not mere reposting).
// The bypass is GATED: it only admits a cluster at least as strong as the weakest
// already-selected story of its topic — high confirmation lets a story compete for a
// slot, not queue-jump the cap. Ungated, sub-gate-strength ≥8-src war items rode in
// over the cap while stronger 2-7-src stories of the same topic (a 0.93 farm-strike
// with a fatality, a 0.92 gas-station strike) stayed capped out — inflating the war
// share the cap exists to bound. Event fragments cover the original mega-event case.
const HIGH_CONFIRM_SOURCES = 8;
// Fragments of ONE event (representative cosine >= DUP_COSINE_THRESHOLD) fold into a
// single card post-compose, so during selection they must not each burn a topic-cap
// slot: on a mega-event day ~8 near-duplicate casualty-update clusters of one attack
// ate the whole war cap and squeezed out DISTINCT stories (a 0.92/7-src sabotage case
// never shipped). Fragments are still selected — their sources must ride into the
// merged card — but only the first counts toward the cap, and a runaway event is
// bounded per event. Embedding-based, so no per-country rules are needed.
const EVENT_MAX_FRAGMENTS = 5;
const BATCH_SIZE = 6;
// Compose input: a story is summarized from several posts of its cluster, not just
// the medoid. The medoid anchors "what the story is"; the newest posts carry the
// final numbers (casualty counts grow all day); the biggest channels add authority.
// 6 -> 8: on mid-size clusters a 6-post slice dropped rebuttal/correction posts (the
// "Skelya" regiment card shipped one-sided because the unit's denial fell outside it).
const INPUT_POSTS_MAX = 8;
// Mass events (hundreds of posts) need a wider slice: with 6 posts the model missed
// the city-wide wounded count and mixed two under-rubble figures on a 268-post story.
// Widened to 12 (from 9): on a 202-post lead story the model paired a fresh death toll
// with a STALE wounded count because the freshest "wounded" post fell outside the sample.
const INPUT_POSTS_MAX_LARGE = 12;
const LARGE_CLUSTER_POSTS = 50;
// Monster events proved wider still: with 12 posts the freshest "wounded" total of a
// 195-post story fell outside the slice while a SIBLING cluster of the same attack
// carried it — the digest shipped 91 vs 99 wounded for one event. The widest slice and
// a longer newest-tail apply above this bar.
const INPUT_POSTS_MAX_HUGE = 14;
const HUGE_CLUSTER_POSTS = 150;
const INPUT_AUTHORITY = 2; // posts from the largest remaining channels
const REPRESENTATIVE_CHARS = 1200;
const INPUT_POST_CHARS = 700;
// Two selected clusters whose representatives are this similar are the same story
// that clustering fragmented (greedy centroid-linkage is order-dependent); merge
// them so the digest never shows a duplicate. Set at the clustering merge bar (0.90):
// measured medoid cosine for a real same-event pair (two reports of one Sumy strike)
// was 0.907, while distinct same-template stories (strikes on other cities) sat at
// <=0.875 — so 0.90 lands cleanly in that gap. Paired with an exact title/summary
// check that catches byte-identical fragments regardless of embedding drift.
const DUP_COSINE_THRESHOLD = 0.9;
// Letters that exist in Russian but not in Ukrainian — a reliable marker that
// non-Ukrainian text leaked into a uk digest despite the "always Ukrainian" prompt.
const RUSSIAN_LETTERS = /[ъыэё]/i;
// The model's own reasoning/uncertainty leaking into published text — caught live: an
// item shipped "(згідно з джерелом, де вказано 2026 рік, але це, ймовірно, помилка,
// оскільки дайджест формується 03.07.2024)". These are distinctive meta-comment shapes,
// not ordinary "ймовірно загинув" hedging, so the guard stays precise.
const META_COMMENTARY =
  /ймовірно,?\s+(це\s+)?помилк|згідно з джерел|у джерел[іеі]\s+(вказано|зазначено|сказано)|дайджест\s+форму|probably an error|according to the source|the digest is (being )?generated/iu;
function hasMetaCommentary(text: string): boolean {
  return META_COMMENTARY.test(text);
}
/** Last-resort removal of a parenthetical that carries the model's meta-commentary. */
function stripMetaCommentary(g: ComposedItem): ComposedItem {
  const strip = (t: string) =>
    t
      .replace(/\s*\([^)]*(?:ймовірно|згідно з джерел|у джерел|дайджест форму|probably an error|according to the source)[^)]*\)/giu, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  return { ...g, title: strip(g.title), summary: strip(g.summary), details: strip(g.details) };
}
// How many source links to keep on an item (links are scraped from post texts and
// get noisy on big clusters).
const MAX_ITEM_LINKS = 5;

/** Case/punct-insensitive headline key for exact-duplicate detection. */
function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function hasRussianLetters(text: string): boolean {
  return RUSSIAN_LETTERS.test(text);
}

// Numeric fact-guard: every digit token in generated text must exist somewhere in the
// posts the model actually saw, otherwise the number was invented (e.g. a headline
// claiming "100 wounded" when every source says 11). Checking against the exact
// compose input (not the whole cluster) keeps the guard strict even on huge clusters,
// where a union over hundreds of posts would let almost any number pass.
// Sources often group thousands with (non-breaking/thin) spaces — "1 949" — while the
// model writes "1949"; tokens are normalized by stripping group separators, and the
// SOURCE set additionally keeps the plain ungrouped tokens so either form matches.
const GROUP_SEP = /[ \u00A0\u202F\u2009]/;
const DIGIT_TOKEN_GROUPED = new RegExp(`\\d+(?:${GROUP_SEP.source}\\d{3})*(?:[.,]\\d+)?`, 'g');
const DIGIT_TOKEN_PLAIN = /\d+(?:[.,]\d+)?/g;

// Word numerals ("п'ять КАБів", "двоє загиблих") previously bypassed the digit guard
// entirely. Both generated and source text map them to digit tokens so a written-out
// casualty count is checked like a digit. JS \b does not work for Cyrillic, hence the
// explicit letter-boundary lookarounds. "один/one" is intentionally omitted (too
// common as a pronoun/article to be a reliable count).
const WORD_BOUND_L = '(?<![\\p{L}\\p{N}])';
const WORD_BOUND_R = '(?![\\p{L}\\p{N}])';
function wordNum(core: string, value: number): { re: RegExp; token: string } {
  return { re: new RegExp(`${WORD_BOUND_L}(?:${core})${WORD_BOUND_R}`, 'iu'), token: String(value) };
}
const WORD_NUMBERS: { re: RegExp; token: string }[] = [
  wordNum("дв(?:а|і|ох|ома)|двоє|обидв(?:а|і|ох)|two|both", 2),
  wordNum('тр(?:и|ьох|ьома)|троє|three', 3),
  wordNum('чотир(?:и|ьох|ма)|четверо|four', 4),
  wordNum("п['’ʼ]ят(?:ь|и|ьох|ьма|еро)?|five", 5),
  wordNum('шіст(?:ь|и|ьох|ьма)?|шестеро|шести|six', 6),
  wordNum('сім|семи|сімох|сімома|семеро|seven', 7),
  wordNum('вісім|восьми|вісьмох|вісьмома|восьмеро|eight', 8),
  wordNum("дев['’ʼ]ят(?:ь|и|ьох|ьма|еро)?|nine", 9),
  wordNum('десят(?:ь|и|ьох|ьма|еро)?|ten', 10),
  wordNum('одинадцят(?:ь|и|ьох)?|eleven', 11),
  wordNum('дванадцят(?:ь|и|ьох)?|twelve', 12),
  wordNum('тринадцят(?:ь|и|ьох)?|thirteen', 13),
  wordNum('чотирнадцят(?:ь|и|ьох)?|fourteen', 14),
  wordNum("п['’ʼ]ятнадцят(?:ь|и|ьох)?|fifteen", 15),
  wordNum('шістнадцят(?:ь|и|ьох)?|sixteen', 16),
  wordNum('сімнадцят(?:ь|и|ьох)?|seventeen', 17),
  wordNum('вісімнадцят(?:ь|и|ьох)?|eighteen', 18),
  wordNum("дев['’ʼ]ятнадцят(?:ь|и|ьох)?|nineteen", 19),
  wordNum('двадцят(?:ь|и|ьох)?|twenty', 20),
];

function normalizeDigitToken(raw: string): string {
  return raw.replace(new RegExp(GROUP_SEP.source, 'g'), '').replace(',', '.');
}

function normalizeApostrophes(text: string): string {
  return text.replace(/[’ʼ`]/g, "'");
}

function wordDigitTokens(text: string): Set<string> {
  const t = normalizeApostrophes(text);
  const out = new Set<string>();
  for (const w of WORD_NUMBERS) if (w.re.test(t)) out.add(w.token);
  return out;
}

/** Digit tokens of generated text (thousands-group + word-numeral normalized). */
function digitTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.match(DIGIT_TOKEN_GROUPED) ?? []) out.add(normalizeDigitToken(m));
  for (const t of wordDigitTokens(text)) out.add(t);
  return out;
}

/** Source-side tokens: grouped ("1 949"->"1949"), plain ("1","949") and word forms. */
function sourceDigitTokens(text: string): Set<string> {
  const out = digitTokens(text);
  for (const m of text.match(DIGIT_TOKEN_PLAIN) ?? []) out.add(normalizeDigitToken(m));
  return out;
}

/** Digit tokens in `generatedText` that do not occur in the source token set. */
function unsupportedDigits(generatedText: string, sourceTokens: Set<string>): string[] {
  return [...digitTokens(generatedText)].filter((t) => !sourceTokens.has(t));
}

// An invented YEAR is worse than an invented count: it re-dates the whole event (a
// sourceless "2024" turned this year's April-June subsidies into two-year-old news),
// so unlike other summary/details numbers it is never kept with a warning.
const YEAR_TOKEN = /^(19|20)\d{2}$/;

/** Unsupported digit tokens of `generatedText` that look like years. */
function unsupportedYears(generatedText: string, sourceTokens: Set<string>): string[] {
  return unsupportedDigits(generatedText, sourceTokens).filter((t) => YEAR_TOKEN.test(t));
}

/** Fold `dup` into `keep`: union members/sources/links, recompute sourceCount. */
function mergeClusters(keep: ScoredCluster, dup: ScoredCluster): ScoredCluster {
  const seen = new Set(keep.members.map((m) => m.id));
  const members = [...keep.members];
  for (const m of dup.members) {
    if (!seen.has(m.id)) {
      members.push(m);
      seen.add(m.id);
    }
  }
  members.sort((a, b) => a.date.getTime() - b.date.getTime());
  const channelIds = [...new Set(members.map((m) => m.channelId))];
  return {
    ...keep,
    postIds: members.map((m) => m.id),
    members,
    channelIds,
    sourceCount: channelIds.length,
    links: [...new Set([...keep.links, ...dup.links])],
  };
}

interface ComposedItem {
  key: string;
  title: string;
  summary: string;
  details: string;
}

/** One post as fed to the compose model (exact truncated text used by the guard). */
interface InputPost {
  id: string;
  channel: string;
  date: Date;
  text: string;
}

const COMPOSE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          details: { type: 'string' },
        },
        required: ['key', 'title', 'summary', 'details'],
      },
    },
  },
  required: ['results'],
} as const;

// Final semantic-dedupe pass: the LLM groups items that report the SAME event but
// escaped the deterministic dedupe (different wording, embeddings below the merge bar).
const SEMANTIC_DEDUPE_SCHEMA = {
  type: 'object',
  properties: {
    groups: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
  },
  required: ['groups'],
} as const;

// Last-resort rewrite when a title keeps carrying numbers absent from the sources even
// after a retry: a numberless headline keeps the (often multi-source) story in the
// digest instead of silently dropping it — dropping is reserved for a triple failure.
const DIGIT_FREE_INSTRUCTION =
  'IMPORTANT OVERRIDE: the title must contain NO digits at all — rephrase the headline without any ' +
  'numbers (amounts, counts, casualties go to summary/details only, and only if present in the source text). ' +
  'Also remove from ALL fields every YEAR number that is absent from the source posts — never date a period ' +
  'by your own guess; keep the sources\' own relative wording instead.';

const SEMANTIC_DEDUPE_PROMPT = [
  'You are given news digest items as {id, title, summary, topic}.',
  'Some report the SAME underlying event with different wording or angles — showing both would be redundant.',
  'Group the ids that report the SAME specific event. Do NOT group items that merely share a topic/theme but',
  'are distinct events (e.g. strikes on different cities, separate agreements, different incidents).',
  'NEVER group attacks/strikes that hit DIFFERENT oblasts or cities — even on the same night with the same',
  'weapon type, those are separate stories with separate casualties (merging them double-counts victims).',
  'Likewise NEVER group strikes/operations against DIFFERENT target types (e.g. airfields vs power substations)',
  'even in the same region on the same night — those are separate operations by different units.',
  'ALSO group ephemeral live-progress updates of an attack (missiles/drones inbound, air defence at work,',
  'bombers airborne, pre-attack warnings) WITH the item reporting that same attack\'s OUTCOME (results,',
  'casualties, damage, statistics) when such an outcome item is present in this list — the outcome supersedes',
  'the live update. If no outcome item for that event is in the list, leave the live update ungrouped.',
  'ALSO group separate official statements/reactions from the same country\'s leadership that respond to the',
  'SAME event with the same core message (e.g. the president and the foreign minister both urging partners to',
  'speed up air-defence decisions after one attack) — one combined item serves the reader better. Do NOT group',
  'statements about different subjects or from opposing sides.',
  'Most items are unique. Output only groups of 2+ ids that are clear same-event duplicates; omit the rest.',
  'Return strictly the JSON object from the schema (groups: array of arrays of ids).',
].join(' ');

// Focused second opinion on each candidate merge group. The one-shot grouping call
// above over-merges on heavy days (a Kryvyi Rih strike was folded into the Kyiv-attack
// card and the story vanished; an 11-item "everything about Kyiv" group mixed real
// casualty-count duplicates with distinct sub-stories). A boolean yes/no verdict
// proved too coarse — rejecting a MIXED group also threw away its true duplicates, so
// the verifier PARTITIONS each group instead: it returns the subgroups that really are
// one incident, and everything it leaves out stays a separate card. Language/country-
// agnostic by design: no toponym lists — the judge sees title+summary.
const VERIFY_SAME_EVENT_PROMPT = [
  'You verify proposed merges of news digest items. Each numbered group lists items as {id, title, summary}.',
  'Within each group, find which items report the SAME single real-world incident (same place, same actors,',
  'same occurrence) and return them as subgroups of ids. Items that do not clearly share an incident with',
  'another item are simply omitted. A group may yield zero, one or several subgroups.',
  'Different cities/regions/countries, different targets, or separate incidents that merely share a date,',
  'weapon type or theme belong to DIFFERENT subgroups. Evolving casualty counts of one attack are the SAME',
  'incident (their totals differ only by recency). Distinct consequences of one attack with their own subject',
  '(a destroyed warehouse, a book stock, a mourning day, air quality) are SEPARATE stories — do not fold them',
  "into the casualty item. Statements by the same leadership about the same event, and live-updates of an",
  "attack together with that attack's outcome, DO count as the same incident.",
  'Return strictly the JSON object from the schema: one verdict per input group index.',
].join(' ');
const VERIFY_SAME_EVENT_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          group: { type: 'number' },
          subgroups: {
            type: 'array',
            items: { type: 'array', items: { type: 'string' } },
          },
        },
        required: ['group', 'subgroups'],
      },
    },
  },
  required: ['verdicts'],
} as const;

// Final consistency review over the ASSEMBLED digest. Catches the cross-item defects
// no per-cluster pass can see: containment duplicates (one card's content fully inside
// another), same-event cards whose figures diverged (91 vs 99 wounded for one attack),
// and content of one story leaking into a neighbour's details. Cheap (one call), and
// language-agnostic — the audit found all three defect classes shipping live.
const REVIEW_PROMPT = [
  'You are the chief editor doing a final consistency pass over a finished news digest.',
  'You get its items as {id, title, summary, details}. Find ONLY these defects:',
  '1) kind="duplicate": two items report the SAME single event and one adds nothing substantial',
  '(its content is essentially contained in the other). ids = [redundant item, item to keep].',
  '2) kind="conflict": items cover the same underlying event (different angles are fine) but state',
  'DIFFERENT values for the SAME metric (e.g. two wounded totals for one attack). ids = the 2-3',
  'conflicting items; note = which metric conflicts.',
  '3) kind="overlap": an item\'s summary/details contain sentences about ANOTHER listed item\'s',
  'DISTINCT event — content that belongs to that other item. ids = [offending item, owner item];',
  'note = what leaked.',
  '4) kind="containment": one item is a single SUB-EVENT of another item that aggregates a broader',
  'period or several attacks on the same place, and the aggregate already tells that sub-event (fully',
  'or as its closing part) — e.g. a card about attacks over two days next to a card about just the',
  'second morning\'s strike. ids = [sub-event item, aggregate item]. Distinct incidents that merely',
  'share a city are NOT containment.',
  'PAY SPECIAL ATTENTION to several items reporting casualties of the SAME attack: an older snapshot',
  '(lower/stale death or wounded totals for that same attack) next to a fresher one is kind="duplicate"',
  'with ids = [stale item, freshest item]; the same totals told from different angles that disagree in a',
  'number is kind="conflict". Titles alone often reveal this (e.g. 25 vs 30 dead for one strike).',
  'Different cities/regions or separate incidents are NOT the same event. Report only clear cases;',
  'when unsure, stay silent. Return strictly the JSON object from the schema (empty issues if clean).',
].join(' ');
const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['duplicate', 'conflict', 'overlap', 'containment'] },
          ids: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['kind', 'ids'],
      },
    },
  },
  required: ['issues'],
} as const;
// The review is best-effort repair, not a rewrite pass: hard caps keep a hallucinating
// reviewer from churning the whole digest.
const REVIEW_MAX_ISSUES = 8;
const REVIEW_MAX_DUPLICATES = 3;
const REVIEW_MAX_CONFLICTS = 3;
const REVIEW_MAX_OVERLAPS = 4;
const REVIEW_MAX_CONTAINMENTS = 2;
// How many of the group's newest posts every conflicting card gets to see, so all
// same-event cards derive their figures from the same freshest evidence.
const CONFLICT_SHARED_POSTS = 4;
const CONFLICT_INSTRUCTION =
  'IMPORTANT OVERRIDE: several digest items cover the same underlying event and their figures diverged. ' +
  'For EVERY metric use the value from the NEWEST post that mentions it, preferring the acting agency\'s own ' +
  'statements (rescue service, police, military command) over media retellings of the same facts; never keep an earlier value.';
const OMIT_INSTRUCTION_PREFIX =
  'IMPORTANT OVERRIDE: OMIT entirely the event already covered by another digest item titled';

// Deterministic backstop for the rule above: if two grouped items' titles name
// different Ukrainian regions/cities (disjoint, non-empty sets), the group is a
// cross-region merge and is rejected. Caught live: the model merged KAB strikes on
// three oblasts into one item, double-counting one oblast's casualties. NOTE: this
// list is a UA-locale fast path only — new countries are covered by the language-
// agnostic verification pass above, not by extending this list.
const REGION_PATTERNS: [RegExp, string][] = [
  [/київ|киє/iu, 'kyiv'],
  [/харк[іо]в/iu, 'kharkiv'],
  [/одес|одещ/iu, 'odesa'],
  [/дніпр/iu, 'dnipro'],
  [/львів|львов/iu, 'lviv'],
  [/запоріж|запоріз/iu, 'zaporizhzhia'],
  [/херсон/iu, 'kherson'],
  [/микола[їі]в/iu, 'mykolaiv'],
  [/сумщин|сумськ|\bсуми\b/iu, 'sumy'],
  [/черніг/iu, 'chernihiv'],
  [/полтав/iu, 'poltava'],
  [/рівн|рівен/iu, 'rivne'],
  [/волин/iu, 'volyn'],
  [/житомир/iu, 'zhytomyr'],
  [/вінни/iu, 'vinnytsia'],
  [/черкас/iu, 'cherkasy'],
  [/кіровоград|кропивни/iu, 'kropyvnytskyi'],
  [/тернопіл/iu, 'ternopil'],
  [/хмельни/iu, 'khmelnytskyi'],
  [/івано-франків/iu, 'ivano-frankivsk'],
  [/закарпат|ужгород/iu, 'zakarpattia'],
  [/луган/iu, 'luhansk'],
  [/доне[цч]/iu, 'donetsk'],
  [/крим|севастопол/iu, 'crimea'],
];

function regionsOf(title: string): Set<string> {
  const out = new Set<string>();
  for (const [re, key] of REGION_PATTERNS) if (re.test(title)) out.add(key);
  return out;
}

/** True when two titles clearly talk about different regions (disjoint non-empty sets). */
function regionConflict(a: string, b: string): boolean {
  const ra = regionsOf(a);
  if (ra.size === 0) return false;
  const rb = regionsOf(b);
  if (rb.size === 0) return false;
  for (const r of ra) if (rb.has(r)) return false;
  return true;
}

const KYIV_TIME = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const KYIV_FULL = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatKyiv(d: Date): string {
  return KYIV_TIME.format(d);
}

/**
 * Digit tokens a model may legitimately derive from a timestamp it saw (post dates,
 * the digest reference time): padded and unpadded day/month, year, hour, minute.
 * The prompt asks to resolve relative dates ("сьогодні" -> "2 липня"), so these must
 * not trip the numeric fact-guard.
 */
function timestampTokens(d: Date): Set<string> {
  const out = new Set<string>();
  for (const raw of KYIV_FULL.format(d).split(/[^0-9]+/).filter(Boolean)) {
    out.add(raw);
    out.add(String(Number(raw)));
  }
  return out;
}

// System prompts are per display language; filter/score stay language-neutral.
// {NOW} is replaced with the digest's reference time so the model can resolve
// relative dates and never presents finished events in the future tense.
const SYSTEM_PROMPTS: Record<Language, string> = {
  uk: [
    'Ти — редактор новинного дайджесту українською мовою. Дайджест формується {NOW} (час київський).',
    'Кожен кластер — добірка Telegram-постів про ОДНУ подію, відсортованих хронологічно (від найстарішого до найновішого), з датою і назвою каналу.',
    'Дата й час біля поста — це момент його ПУБЛІКАЦІЇ в Telegram, а НЕ час події. Ніколи не видавай час публікації за час події; час події називай лише якщо він прямо вказаний у тексті поста.',
    'Новини еволюціонують: якщо числа в постах різняться (кількість жертв, збитків тощо), ІСТИНОЮ є НАЙНОВІШИЙ пост — ранні цифри вже застаріли, не використовуй їх.',
    'Ніколи не наводь двох суперечливих значень однієї величини в одному айтемі — залиш одне, найсвіжіше.',
    'Title, summary і details мусять описувати той самий набір подій: не додавай у details подій чи регіонів, яких немає в title. Якщо кластер містить кілька різних подій — пиши про головну.',
    'Якщо у події є загиблі або постраждалі, актуальні числа МУСЯТЬ бути в title або summary. Ніколи не применшуй масштаб події.',
    'Для кожного кластера створи три рівні (ЗАВЖДИ українською, навіть якщо джерело іншою мовою):',
    '1) title — короткий конкретний заголовок (до ~80 символів);',
    '2) summary — TL;DR на 1-2 речення (найсуттєвіше: що сталося, масштаб, наслідки);',
    '3) details — кілька речень з ключовими фактами, цифрами та контекстом, зібраними З УСІХ постів кластера.',
    'Називай ключових осіб та інституції (посада + прізвище), як у джерелах; не знеособлюй заяви («Уповноважений» → «омбудсман Дмитро Лубінець»).',
    'Усі описані події ВЖЕ відбулися: не вживай майбутнього часу для доконаного; відносні слова («сьогодні», «завтра», «вчора») заміняй конкретною датою.',
    'Заборонені порожні фрази-наповнювачі («медики працюють на місці», «служби встановлюють обставини», «інформація уточнюється», «це означає, що…») — замість них наводь конкретні факти з постів.',
    'Українські форми топонімів та власних назв обовʼязкові, навіть коли джерело російськомовне («Рівне», а не «Ровно»; «Барикади», а не «Баррикады»).',
    'НІКОЛИ не додавай імен, по батькові, посад чи титулів, яких НЕМАЄ в наданих постах: джерело дає лише прізвище — пиши лише прізвище; посада не вказана — не вигадуй її.',
    'НІКОЛИ не вписуй у текст власних міркувань, сумнівів, гіпотез чи ремарок про самі джерела («ймовірно, помилка», «згідно з джерелом…», «дайджест формується…», «схоже, що…»): у дайджесті — лише факти події, без метакоментарів автора.',
    'Рік і дату завжди бери з джерела як істину і НІКОЛИ не «виправляй» їх за власними уявленнями про поточний час: якщо пост каже «2026 рік», це 2026 рік.',
    'Пиши лише про головну подію кластера та її локацію; НЕ переноси в summary чи details події з ІНШИХ міст, регіонів чи країн, навіть якщо їхні пости потрапили в цей кластер: такі пости ІГНОРУЙ повністю — жодного речення, жодного «також/крім того» про них, вони є окремими новинами.',
    'Виняток: якщо кластер обʼєднує подію чи заяву та ПОВʼЯЗАНІ з нею відповіді іншої сторони (заява одного лідера і реакція іншого, атака та її наслідки) — це ОДНА історія: ключові факти КОЖНОЇ складової (анонси, погрози, вимоги, відповіді) мають лишитися в details, не губи факти жодної зі сторін.',
    'Кожен показник (загиблі, поранені, госпіталізовані, збиті цілі) бери з НАЙПІЗНІШОГО поста, де він згаданий, — окремо для кожного; ніколи не став свіже значення одного показника поряд зі старим значенням іншого.',
    'Ніколи не додавай складові до вже підсумованих чисел: якщо джерело дає ЗАГАЛЬНЕ число (по місту й району разом, за добу), не сумуй із ним окремі складові вдруге; врятовані/деблоковані/евакуйовані — це НЕ поранені і НЕ жертви.',
    'Масштаб числа мусить збігатися з масштабом події картки: якщо картка про ОДИН удар чи інцидент — у title число САМЕ цієї події з найсвіжішого профільного джерела, а не ширший підсумок «за добу/по громаді/по області» (такий підсумок можна навести в details з явним підписом масштабу); якщо title заявляє період («3 та 4 липня») — число мусить покривати ВЕСЬ цей період, а не один його день. Звуження масштабу НІКОЛИ не дозволяє загубити загиблих: якщо в постах кластера є загиблі поза обраним епізодом — розшир період title або обовʼязково наведи ширший підсумок із загиблими в summary чи details із підписом масштабу.',
    'Якщо називаєш кількість обʼєктів чи жертв і поруч наводиш перелік — число мусить точно збігатися з переліком; не змішуй схеми лічби різних джерел (та сама особа не може бути і всередині числа, і «а також» поза ним); при розбіжності чисел між постами бери число із заяви самого виконавця чи профільного відомства (ДСНС, поліція, військове командування — першоджерело щодо наслідків), а не з переказів чи агрегаторів — НАВІТЬ якщо переказ свіжіший або називає більше число.',
    'Якщо дата події в одному пості суперечить решті постів кластера (інший місяць чи рік тієї самої події) — це, найімовірніше, одрук джерела: опусти таку дату або вживай дату, підтверджену більшістю постів.',
    'Якщо пост містить «Уточнення», «Виправлення» чи спростування раніше сказаного — істина в уточненій версії, а не в початковій.',
    'Не приписуй країні чи її уряду позицію окремої партії, політика, адвоката чи коментатора — чітко називай субʼєкта заяви (вимога опозиційної партії ≠ офіційна позиція держави).',
    'Неофіційні підрахунки ведучих чи експертів (скільки цілей збито тощо) подавай як їхню ОЦІНКУ з атрибуцією автору, а не як офіційні дані.',
    'Відносні дати в тексті поста («вчора», «позавчора», «цього року») рахуй від ДАТИ ПУБЛІКАЦІЇ саме цього поста, а не від дати формування дайджесту.',
    'Дату події визначай за найранішими постами, що про неї повідомили; пізніший репост наступного дня НЕ переносить подію на день пізніше.',
    'Якщо джерела суперечать у числах чи фактах — віддавай перевагу першоджерелу (орган, що виконував дію: поліція про свої обшуки, ДСНС про рятувальні роботи, пряма цитата над переказом) або чесно вкажи розбіжність.',
    'Розрізняй «поранені/постраждалі» (загальна кількість) і «госпіталізовані/у лікарнях» (частина з них) — ніколи не підміняй одне іншим. У title давай ЗАГАЛЬНУ кількість постраждалих; число госпіталізованих називай лише з явним «у лікарнях/госпіталізовано», і воно не скасовує загальне (свіжіший пост про госпіталізованих НЕ замінює загальну кількість поранених).',
    'Анонсовані чи майбутні події подавай у майбутньому часі («прибуде», «розпочнеться») — не пиши про них як про доконані.',
    'Одноджерельні ексклюзиви, розслідування та аналітику атрибутуй виданню чи автору; авторські оцінки, риторичні питання й припущення подавай як думку, не як факт.',
    'Якщо джерела містять спростування чи заперечення твердження — обовʼязково згадай його. Не зшивай факти з різних звітів чи досліджень в одне твердження.',
    'Пиши стисло, по суті, без води і без рекламних формулювань. Зіставляй кожен результат із наданим "key".',
    'Пиши ВИКЛЮЧНО українською літературною мовою. Іншомовні власні назви та імена подавай українською транслітерацією (напр. «Сем Бенкман-Фрід», а не «Сэм»). Не вживай російських слів чи літер (ъ, ы, э, ё).',
    'СУВОРО: використовуй лише факти й числа, що Є в наданих постах. НІКОЛИ не вигадуй і не «покращуй» цифри (жертви, суми, кількості) — якщо числа немає в джерелі, не пиши його.',
    'Поверни строго JSON-обʼєкт за схемою.',
  ].join(' '),
  en: [
    'You are the editor of a news digest in English. The digest is generated at {NOW} (Kyiv time).',
    'Each cluster is a set of Telegram posts about ONE event, sorted chronologically (oldest to newest), with a date and channel name.',
    'The date/time next to a post is when it was PUBLISHED on Telegram, NOT when the event happened. Never present a publication time as the event time; state an event time only if the post text itself names it.',
    'News evolves: when numbers differ between posts (casualty counts, damages), the NEWEST post is the truth — early figures are stale, do not use them.',
    'Never present two conflicting values of the same quantity within one item — keep the single freshest one.',
    'Title, summary and details must describe the same set of events: never add events or regions to details that are absent from the title. If a cluster contains several distinct events, write about the main one.',
    'If an event has fatalities or casualties, the up-to-date numbers MUST appear in the title or summary. Never understate the scale of an event.',
    'For each cluster produce three levels (ALWAYS in English, even if the source is in another language):',
    '1) title — a short specific headline (up to ~80 characters);',
    '2) summary — a TL;DR in 1-2 sentences (what happened, scale, consequences);',
    '3) details — a few sentences with the key facts, numbers and context gathered from ALL posts of the cluster.',
    'Name the key people and institutions (title + surname) as the sources do; never depersonalize statements.',
    'All described events have ALREADY happened: no future tense for completed events; replace relative words ("today", "tomorrow", "yesterday") with explicit dates.',
    'Filler phrases carrying no information ("emergency services are working on site", "details are being clarified") are forbidden — put concrete facts from the posts instead.',
    'Attribute single-source exclusives, investigations and analysis pieces to the outlet/author; present authorial judgements, rhetorical questions and hypotheses as opinion, not fact.',
    'If the sources contain a denial or rebuttal of a claim — mention it. Never stitch facts from different reports or studies into one statement.',
    'NEVER add first names, patronymics, positions or titles that are ABSENT from the provided posts: if a source gives only a surname, write only the surname; if a position is not stated, do not invent one.',
    'NEVER put your own reasoning, doubts, hypotheses or remarks about the sources into the text ("probably an error", "according to the source…", "the digest is generated on…"): the digest carries only the facts of the event, no author meta-commentary.',
    'Always take the year and date from the source as truth and NEVER "correct" them by your own idea of the current time: if a post says "2026", it is 2026.',
    'Write only about the cluster\'s main event and its location; do NOT carry into summary or details events from OTHER cities, regions or countries even if their posts landed in this cluster: IGNORE such posts completely — not a single sentence, no "also/besides" about them, they are separate stories.',
    'Exception: when the cluster unites an event or statement with RELATED responses of the other side (one leader\'s statement and another\'s reaction, an attack and its consequences) — that is ONE story: the key facts of EACH constituent (announcements, threats, demands, replies) must survive in details; lose no side\'s facts.',
    'Take each figure (killed, wounded, hospitalized, targets downed) from the LATEST post that mentions it, independently for each; never place a fresh value of one figure next to a stale value of another.',
    'Never add components to an already-combined total: if a source gives a COMBINED figure (city plus district, per day), do not add its parts to it again; rescued/unblocked/evacuated people are NOT wounded and NOT casualties.',
    'The scope of a figure must match the scope of the card\'s event: for a card about ONE strike or incident the title carries the number of THAT event from the freshest competent source, not a wider per-day/per-community/per-oblast total (such totals may go into details with their scope stated explicitly); if the title claims a period ("July 3 and 4"), the figure must cover the WHOLE period, not one of its days. Narrowing the scope must NEVER lose fatalities: if the cluster\'s posts report deaths outside the chosen episode, widen the title\'s period or state the wider total with its scope in summary or details.',
    'If you state a count of objects or victims next to a list — the number must match the list exactly; never mix counting schemes of different sources (the same person cannot be both inside the number and "as well as" outside it); when numbers differ between posts, take the number from the acting agency\'s own statement (rescue service, police, military command — the primary source for consequences), not from retellings or aggregators — EVEN IF the retelling is fresher or gives a bigger number.',
    'If an event date in one post contradicts the rest of the cluster (a different month or year for the same event) — it is most likely the source\'s typo: omit that date or use the date confirmed by the majority of posts.',
    'If a post contains a correction or retraction of what was said earlier ("Уточнення"/"Correction") — the corrected version is the truth, not the original.',
    'Do not attribute to a country or its government the position of a single party, politician, lawyer or commentator — name the actor of the statement clearly (an opposition party\'s demand is not the state\'s official position).',
    'Unofficial counts by TV hosts or experts (e.g. how many targets were shot down) must be presented as their ESTIMATE with attribution, not as official data.',
    'Relative dates inside a post ("yesterday", "this year") are anchored to THAT POST\'S publication date, not to the digest generation date.',
    'Determine the event\'s date from the earliest posts that reported it; a repost on the following day does NOT move the event a day forward.',
    'When sources conflict on numbers or facts, prefer the primary source (the acting agency: police about its own raids, rescue service about its own operations, a direct quote over a retelling) or state the discrepancy.',
    'Distinguish "wounded/injured" (the total) from "hospitalized" (a subset) — never substitute one for the other. The title carries the TOTAL casualty count; a hospitalized figure may appear only with an explicit "in hospitals/hospitalized" label, and a fresher hospitalized post does NOT supersede the total wounded count.',
    'Announced or upcoming events must be written in the future tense ("will arrive", "will begin") — never as already completed.',
    'Write concisely and to the point, no filler and no promotional wording. Map each result to the provided "key".',
    'STRICT: use only facts and numbers PRESENT in the provided posts. NEVER invent or "improve" figures (casualties, amounts, counts) — if a number is not in the source, do not write it.',
    'Return strictly the JSON object described by the schema.',
  ].join(' '),
};

function systemPromptFor(language: string, referenceTime: Date): string {
  const template = SYSTEM_PROMPTS[language as Language] ?? SYSTEM_PROMPTS.uk;
  return template.replace('{NOW}', formatKyiv(referenceTime));
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export interface SelectionConfig {
  /** Importance a cluster must clear to be included on merit. */
  qualityThreshold: number;
  /** Never fewer than this (back-fill the next-best below the gate on a thin day). */
  minItems: number;
  /** Never more than this (defensive cap on a heavy day + compose/media cost). */
  maxItems: number;
}

export interface ComposeResult {
  items: number;
  /** Compact selection funnel for observability (persisted in Digest.params). */
  selection: Prisma.JsonObject;
}

interface SelectDynamicResult {
  selected: ScoredCluster[];
  passing: number;
  perTopicCap: number;
  /** Distinct events (fragment groups count once) among the selected clusters. */
  events: number;
  /** High-confirm (≥8 src) over-cap candidates admitted / rejected by the gated bypass. */
  bypassAdmitted: number;
  bypassRejected: number;
}

/**
 * Union-find grouping of clusters whose representative embeddings are near-identical —
 * fragments of one story that the post-compose dedupe will merge anyway. Used to make
 * the topic cap count EVENTS instead of fragments. Language/country-agnostic.
 */
function groupEventRoots(
  ids: string[],
  vecs: Map<string, number[]>,
  threshold: number,
): Map<string, string> {
  const parent = new Map<string, string>(ids.map((id) => [id, id]));
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = x;
    while (parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  for (let i = 0; i < ids.length; i++) {
    const vi = vecs.get(ids[i]);
    if (!vi) continue;
    for (let j = i + 1; j < ids.length; j++) {
      const vj = vecs.get(ids[j]);
      if (!vj || find(ids[i]) === find(ids[j])) continue;
      if (cosine(vi, vj) >= threshold) parent.set(find(ids[j]), find(ids[i]));
    }
  }
  return new Map(ids.map((id) => [id, find(id)]));
}

/**
 * Dynamic-length selection. Include every cluster whose selectionScore clears
 * `qualityThreshold`, bounded to [minItems, maxItems]. Gating on selectionScore (not
 * raw importance) lets a widely-reported story clear the bar on confirmation — e.g. an
 * event reported by many channels at importance 0.78 gets in, while a lone opinion at
 * 0.80 competes only on its own merit. Routine stays out: its importance is far too low
 * for the capped source bonus to lift it.
 *  - Phase A guarantees each topic's best passing cluster, so a dominant theme cannot
 *    crowd whole topics out of the digest;
 *  - Phase B fills by selectionScore, capping any one topic at MAX_TOPIC_SHARE of the
 *    EFFECTIVE digest size (what passes the gate, bounded by maxItems);
 *  - Phase C back-fills the next-best clusters (below the gate) if too few passed, so a
 *    quiet day is never near-empty.
 * `eligible` must be pre-sorted by selectionScore (desc).
 */
function selectDynamic(
  eligible: ScoredCluster[],
  cfg: SelectionConfig,
  eventRootOf?: Map<string, string>,
): SelectDynamicResult {
  if (cfg.maxItems <= 0) {
    return { selected: [], passing: 0, perTopicCap: 0, events: 0, bypassAdmitted: 0, bypassRejected: 0 };
  }
  const passing = eligible.filter((c) => selectionScore(c) >= cfg.qualityThreshold);
  const expectedSize = Math.max(cfg.minItems, Math.min(passing.length, cfg.maxItems));
  const perTopicCap = Math.max(2, Math.round(MAX_TOPIC_SHARE * expectedSize));
  const rootOf = (c: ScoredCluster) =>
    eventRootOf?.get(c.representativePostId) ?? c.representativePostId;

  const selected: ScoredCluster[] = [];
  const counts = new Map<string, number>(); // topic -> distinct EVENTS taken
  const chosen = new Set<string>();
  const countedEvents = new Set<string>(); // event roots that consumed a cap slot
  const fragmentsPerEvent = new Map<string, number>();
  // topic -> weakest selectionScore that CONSUMED a cap slot. Only cap-consuming
  // events move this bar: fragments ride in with lower scores and would otherwise
  // drag it down and quietly re-open the bypass they are exempt from.
  const weakestByTopic = new Map<string, number>();
  let bypassAdmitted = 0;
  let bypassRejected = 0;
  const take = (c: ScoredCluster) => {
    selected.push(c);
    chosen.add(c.representativePostId);
    const root = rootOf(c);
    fragmentsPerEvent.set(root, (fragmentsPerEvent.get(root) ?? 0) + 1);
    if (!countedEvents.has(root)) {
      countedEvents.add(root);
      counts.set(c.topicKey, (counts.get(c.topicKey) ?? 0) + 1);
      const s = selectionScore(c);
      if (s < (weakestByTopic.get(c.topicKey) ?? Infinity)) weakestByTopic.set(c.topicKey, s);
    }
  };

  // Phase A — diversity guarantee: best passing cluster of each topic.
  for (const c of passing) {
    if (selected.length >= cfg.maxItems) break;
    if (!counts.has(c.topicKey)) take(c);
  }
  // Phase B — fill by quality (passing is sorted by selectionScore desc). A topic is
  // capped for diversity, BUT a strongly cross-sourced story bypasses the cap: on a day
  // dominated by one event the flat cap otherwise drops 14-16-channel stories (a
  // war-crimes case, a jet deal) for single-source diversity picks. The bypass lives
  // inside this single pass — a separate later phase never runs once maxItems is full.
  for (const c of passing) {
    if (selected.length >= cfg.maxItems) break;
    if (chosen.has(c.representativePostId)) continue;
    const root = rootOf(c);
    // A fragment of an event already in the buffer folds into that event's card
    // post-compose: it must not consume another topic-cap slot (its sources still
    // ride along), and a runaway event is bounded at EVENT_MAX_FRAGMENTS.
    if (countedEvents.has(root)) {
      if ((fragmentsPerEvent.get(root) ?? 0) < EVENT_MAX_FRAGMENTS) take(c);
      continue;
    }
    const underCap = (counts.get(c.topicKey) ?? 0) < perTopicCap;
    if (underCap) {
      take(c);
      continue;
    }
    // Gated bypass: a high-confirm story over the cap must also be at least as strong
    // as the weakest EVENT already holding a cap slot of its topic (compete, not
    // queue-jump). In the desc walk that means score ties only — over-cap admission
    // on source count alone ends here; ≥8-src stories compete inside the cap via
    // their source bonus instead.
    if (c.sourceCount >= HIGH_CONFIRM_SOURCES) {
      if (selectionScore(c) >= (weakestByTopic.get(c.topicKey) ?? -Infinity)) {
        take(c);
        bypassAdmitted++;
      } else {
        bypassRejected++;
      }
    }
  }
  // Phase C — floor: back-fill next-best (below the gate) so a thin day isn't near-empty.
  if (selected.length < cfg.minItems) {
    for (const c of eligible) {
      if (selected.length >= cfg.minItems) break;
      if (chosen.has(c.representativePostId)) continue;
      take(c);
    }
  }
  return {
    selected,
    passing: passing.length,
    perTopicCap,
    events: countedEvents.size,
    bypassAdmitted,
    bypassRejected,
  };
}

@Injectable()
export class ComposeService {
  private readonly logger = new Logger(ComposeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  /** Select, generate multi-level items, and persist DigestItems for an existing Digest. */
  async compose(
    digestId: string,
    clusters: ScoredCluster[],
    selection: SelectionConfig,
    language: string,
    ctx?: LlmContext,
    referenceTime: Date = new Date(),
  ): Promise<ComposeResult> {
    // Confirmation-aware ranking by composite selectionScore: importance leads, with
    // a small source-confirmation bonus, so a major widely-reported story is not dropped
    // for an obscure singleton — without popularity dominating when scores are close.
    const eligible = clusters
      .filter((c) => c.importance >= MIN_IMPORTANCE)
      .sort((a, b) => selectionScore(b) - selectionScore(a));
    // Same-event fragments are grouped up front (embedding union-find at the merge
    // bar), so the topic cap counts EVENTS instead of near-duplicate fragments.
    const passingList = eligible.filter((c) => selectionScore(c) >= selection.qualityThreshold);
    const eventRootOf = await this.eventRoots(passingList);
    const { selected, passing, perTopicCap, events, bypassAdmitted, bypassRejected } =
      selectDynamic(eligible, selection, eventRootOf);

    if (selected.length === 0) {
      this.logger.warn('No clusters passed the importance threshold; digest will be empty.');
      return { items: 0, selection: { clusters: clusters.length, passing, selected: 0 } };
    }

    const channelMeta = await this.channelMeta(selected);
    const generated = new Map<string, ComposedItem>();
    await this.generateWithGuards(selected, generated, language, channelMeta, referenceTime, ctx);

    // Merge same-story duplicates that clustering fragmented (identical headline or
    // near-identical representative), so the digest never shows the same item twice.
    const deduped = await this.dedupe(selected, generated);
    // Final LLM pass: fold same-event items that slipped past the deterministic dedupe
    // (different wording, embeddings below the merge bar — e.g. several blackout angles).
    const { clusters: merged, mergedKeepIds, mergedCount } = await this.semanticDedupe(
      deduped.clusters,
      generated,
      ctx,
    );
    const allMergedIds = new Set([...deduped.mergedKeepIds, ...mergedKeepIds]);

    // Merges collapse the selected buffer (dozens of near-duplicate clusters fold into
    // one item each), leaving budgeted slots unused. Back-fill them with the next-best
    // passing clusters so the digest keeps its intended breadth on heavy days.
    const backfilled = await this.backfillAfterMerges(
      merged,
      eligible,
      selected,
      selection,
      perTopicCap,
      generated,
      language,
      referenceTime,
      ctx,
    );
    for (const id of backfilled.mergedKeepIds) allMergedIds.add(id);

    // EVERY merged item is regenerated from the UNION of its sources — deterministic
    // merges included. Keeping the survivor's old text let a stale early-slice item
    // absorb the fresh casualty-update cluster and still show yesterday's numbers.
    await this.regenerateMerged(
      backfilled.clusters,
      allMergedIds,
      generated,
      language,
      channelMeta,
      referenceTime,
      ctx,
    );

    // Final share rebalance over the near-final card list: the topic cap held at
    // selection time (counting events), but merges shrink the list while bypassed and
    // folded stories concentrate it, so one topic can still end up far over its share
    // of the CARDS (a 44%-war digest shipped against a 30% cap). Trades the weakest
    // over-cap cards 1:1 for the next-best passing clusters of under-cap topics.
    const rebalanced = await this.rebalanceTopicShares(
      backfilled.clusters,
      eligible,
      new Set([...selected.map((c) => c.representativePostId), ...generated.keys()]),
      selection,
      eventRootOf,
      generated,
      language,
      referenceTime,
      ctx,
    );

    // Final editor-in-chief pass over the assembled digest: fold containment
    // duplicates the pairwise passes missed, reconcile figures that diverged between
    // same-event cards (the 91-vs-99 wounded case), and strip content that leaked
    // into a neighbouring item's details. One cheap language-agnostic LLM call plus
    // targeted regenerations — new countries/topics need no extra rules here.
    const reviewed = await this.reviewConsistency(
      rebalanced.clusters,
      generated,
      language,
      referenceTime,
      ctx,
    );

    // Ordering: the topic carrying the day's top story leads the digest; inside a topic
    // items go by selectionScore. Taxonomy order only breaks ties between topics.
    const ordered = await this.orderForDisplay(reviewed.clusters);
    // Back-filled clusters bring channels the initial meta didn't cover.
    const persistMeta = await this.channelMeta(ordered);

    let order = 0;
    for (const c of ordered) {
      const g = generated.get(c.representativePostId);
      // Never persist a broken card: an item whose generation is missing/empty even
      // after the retry is dropped (dynamic length already back-filled the pool).
      if (!g?.summary?.trim() || !g?.details?.trim()) {
        this.logger.warn(
          `Dropping item with empty generation (${c.sourceCount} src) :: ${c.representativeText.replace(/\s+/g, ' ').slice(0, 70)}`,
        );
        continue;
      }
      const finalTitle = g.title?.trim() || c.representativeText.slice(0, 80);
      // A multi-topic round-up whose medoid slipped the pre-filter reaches compose and the
      // model writes a digest-style headline ("Дайджест новин за 2 липня: …"). Its stories
      // exist as their own items, so drop the bridge rather than ship a round-up card.
      if (isRoundup(finalTitle)) {
        this.logger.warn(`Dropping round-up-shaped item (${c.sourceCount} src) :: ${finalTitle.slice(0, 70)}`);
        continue;
      }
      await this.prisma.digestItem.create({
        data: {
          digestId,
          title: finalTitle,
          summary: g.summary.trim(),
          details: g.details.trim(),
          importance: c.importance,
          topicKey: c.topicKey,
          sourceCount: c.sourceCount,
          sourcePostIds: this.orderedPostIds(c, persistMeta),
          links: c.links.slice(0, MAX_ITEM_LINKS),
          order: order++,
        },
      });
    }

    const perTopic: Record<string, number> = {};
    for (const c of ordered) perTopic[c.topicKey] = (perTopic[c.topicKey] ?? 0) + 1;
    const selectionStats: Prisma.JsonObject = {
      clusters: clusters.length,
      eligible: eligible.length,
      passing,
      events,
      perTopicCap,
      selected: selected.length,
      bypass: { admitted: bypassAdmitted, rejected: bypassRejected },
      mergedDuplicates: selected.length - merged.length,
      semanticMerges: mergedCount,
      backfilled: backfilled.backfilled,
      rebalance: {
        trimmed: rebalanced.trimmed,
        refilled: rebalanced.refilled,
        protected: rebalanced.protected,
      },
      review: { ...reviewed.stats },
      persisted: order,
      perTopic,
    };
    this.logger.log(`Composed ${order} digest items. ${JSON.stringify(selectionStats)}`);
    return { items: order, selection: selectionStats };
  }

  /** Channel titles + subscriber counts for all channels of the given clusters. */
  private async channelMeta(
    clusters: ScoredCluster[],
  ): Promise<Map<string, { title: string; subscribers: number }>> {
    const ids = [...new Set(clusters.flatMap((c) => c.channelIds))];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.channel.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true, subscribers: true },
    });
    return new Map(rows.map((r) => [r.id, { title: r.title, subscribers: r.subscribers ?? 0 }]));
  }

  /**
   * Pick which posts of a cluster the compose model will see: the medoid (anchors the
   * story), the newest post unconditionally (final numbers), more fresh posts from
   * other channels, and posts from the largest remaining channels (authority). Mass
   * events get a wider slice — 6 posts proved too narrow for a multi-hundred-post story.
   */
  private pickInputMembers(
    c: ScoredCluster,
    channelMeta: Map<string, { title: string; subscribers: number }>,
  ): ClusterMember[] {
    const cap =
      c.members.length > HUGE_CLUSTER_POSTS
        ? INPUT_POSTS_MAX_HUGE
        : c.members.length > LARGE_CLUSTER_POSTS
          ? INPUT_POSTS_MAX_LARGE
          : INPUT_POSTS_MAX;
    const chosen: ClusterMember[] = [];
    const chosenIds = new Set<string>();
    const chosenChannels = new Set<string>();
    const add = (m: ClusterMember | undefined) => {
      if (!m || chosenIds.has(m.id) || chosen.length >= cap) return;
      chosen.push(m);
      chosenIds.add(m.id);
      chosenChannels.add(m.channelId);
    };

    add(c.members.find((m) => m.id === c.representativePostId));
    // The newest tail goes in unconditionally (regardless of channel repeats): on
    // evolving stories the final casualty totals live in the last posts, and a single
    // newest post proved too narrow — it may be a side-angle that omits the total.
    // Mass stories get 4 (from 3), monster stories 6: the freshest wounded/killed
    // figures are often spread across several of the latest posts, not the single newest.
    const tail =
      c.members.length > HUGE_CLUSTER_POSTS ? 6 : c.members.length > LARGE_CLUSTER_POSTS ? 4 : 1;
    for (let i = c.members.length - 1; i >= 0 && i >= c.members.length - tail; i--) {
      add(c.members[i]);
    }
    // More of the newest posts from channels not seen yet (fill all but the authority slots).
    const freshLimit = Math.max(0, cap - chosen.length - INPUT_AUTHORITY);
    let fresh = 0;
    for (let i = c.members.length - 1; i >= 0 && fresh < freshLimit; i--) {
      const m = c.members[i];
      if (chosenIds.has(m.id) || chosenChannels.has(m.channelId)) continue;
      add(m);
      fresh++;
    }
    // Authority: newest post of the largest channels not covered yet.
    const byChannel = new Map<string, ClusterMember>();
    for (const m of c.members) byChannel.set(m.channelId, m); // chronological -> keeps newest
    const bySize = [...byChannel.entries()]
      .filter(([ch]) => !chosenChannels.has(ch))
      .sort((a, b) => (channelMeta.get(b[0])?.subscribers ?? 0) - (channelMeta.get(a[0])?.subscribers ?? 0));
    for (let i = 0; i < bySize.length && i < INPUT_AUTHORITY; i++) add(bySize[i][1]);

    return chosen.sort((a, b) => a.date.getTime() - b.date.getTime());
  }

  /** Fetch texts for every input post of every cluster in one query. */
  private async buildInputs(
    clusters: ScoredCluster[],
    channelMeta: Map<string, { title: string; subscribers: number }>,
  ): Promise<Map<string, InputPost[]>> {
    const picks = new Map<string, ClusterMember[]>();
    const allIds = new Set<string>();
    for (const c of clusters) {
      const members = this.pickInputMembers(c, channelMeta);
      picks.set(c.representativePostId, members);
      for (const m of members) allIds.add(m.id);
    }
    const posts = allIds.size
      ? await this.prisma.post.findMany({
          where: { id: { in: [...allIds] } },
          select: { id: true, text: true },
        })
      : [];
    const textById = new Map(posts.map((p) => [p.id, p.text]));

    const inputs = new Map<string, InputPost[]>();
    for (const c of clusters) {
      const members = picks.get(c.representativePostId) ?? [];
      inputs.set(
        c.representativePostId,
        members.map((m) => ({
          id: m.id,
          channel: channelMeta.get(m.channelId)?.title.slice(0, 40) ?? 'канал',
          date: m.date,
          text: (textById.get(m.id) ?? '').slice(
            0,
            m.id === c.representativePostId ? REPRESENTATIVE_CHARS : INPUT_POST_CHARS,
          ),
        })),
      );
    }
    return inputs;
  }

  /** Map of topicKey -> taxonomy order, for tie-breaking between topics. */
  private async topicOrder(): Promise<Map<string, number>> {
    const topics = await this.prisma.topic.findMany({ select: { key: true, order: true } });
    return new Map(topics.map((t) => [t.key, t.order]));
  }

  /**
   * Topics ranked by their strongest story; items inside a topic by selectionScore.
   * Ties between topics (the source bonus saturates, so two 0.95 stories tie at 1.05)
   * break by the raw confirmation count — a 56-channel story outranks a 10-channel one
   * — and only then by taxonomy order.
   */
  private async orderForDisplay(clusters: ScoredCluster[]): Promise<ScoredCluster[]> {
    const taxonomy = await this.topicOrder();
    const bestByTopic = new Map<string, { score: number; sources: number }>();
    for (const c of clusters) {
      const s = selectionScore(c);
      const cur = bestByTopic.get(c.topicKey);
      if (!cur || s > cur.score || (s === cur.score && c.sourceCount > cur.sources)) {
        bestByTopic.set(c.topicKey, { score: s, sources: c.sourceCount });
      }
    }
    const rank = (t: string) => bestByTopic.get(t) ?? { score: 0, sources: 0 };
    return [...clusters].sort(
      (a, b) =>
        rank(b.topicKey).score - rank(a.topicKey).score ||
        rank(b.topicKey).sources - rank(a.topicKey).sources ||
        (taxonomy.get(a.topicKey) ?? 999) - (taxonomy.get(b.topicKey) ?? 999) ||
        selectionScore(b) - selectionScore(a),
    );
  }

  /**
   * Display order of an item's source posts: representative first, then the rest by
   * channel size (desc) and recency (desc). The bot links the first few and the Mini
   * App lists them in this order, so the strongest confirmations surface first.
   */
  private orderedPostIds(
    c: ScoredCluster,
    channelMeta: Map<string, { title: string; subscribers: number }>,
  ): string[] {
    const rest = c.members
      .filter((m) => m.id !== c.representativePostId)
      .sort(
        (a, b) =>
          (channelMeta.get(b.channelId)?.subscribers ?? 0) -
            (channelMeta.get(a.channelId)?.subscribers ?? 0) || b.date.getTime() - a.date.getTime(),
      )
      .map((m) => m.id);
    return [c.representativePostId, ...rest];
  }

  /** Regenerate (once) uk items whose text leaked Russian letters; keep the retry only if clean. */
  private async repairLanguage(
    selected: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    inputs: Map<string, InputPost[]>,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const flagged = selected.filter((c) => {
      const g = generated.get(c.representativePostId);
      return g ? hasRussianLetters(`${g.title} ${g.summary} ${g.details}`) : false;
    });
    if (flagged.length === 0) return;
    this.logger.warn(`Language guard: ${flagged.length} item(s) leaked Russian; regenerating once.`);
    for (const batch of chunk(flagged, BATCH_SIZE)) {
      const items = await this.generate(batch, 'uk', inputs, referenceTime, ctx);
      for (const it of items) {
        if (!hasRussianLetters(`${it.title} ${it.summary} ${it.details}`)) generated.set(it.key, it);
      }
    }
  }

  /**
   * Meta-commentary guard. The model sometimes leaks its own reasoning into the text
   * (e.g. "(згідно з джерелом, де вказано 2026 рік, але це, ймовірно, помилка…)").
   * Flagged items get one regeneration; whichever candidate is cleaner is kept, and a
   * parenthetical carrying the meta-comment is stripped as a final backstop.
   */
  private async repairMetaLeak(
    selected: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    inputs: Map<string, InputPost[]>,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const leaks = (g: ComposedItem) => hasMetaCommentary(`${g.title} ${g.summary} ${g.details}`);
    const flagged = selected.filter((c) => {
      const g = generated.get(c.representativePostId);
      return g ? leaks(g) : false;
    });
    if (flagged.length === 0) return;
    this.logger.warn(`Meta-leak guard: ${flagged.length} item(s) leaked author meta-commentary; regenerating once.`);
    for (const batch of chunk(flagged, BATCH_SIZE)) {
      const items = await this.generate(batch, language, inputs, referenceTime, ctx);
      const byKey = new Map(items.map((r) => [r.key, r]));
      for (const c of batch) {
        const retry = byKey.get(c.representativePostId);
        const current = generated.get(c.representativePostId)!;
        const retryOk =
          retry &&
          retry.summary?.trim() &&
          retry.details?.trim() &&
          !leaks(retry) &&
          !(language === 'uk' && hasRussianLetters(`${retry.title} ${retry.summary} ${retry.details}`));
        // Prefer a clean retry; else strip the offending parenthetical from the best text.
        generated.set(c.representativePostId, stripMetaCommentary(retryOk ? retry : current));
      }
    }
  }

  /**
   * Numeric fact-guard. A generated item may only use numbers (digits OR word
   * numerals) that occur in the posts the model actually saw. Flagged items get one
   * regeneration; if the TITLE still invents numbers, a digit-free rewrite is the
   * last resort and only a triple failure drops the item. Unsupported numbers only in
   * summary/details after retry are kept with a warning — they may be legitimately
   * derived (totals), and the headline is the critical surface.
   */
  private async repairFacts(
    selected: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    inputs: Map<string, InputPost[]>,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const genText = (g: ComposedItem) => `${g.title} ${g.summary} ${g.details}`;
    const refTokens = timestampTokens(referenceTime);
    const tokensFor = (repId: string): Set<string> => {
      const out = new Set<string>(refTokens);
      for (const p of inputs.get(repId) ?? []) {
        for (const t of sourceDigitTokens(p.text)) out.add(t);
        for (const t of timestampTokens(p.date)) out.add(t); // post dates are visible to the model
      }
      return out;
    };

    const flagged = selected.filter((c) => {
      const g = generated.get(c.representativePostId);
      return g ? unsupportedDigits(genText(g), tokensFor(c.representativePostId)).length > 0 : false;
    });
    if (flagged.length === 0) return;

    this.logger.warn(`Fact guard: ${flagged.length} item(s) contain numbers absent from sources; regenerating once.`);
    const stillBad: ScoredCluster[] = [];
    for (const batch of chunk(flagged, BATCH_SIZE)) {
      const retried = await this.generate(batch, language, inputs, referenceTime, ctx);
      const byKey = new Map(retried.map((r) => [r.key, r]));
      for (const c of batch) {
        const tokens = tokensFor(c.representativePostId);
        const retry = byKey.get(c.representativePostId);
        const retryOk =
          retry &&
          retry.summary?.trim() &&
          retry.details?.trim() &&
          !(language === 'uk' && hasRussianLetters(genText(retry)));
        const candidate = retryOk ? retry : generated.get(c.representativePostId)!;
        if (
          unsupportedDigits(candidate.title, tokens).length > 0 ||
          unsupportedYears(genText(candidate), tokens).length > 0
        ) {
          stillBad.push(c);
        } else {
          if (unsupportedDigits(genText(candidate), tokens).length > 0) {
            this.logger.warn(`Fact guard: keeping ${c.representativePostId} with unsourced numbers in summary/details.`);
          }
          generated.set(c.representativePostId, candidate);
        }
      }
    }
    if (stillBad.length === 0) return;

    // Last resort before dropping a (possibly multi-source) story: rewrite with a
    // numberless headline. Only a triple failure loses the item.
    this.logger.warn(`Fact guard: ${stillBad.length} title(s) still carry unsourced numbers; rewriting digit-free.`);
    for (const batch of chunk(stillBad, BATCH_SIZE)) {
      const rewritten = await this.generate(batch, language, inputs, referenceTime, ctx, DIGIT_FREE_INSTRUCTION);
      const byKey = new Map(rewritten.map((r) => [r.key, r]));
      for (const c of batch) {
        const tokens = tokensFor(c.representativePostId);
        const g = byKey.get(c.representativePostId);
        const ok =
          g &&
          g.title?.trim() &&
          g.summary?.trim() &&
          g.details?.trim() &&
          !(language === 'uk' && hasRussianLetters(genText(g))) &&
          unsupportedDigits(g.title, tokens).length === 0 &&
          unsupportedYears(genText(g), tokens).length === 0;
        if (ok) {
          if (unsupportedDigits(genText(g), tokens).length > 0) {
            this.logger.warn(`Fact guard: keeping ${c.representativePostId} with unsourced numbers in summary/details.`);
          }
          generated.set(c.representativePostId, g);
        } else {
          generated.delete(c.representativePostId);
          this.logger.warn(
            `Fact guard: dropping item after digit-free rewrite failed :: ${c.representativeText.replace(/\s+/g, ' ').slice(0, 70)}`,
          );
        }
      }
    }
  }

  /** Regenerate (once) clusters the model skipped or returned without summary/details. */
  private async repairMissing(
    selected: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    inputs: Map<string, InputPost[]>,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const missing = selected.filter((c) => {
      const g = generated.get(c.representativePostId);
      return !g?.summary?.trim() || !g?.details?.trim();
    });
    if (missing.length === 0) return;
    this.logger.warn(`Generation guard: ${missing.length} item(s) missing/empty; regenerating once.`);
    for (const batch of chunk(missing, BATCH_SIZE)) {
      const items = await this.generate(batch, language, inputs, referenceTime, ctx);
      for (const it of items) generated.set(it.key, it);
    }
  }

  /**
   * Merge selected clusters that are the same story fragmented by clustering. Two
   * clusters are duplicates when their composed headline OR summary is identical
   * (the safe signal: distinct same-template stories like strikes on different
   * cities keep different headlines), or their representative embeddings are
   * near-identical. The first (higher-importance) survivor absorbs the other's
   * sources so `sourceCount` stays honest.
   */
  private async dedupe(
    selected: ScoredCluster[],
    generated: Map<string, ComposedItem>,
  ): Promise<{ clusters: ScoredCluster[]; mergedKeepIds: Set<string> }> {
    const embeddings = await this.representativeEmbeddings(
      selected.map((c) => c.representativePostId),
    );
    const kept: { cluster: ScoredCluster; title: string; summary: string }[] = [];
    const mergedKeepIds = new Set<string>();
    let merged = 0;
    for (const c of selected) {
      const g = generated.get(c.representativePostId);
      const title = titleKey(g?.title ?? '');
      const summary = titleKey(g?.summary ?? '');
      const cVec = embeddings.get(c.representativePostId);
      let dupIdx = -1;
      for (let i = 0; i < kept.length; i++) {
        const sameText =
          (title.length > 0 && kept[i].title === title) ||
          (summary.length > 0 && kept[i].summary === summary);
        const kVec = embeddings.get(kept[i].cluster.representativePostId);
        const sim = cVec && kVec ? cosine(cVec, kVec) : 0;
        if (sameText || sim >= DUP_COSINE_THRESHOLD) {
          dupIdx = i;
          break;
        }
      }
      if (dupIdx >= 0) {
        kept[dupIdx].cluster = mergeClusters(kept[dupIdx].cluster, c);
        mergedKeepIds.add(kept[dupIdx].cluster.representativePostId);
        merged++;
      } else {
        kept.push({ cluster: c, title, summary });
      }
    }
    if (merged > 0) this.logger.log(`Merged ${merged} duplicate cluster(s) post-compose.`);
    return { clusters: kept.map((k) => k.cluster), mergedKeepIds };
  }

  /**
   * Final same-event dedupe the deterministic pass cannot catch: one cheap LLM call
   * groups items that report the same event with different wording (embeddings below
   * the merge bar, e.g. several angles of one blackout story). Each group folds into
   * its highest-ranked member (sources unioned). Best-effort — failures are ignored.
   */
  private async semanticDedupe(
    clusters: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    ctx?: LlmContext,
  ): Promise<{ clusters: ScoredCluster[]; mergedKeepIds: Set<string>; mergedCount: number }> {
    if (clusters.length < 2) return { clusters, mergedKeepIds: new Set(), mergedCount: 0 };
    // Summaries included: title-only payloads hid containment duplicates (an item whose
    // whole content already sits inside another card's summary looked "different" by title).
    const items = clusters.map((c) => ({
      id: c.representativePostId,
      title: generated.get(c.representativePostId)?.title ?? c.representativeText.slice(0, 80),
      summary: (generated.get(c.representativePostId)?.summary ?? '').slice(0, 140),
      topic: c.topicKey,
    }));

    // One retry: on a heavy day the group list is long, so a too-small token budget
    // truncated the JSON and silently disabled all merges (the whole mega-event then
    // shipped as a dozen fragments). 2048 tokens fits the groups, and a second attempt
    // covers a transient parse failure before falling back to the deterministic result.
    let groups: string[][] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await this.llm.chat<{ groups: string[][] }>(
          'dedupe',
          {
            system: SEMANTIC_DEDUPE_PROMPT,
            json: true,
            jsonSchema: SEMANTIC_DEDUPE_SCHEMA as unknown as Record<string, unknown>,
            maxTokens: 2048,
            // Deterministic grouping: one flash call decides merges; variance here
            // changed the digest composition between identical runs.
            temperature: 0,
            messages: [{ role: 'user', content: `Items:\n${JSON.stringify(items)}` }],
          },
          ctx,
        );
        if (res.data?.groups) {
          groups = res.data.groups;
          break;
        }
        this.logger.warn(
          `Semantic dedupe attempt ${attempt}: unparseable response` +
            (attempt < 2 ? '; retrying.' : '; keeping deterministic result.'),
        );
      } catch (err) {
        this.logger.warn(
          `Semantic dedupe attempt ${attempt} failed: ${(err as Error).message}` +
            (attempt < 2 ? '; retrying.' : '; keeping deterministic result.'),
        );
      }
    }

    const byId = new Map(clusters.map((c) => [c.representativePostId, c]));
    // Guard against a pathological group that would swallow most of the digest.
    const maxGroup = Math.max(2, Math.floor(clusters.length / 2));
    // Only structural size guards here: the verifier PARTITIONS each candidate (mixed
    // groups are the norm on mega-event days), so per-pair guards run on its subgroups.
    const candidates: string[][] = [];
    for (const group of groups) {
      const members = group.filter((id) => byId.has(id));
      if (members.length < 2 || members.length > maxGroup) continue;
      candidates.push(members);
    }
    const confirmed = await this.verifySameEvent(candidates, generated, byId, ctx);

    const removed = new Set<string>();
    const mergedKeepIds = new Set<string>();
    let merged = 0;
    for (const group of confirmed) {
      const members = group.filter((id) => byId.has(id) && !removed.has(id));
      if (members.length < 2 || members.length > maxGroup) continue;
      // Deterministic backstop: never merge items whose titles name different regions
      // (a cross-region "same wave" merge double-counts casualties).
      const titles = members.map(
        (id) => generated.get(id)?.title ?? byId.get(id)?.representativeText.slice(0, 80) ?? '',
      );
      let crossRegion = false;
      for (let i = 0; i < titles.length && !crossRegion; i++) {
        for (let j = i + 1; j < titles.length; j++) {
          if (regionConflict(titles[i], titles[j])) {
            crossRegion = true;
            break;
          }
        }
      }
      if (crossRegion) {
        this.logger.log(`Semantic dedupe: rejected cross-region subgroup [${titles.join(' | ')}]`);
        continue;
      }
      members.sort((a, b) => selectionScore(byId.get(b)!) - selectionScore(byId.get(a)!));
      let keep = byId.get(members[0])!;
      for (const id of members.slice(1)) {
        keep = mergeClusters(keep, byId.get(id)!);
        removed.add(id);
        merged++;
      }
      byId.set(keep.representativePostId, keep);
      mergedKeepIds.add(keep.representativePostId);
    }
    if (merged > 0) this.logger.log(`Semantic dedupe merged ${merged} same-event item(s).`);
    return {
      clusters: clusters.filter((c) => !removed.has(c.representativePostId)).map((c) => byId.get(c.representativePostId)!),
      mergedKeepIds,
      mergedCount: merged,
    };
  }

  /**
   * Second opinion on candidate merge groups: one cheap call that PARTITIONS each
   * group into true same-incident subgroups (see VERIFY_SAME_EVENT_PROMPT). Items the
   * verifier leaves out stay separate cards. On failure nothing is merged: a wrong
   * merge silently kills a story, while a missed merge is visible and the consistency
   * review still folds leftover duplicates.
   */
  private async verifySameEvent(
    candidates: string[][],
    generated: Map<string, ComposedItem>,
    byId: Map<string, ScoredCluster>,
    ctx?: LlmContext,
  ): Promise<string[][]> {
    if (candidates.length === 0) return [];
    const payload = candidates.map((ids, i) => ({
      group: i,
      items: ids.map((id) => ({
        id,
        title: generated.get(id)?.title ?? byId.get(id)?.representativeText.slice(0, 80) ?? '',
        summary: (generated.get(id)?.summary ?? '').slice(0, 160),
      })),
    }));
    try {
      const res = await this.llm.chat<{ verdicts: { group: number; subgroups: string[][] }[] }>(
        'review',
        {
          system: VERIFY_SAME_EVENT_PROMPT,
          json: true,
          jsonSchema: VERIFY_SAME_EVENT_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 1024,
          temperature: 0,
          messages: [{ role: 'user', content: `Groups:\n${JSON.stringify(payload)}` }],
        },
        ctx,
      );
      const verdicts = res.data?.verdicts;
      if (!verdicts) {
        this.logger.warn('Same-event verification unparseable; merging nothing this round.');
        return [];
      }
      const confirmed: string[][] = [];
      for (const v of verdicts) {
        const allowed = new Set(candidates[v.group] ?? []);
        for (const sub of v.subgroups ?? []) {
          const ids = [...new Set(sub)].filter((id) => allowed.has(id));
          if (ids.length >= 2) confirmed.push(ids);
        }
      }
      for (let i = 0; i < candidates.length; i++) {
        const kept = confirmed.filter((sub) => sub.every((id) => candidates[i].includes(id)));
        const keptCount = kept.reduce((n, s) => n + s.length, 0);
        if (keptCount < candidates[i].length) {
          const titles = candidates[i]
            .map((id) => (generated.get(id)?.title ?? '').slice(0, 45))
            .join(' | ');
          this.logger.log(
            `Semantic dedupe: verification partitioned group ${i} (${candidates[i].length} items -> ${kept.length} subgroup(s)) [${titles}]`,
          );
        }
      }
      return confirmed;
    } catch (err) {
      this.logger.warn(
        `Same-event verification failed: ${(err as Error).message}; merging nothing this round.`,
      );
      return [];
    }
  }

  /** Map representativePostId -> event-root id for near-identical passing clusters. */
  private async eventRoots(clusters: ScoredCluster[]): Promise<Map<string, string>> {
    const ids = clusters.map((c) => c.representativePostId);
    if (ids.length < 2) return new Map(ids.map((id) => [id, id]));
    const vecs = await this.representativeEmbeddings(ids);
    const roots = groupEventRoots(ids, vecs, DUP_COSINE_THRESHOLD);
    const events = new Set(roots.values()).size;
    if (events < ids.length) {
      this.logger.log(`Event grouping: ${ids.length} passing clusters -> ${events} events.`);
    }
    return roots;
  }

  /**
   * Final consistency review over the assembled digest (see REVIEW_PROMPT): folds
   * containment duplicates, reconciles diverged same-event figures, strips leaked
   * content. Best-effort — a failed review leaves the digest untouched.
   */
  private async reviewConsistency(
    clusters: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<{
    clusters: ScoredCluster[];
    stats: { duplicates: number; conflicts: number; overlaps: number; containments: number };
  }> {
    const stats = { duplicates: 0, conflicts: 0, overlaps: 0, containments: 0 };
    if (clusters.length < 2) return { clusters, stats };
    const items = clusters
      .map((c) => ({ c, g: generated.get(c.representativePostId) }))
      .filter((x): x is { c: ScoredCluster; g: ComposedItem } => Boolean(x.g))
      .map(({ c, g }) => ({
        id: c.representativePostId,
        title: g.title,
        summary: g.summary,
        details: (g.details ?? '').slice(0, 600),
      }));
    let issues: { kind: string; ids: string[]; note?: string }[] = [];
    try {
      const res = await this.llm.chat<{ issues: typeof issues }>(
        'review',
        {
          system: REVIEW_PROMPT,
          json: true,
          jsonSchema: REVIEW_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 1536,
          temperature: 0,
          messages: [{ role: 'user', content: `Items:\n${JSON.stringify(items)}` }],
        },
        ctx,
      );
      issues = res.data?.issues ?? [];
    } catch (err) {
      this.logger.warn(`Consistency review failed: ${(err as Error).message}; skipping.`);
      return { clusters, stats };
    }
    if (issues.length === 0) return { clusters, stats };

    const byId = new Map(clusters.map((c) => [c.representativePostId, c]));
    const removed = new Set<string>();
    const touched = new Set<string>(); // one repair per item per review round
    const foldedKeepIds = new Set<string>();
    const conflictGroups: ScoredCluster[][] = [];
    const overlaps: { offender: ScoredCluster; ownerTitle: string }[] = [];

    for (const issue of issues.slice(0, REVIEW_MAX_ISSUES)) {
      const ids = (issue.ids ?? []).filter((id) => byId.has(id) && !removed.has(id));
      if (issue.kind === 'duplicate' && ids.length === 2 && stats.duplicates < REVIEW_MAX_DUPLICATES) {
        const [a, b] = ids.map((id) => byId.get(id)!);
        if (touched.has(a.representativePostId) || touched.has(b.representativePostId)) continue;
        const ta = generated.get(a.representativePostId)?.title ?? '';
        const tb = generated.get(b.representativePostId)?.title ?? '';
        if (regionConflict(ta, tb)) continue; // backstop: never fold across regions
        const keep = selectionScore(a) >= selectionScore(b) ? a : b;
        const drop = keep === a ? b : a;
        byId.set(keep.representativePostId, mergeClusters(keep, drop));
        removed.add(drop.representativePostId);
        foldedKeepIds.add(keep.representativePostId);
        touched.add(keep.representativePostId);
        stats.duplicates++;
        this.logger.log(
          `Review: folded duplicate "${(generated.get(drop.representativePostId)?.title ?? '').slice(0, 60)}" into "${(generated.get(keep.representativePostId)?.title ?? '').slice(0, 60)}".`,
        );
      } else if (
        issue.kind === 'containment' &&
        ids.length === 2 &&
        stats.containments < REVIEW_MAX_CONTAINMENTS
      ) {
        // A sub-event card dissolves into the aggregate that already tells it; the
        // aggregate regenerates from the union of sources so nothing is lost. The
        // aggregate is recognized by size (period cards carry more posts), with the
        // reviewer's id order ([sub, aggregate]) as the tiebreak.
        const [a, b] = ids.map((id) => byId.get(id)!);
        if (touched.has(a.representativePostId) || touched.has(b.representativePostId)) continue;
        const ta = generated.get(a.representativePostId)?.title ?? '';
        const tb = generated.get(b.representativePostId)?.title ?? '';
        if (regionConflict(ta, tb)) continue; // backstop: never fold across regions
        const agg = b.members.length >= a.members.length ? b : a;
        const sub = agg === a ? b : a;
        byId.set(agg.representativePostId, mergeClusters(agg, sub));
        removed.add(sub.representativePostId);
        foldedKeepIds.add(agg.representativePostId);
        touched.add(agg.representativePostId);
        stats.containments++;
        this.logger.log(
          `Review: folded sub-event "${(generated.get(sub.representativePostId)?.title ?? '').slice(0, 60)}" into aggregate "${(generated.get(agg.representativePostId)?.title ?? '').slice(0, 60)}".`,
        );
      } else if (
        issue.kind === 'conflict' &&
        ids.length >= 2 &&
        ids.length <= 3 &&
        stats.conflicts < REVIEW_MAX_CONFLICTS
      ) {
        const group = ids
          .map((id) => byId.get(id)!)
          .filter((c) => !touched.has(c.representativePostId));
        if (group.length < 2) continue;
        for (const c of group) touched.add(c.representativePostId);
        conflictGroups.push(group);
        stats.conflicts++;
        this.logger.log(
          `Review: figure conflict (${issue.note ?? 'metric'}) across [${ids.join(', ')}]; regenerating with shared newest posts.`,
        );
      } else if (issue.kind === 'overlap' && ids.length === 2 && stats.overlaps < REVIEW_MAX_OVERLAPS) {
        const offender = byId.get(ids[0])!;
        if (touched.has(offender.representativePostId)) continue;
        touched.add(offender.representativePostId);
        overlaps.push({ offender, ownerTitle: generated.get(ids[1])?.title ?? '' });
        stats.overlaps++;
        this.logger.log(
          `Review: "${(generated.get(ids[0])?.title ?? '').slice(0, 60)}" leaks content of "${(generated.get(ids[1])?.title ?? '').slice(0, 60)}"; regenerating.`,
        );
      }
    }

    const alive = clusters
      .filter((c) => !removed.has(c.representativePostId))
      .map((c) => byId.get(c.representativePostId)!);

    // Folded duplicates: regenerate the kept card from the union of its sources.
    if (foldedKeepIds.size > 0) {
      const targets = alive.filter((c) => foldedKeepIds.has(c.representativePostId));
      const meta = await this.channelMeta(targets);
      await this.regenerateMerged(alive, foldedKeepIds, generated, language, meta, referenceTime, ctx);
    }
    // Conflicting figures: every card of the group re-derives them from shared evidence.
    for (const group of conflictGroups) {
      await this.regenerateConflict(group, generated, language, referenceTime, ctx);
    }
    // Leaked content: rewrite the offender without the other item's event.
    for (const { offender, ownerTitle } of overlaps) {
      await this.regenerateWithInstruction(
        [offender],
        generated,
        language,
        referenceTime,
        `${OMIT_INSTRUCTION_PREFIX} "${ownerTitle.slice(0, 120)}".`,
        ctx,
      );
    }
    return { clusters: alive, stats };
  }

  /**
   * Same-event cards whose figures diverged: regenerate each with its own input slice
   * PLUS the newest posts of the whole group, so every card derives its numbers from
   * the same freshest evidence (the 91-vs-99 wounded case: the freshest total lived in
   * a sibling cluster of the same attack).
   */
  private async regenerateConflict(
    group: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const meta = await this.channelMeta(group);
    const inputs = await this.buildInputs(group, meta);
    const all = group
      .flatMap((c) => c.members)
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    const sharedMembers: ClusterMember[] = [];
    const seen = new Set<string>();
    for (let i = all.length - 1; i >= 0 && sharedMembers.length < CONFLICT_SHARED_POSTS; i--) {
      if (seen.has(all[i].id)) continue;
      seen.add(all[i].id);
      sharedMembers.push(all[i]);
    }
    const texts = await this.prisma.post.findMany({
      where: { id: { in: sharedMembers.map((m) => m.id) } },
      select: { id: true, text: true },
    });
    const textById = new Map(texts.map((p) => [p.id, p.text]));
    for (const c of group) {
      const own = inputs.get(c.representativePostId) ?? [];
      const ownIds = new Set(own.map((p) => p.id));
      const extra = sharedMembers
        .filter((m) => !ownIds.has(m.id))
        .map((m) => ({
          id: m.id,
          channel: meta.get(m.channelId)?.title.slice(0, 40) ?? 'канал',
          date: m.date,
          text: (textById.get(m.id) ?? '').slice(0, INPUT_POST_CHARS),
        }));
      inputs.set(
        c.representativePostId,
        [...own, ...extra].sort((a, b) => a.date.getTime() - b.date.getTime()),
      );
    }
    await this.regenerateWithInstruction(
      group,
      generated,
      language,
      referenceTime,
      CONFLICT_INSTRUCTION,
      ctx,
      inputs,
    );
  }

  /**
   * Regenerate items under an extra instruction; an item keeps its previous text
   * unless the retry passes every guard (nonempty, language, meta-leak, title digits
   * backed by the exact inputs it saw).
   */
  private async regenerateWithInstruction(
    targets: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    referenceTime: Date,
    instruction: string,
    ctx?: LlmContext,
    prebuiltInputs?: Map<string, InputPost[]>,
  ): Promise<void> {
    if (targets.length === 0) return;
    const inputs = prebuiltInputs ?? (await this.buildInputs(targets, await this.channelMeta(targets)));
    for (const batch of chunk(targets, BATCH_SIZE)) {
      const items = await this.generate(batch, language, inputs, referenceTime, ctx, instruction);
      const byKey = new Map(items.map((r) => [r.key, r]));
      for (const c of batch) {
        const g = byKey.get(c.representativePostId);
        const tokens = new Set<string>(timestampTokens(referenceTime));
        for (const p of inputs.get(c.representativePostId) ?? []) {
          for (const t of sourceDigitTokens(p.text)) tokens.add(t);
          for (const t of timestampTokens(p.date)) tokens.add(t);
        }
        const ok =
          g &&
          g.title?.trim() &&
          g.summary?.trim() &&
          g.details?.trim() &&
          !(language === 'uk' && hasRussianLetters(`${g.title} ${g.summary} ${g.details}`)) &&
          !hasMetaCommentary(`${g.title} ${g.summary} ${g.details}`) &&
          unsupportedDigits(g.title, tokens).length === 0 &&
          unsupportedYears(`${g.title} ${g.summary} ${g.details}`, tokens).length === 0;
        if (ok) generated.set(c.representativePostId, g);
        // else: keep the previous text — it already passed the guard chain.
      }
    }
  }

  /**
   * Items produced by a semantic merge combine different angles of one event (e.g.
   * two officials' statements): regenerate them from the union of sources so the
   * combined card reflects all angles, and keep the previous text if the fresh
   * generation fails the guards.
   */
  private async regenerateMerged(
    clusters: ScoredCluster[],
    mergedKeepIds: Set<string>,
    generated: Map<string, ComposedItem>,
    language: string,
    channelMeta: Map<string, { title: string; subscribers: number }>,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const targets = clusters.filter((c) => mergedKeepIds.has(c.representativePostId));
    if (targets.length === 0) return;
    const inputs = await this.buildInputs(targets, channelMeta);
    for (const batch of chunk(targets, BATCH_SIZE)) {
      const items = await this.generate(batch, language, inputs, referenceTime, ctx);
      const byKey = new Map(items.map((r) => [r.key, r]));
      for (const c of batch) {
        const g = byKey.get(c.representativePostId);
        const tokens = new Set<string>(timestampTokens(referenceTime));
        for (const p of inputs.get(c.representativePostId) ?? []) {
          for (const t of sourceDigitTokens(p.text)) tokens.add(t);
          for (const t of timestampTokens(p.date)) tokens.add(t);
        }
        const ok =
          g &&
          g.title?.trim() &&
          g.summary?.trim() &&
          g.details?.trim() &&
          !(language === 'uk' && hasRussianLetters(`${g.title} ${g.summary} ${g.details}`)) &&
          unsupportedDigits(g.title, tokens).length === 0;
        if (ok) generated.set(c.representativePostId, g);
        // else: keep the pre-merge text — it already passed the guards.
      }
    }
  }

  /** Generate items for `clusters` and run the full guard chain (missing/language/facts). */
  private async generateWithGuards(
    clusters: ScoredCluster[],
    generated: Map<string, ComposedItem>,
    language: string,
    channelMeta: Map<string, { title: string; subscribers: number }>,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<void> {
    const inputs = await this.buildInputs(clusters, channelMeta);
    for (const batch of chunk(clusters, BATCH_SIZE)) {
      const items = await this.generate(batch, language, inputs, referenceTime, ctx);
      for (const it of items) generated.set(it.key, it);
    }
    // Generation guard: one retry for clusters the model skipped or returned empty.
    await this.repairMissing(clusters, generated, language, inputs, referenceTime, ctx);
    // Language guard: one targeted retry for uk items that leaked Russian letters.
    if (language === 'uk') await this.repairLanguage(clusters, generated, inputs, referenceTime, ctx);
    // Meta-commentary guard: strip the model's own reasoning if it leaked into the text.
    await this.repairMetaLeak(clusters, generated, language, inputs, referenceTime, ctx);
    // Numeric fact-guard against the exact posts the model saw.
    await this.repairFacts(clusters, generated, language, inputs, referenceTime, ctx);
  }

  /**
   * Merges collapse near-duplicate clusters into single items, freeing budgeted slots.
   * Refill them with the next-best passing clusters (topic caps respected) so a heavy
   * day keeps its intended breadth, then re-run duplicate folding over the combined
   * list so back-fill can never re-introduce a story a merge just folded away.
   */
  private async backfillAfterMerges(
    merged: ScoredCluster[],
    eligible: ScoredCluster[],
    selected: ScoredCluster[],
    selection: SelectionConfig,
    perTopicCap: number,
    generated: Map<string, ComposedItem>,
    language: string,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<{ clusters: ScoredCluster[]; backfilled: number; mergedKeepIds: Set<string> }> {
    const target = Math.min(selected.length, selection.maxItems);
    if (merged.length >= target) return { clusters: merged, backfilled: 0, mergedKeepIds: new Set() };

    const usedIds = new Set(selected.map((c) => c.representativePostId));
    const counts = new Map<string, number>();
    const weakestByTopic = new Map<string, number>(); // topic -> min selectionScore held
    for (const c of merged) {
      counts.set(c.topicKey, (counts.get(c.topicKey) ?? 0) + 1);
      const s = selectionScore(c);
      if (s < (weakestByTopic.get(c.topicKey) ?? Infinity)) weakestByTopic.set(c.topicKey, s);
    }

    const extra: ScoredCluster[] = [];
    for (const c of eligible) {
      if (merged.length + extra.length >= target) break;
      if (selectionScore(c) < selection.qualityThreshold) break; // eligible is sorted desc
      if (usedIds.has(c.representativePostId)) continue;
      // Same GATED high-confirmation bypass as selection: a widely-sourced story may
      // out-compete the topic cap only when it is no weaker than the weakest story
      // its topic already holds — never queue-jump the cap on sources alone.
      const overCap = (counts.get(c.topicKey) ?? 0) >= perTopicCap;
      const bypass =
        c.sourceCount >= HIGH_CONFIRM_SOURCES &&
        selectionScore(c) >= (weakestByTopic.get(c.topicKey) ?? -Infinity);
      if (overCap && !bypass) continue;
      extra.push(c);
      counts.set(c.topicKey, (counts.get(c.topicKey) ?? 0) + 1);
      const s = selectionScore(c);
      if (s < (weakestByTopic.get(c.topicKey) ?? Infinity)) weakestByTopic.set(c.topicKey, s);
    }
    if (extra.length === 0) return { clusters: merged, backfilled: 0, mergedKeepIds: new Set() };

    this.logger.log(`Back-filling ${extra.length} item(s) after merges (target ${target}).`);
    const meta = await this.channelMeta(extra);
    await this.generateWithGuards(extra, generated, language, meta, referenceTime, ctx);
    const combined = await this.dedupe([...merged, ...extra], generated);
    const { clusters: finalClusters, mergedKeepIds: semanticIds } = await this.semanticDedupe(
      combined.clusters,
      generated,
      ctx,
    );
    const mergedKeepIds = new Set([...combined.mergedKeepIds, ...semanticIds]);
    return { clusters: finalClusters, backfilled: extra.length, mergedKeepIds };
  }

  /**
   * Final topic-share rebalance over the near-final card list (post-merges, pre-review,
   * so swapped-in cards still pass the consistency review). The selection cap counts
   * EVENTS at buffer time, but the shipped digest is CARDS: fragments fold into their
   * event's card, folds shrink the list and bypassed stories stack up, so a dominant
   * topic can exceed MAX_TOPIC_SHARE of the final list even though the cap held earlier
   * (a 44%-war digest shipped against a 30% cap). Swap-only and STRICTLY 1:1: the
   * weakest over-cap cards are traded for the next-best passing clusters of under-cap
   * topics — the digest never gets shorter, and with nothing to refill from the trim
   * simply does not happen (an over-share digest beats an artificially shortened one).
   * High-confirm (≥8 src) cards are never trimmed — genuine top stories stay and are
   * reported as `protected` instead.
   */
  private async rebalanceTopicShares(
    clusters: ScoredCluster[],
    eligible: ScoredCluster[],
    usedIds: Set<string>,
    selection: SelectionConfig,
    eventRootOf: Map<string, string>,
    generated: Map<string, ComposedItem>,
    language: string,
    referenceTime: Date,
    ctx?: LlmContext,
  ): Promise<{ clusters: ScoredCluster[]; trimmed: number; refilled: number; protected: number }> {
    const cap = Math.max(2, Math.round(MAX_TOPIC_SHARE * clusters.length));
    const byTopic = new Map<string, ScoredCluster[]>();
    for (const c of clusters) {
      const list = byTopic.get(c.topicKey) ?? [];
      list.push(c);
      byTopic.set(c.topicKey, list);
    }
    // Trim victims: weakest over-cap cards of each overflowing topic. High-confirm
    // cards are exempt — if they alone hold a topic above cap, that overflow ships.
    const victims: ScoredCluster[] = [];
    let protectedCount = 0;
    const counts = new Map<string, number>();
    for (const [topic, list] of byTopic) {
      if (list.length <= cap) {
        counts.set(topic, list.length);
        continue;
      }
      const excess = list.length - cap;
      const trimmable = list
        .filter((c) => c.sourceCount < HIGH_CONFIRM_SOURCES)
        .sort((a, b) => selectionScore(a) - selectionScore(b))
        .slice(0, excess);
      protectedCount += excess - trimmable.length;
      victims.push(...trimmable);
      counts.set(topic, list.length - trimmable.length);
    }
    if (victims.length === 0) return { clusters, trimmed: 0, refilled: 0, protected: protectedCount };
    victims.sort((a, b) => selectionScore(a) - selectionScore(b));

    // Replacement candidates: next-best passing clusters of under-cap topics that are
    // clearly NEW stories — same-event or near-duplicate picks would just fold back
    // into a survivor downstream and shorten the digest, so they are screened out by
    // event root and representative cosine BEFORE any generation is spent.
    const survivorIds = clusters.map((c) => c.representativePostId);
    const prelim: ScoredCluster[] = [];
    for (const c of eligible) {
      if (prelim.length >= victims.length) break;
      if (selectionScore(c) < selection.qualityThreshold) break; // eligible is sorted desc
      if (usedIds.has(c.representativePostId)) continue;
      if ((counts.get(c.topicKey) ?? 0) >= cap) continue;
      prelim.push(c);
      counts.set(c.topicKey, (counts.get(c.topicKey) ?? 0) + 1);
    }
    if (prelim.length === 0) return { clusters, trimmed: 0, refilled: 0, protected: protectedCount };
    const vecs = await this.representativeEmbeddings([
      ...survivorIds,
      ...prelim.map((c) => c.representativePostId),
    ]);
    const replacements = prelim.filter((cand) => {
      const candRoot = eventRootOf.get(cand.representativePostId);
      const candVec = vecs.get(cand.representativePostId);
      for (const sid of survivorIds) {
        if (candRoot !== undefined && eventRootOf.get(sid) === candRoot) return false;
        const sVec = vecs.get(sid);
        if (candVec && sVec && cosine(candVec, sVec) >= DUP_COSINE_THRESHOLD) return false;
      }
      return true;
    });
    if (replacements.length === 0) return { clusters, trimmed: 0, refilled: 0, protected: protectedCount };

    const meta = await this.channelMeta(replacements);
    await this.generateWithGuards(replacements, generated, language, meta, referenceTime, ctx);
    // Keep only cleanly generated, non-roundup, non-duplicate-titled additions; a
    // failed add simply cancels its paired trim (the swap stays 1:1 by construction).
    const survivorTitles = new Set(
      clusters
        .map((c) => titleKey(generated.get(c.representativePostId)?.title ?? ''))
        .filter((t) => t.length > 0),
    );
    const adds = replacements.filter((c) => {
      const g = generated.get(c.representativePostId);
      if (!g?.summary?.trim() || !g?.details?.trim()) return false;
      const title = g.title?.trim() ?? '';
      if (isRoundup(title)) return false;
      return !survivorTitles.has(titleKey(title));
    });
    const swaps = Math.min(victims.length, adds.length);
    if (swaps === 0) return { clusters, trimmed: 0, refilled: 0, protected: protectedCount };

    const trimmedIds = new Set(victims.slice(0, swaps).map((c) => c.representativePostId));
    for (const id of trimmedIds) {
      this.logger.log(
        `Rebalance: trimming over-share card :: ${(generated.get(id)?.title ?? '').slice(0, 60)}`,
      );
    }
    const taken = adds.slice(0, swaps);
    for (const c of taken) {
      this.logger.log(
        `Rebalance: adding ${c.topicKey} card :: ${(generated.get(c.representativePostId)?.title ?? '').slice(0, 60)}`,
      );
    }
    this.logger.log(
      `Rebalance: traded ${swaps} over-cap card(s) 1:1 (cap ${cap}` +
        (protectedCount > 0 ? `, ${protectedCount} high-confirm card(s) left over cap` : '') +
        ').',
    );
    return {
      clusters: [...clusters.filter((c) => !trimmedIds.has(c.representativePostId)), ...taken],
      trimmed: swaps,
      refilled: swaps,
      protected: protectedCount,
    };
  }

  /** Representative-post embeddings for the given clusters (missing ones are skipped). */
  private async representativeEmbeddings(postIds: string[]): Promise<Map<string, number[]>> {
    const map = new Map<string, number[]>();
    if (postIds.length === 0) return map;
    const rows = await this.prisma.$queryRaw<{ id: string; embedding: string | null }[]>`
      SELECT id, embedding::text AS embedding
      FROM "Post"
      WHERE id IN (${Prisma.join(postIds)}) AND embedding IS NOT NULL
    `;
    for (const r of rows) if (r.embedding) map.set(r.id, parseVector(r.embedding));
    return map;
  }

  private async generate(
    batch: ScoredCluster[],
    language: string,
    inputs: Map<string, InputPost[]>,
    referenceTime: Date,
    ctx?: LlmContext,
    extraInstruction?: string,
  ): Promise<ComposedItem[]> {
    const items = batch.map((c) => {
      const posts = inputs.get(c.representativePostId) ?? [];
      return {
        key: c.representativePostId,
        topicKey: c.topicKey,
        sourceCount: c.sourceCount,
        postCount: c.postIds.length,
        posts: posts.map((p, i) => ({
          date: formatKyiv(p.date),
          channel: p.channel,
          ...(i === posts.length - 1 && posts.length > 1 ? { latest: true } : {}),
          text: p.text,
        })),
      };
    });

    const base = systemPromptFor(language, referenceTime);
    const system = extraInstruction ? `${base} ${extraInstruction}` : base;
    const res = await this.llm.chat<{ results: ComposedItem[] }>(
      'compose',
      {
        system,
        json: true,
        jsonSchema: COMPOSE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 4096,
        // Deterministic generation: run-to-run variance reshuffles borderline facts.
        temperature: 0,
        messages: [{ role: 'user', content: `Кластери:\n${JSON.stringify(items)}` }],
      },
      ctx,
    );

    return res.data?.results ?? [];
  }
}
