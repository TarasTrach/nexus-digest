// Shared DTO types used by the API (apps/api) and the Mini App (apps/miniapp).

export interface SourceRefDto {
  /** t.me link to the original post, when the channel has a username. */
  url?: string;
  channelTitle?: string;
  /** ISO timestamp of the source post's publication (earliest post of the channel). */
  publishedAt?: string;
}

/** One representative photo/video for a digest item (stored in S3, served via API). */
export interface DigestMediaDto {
  /** API path to stream the media (resolve against the API base). */
  url: string;
  type: 'photo' | 'video';
  mime?: string;
  /** API path to the video's preview frame (poster); only for videos with a thumbnail. */
  posterUrl?: string;
  /** t.me link of the post the media came from (attribution), when available. */
  sourceUrl?: string;
}

export interface DigestItemDto {
  id: string;
  title: string;
  /** TL;DR. */
  summary: string;
  details: string;
  /** Language-neutral Topic.key; the UI renders a localized name. */
  topicKey: string;
  importance: number;
  sourceCount: number;
  links: string[];
  sources: SourceRefDto[];
  /** Representative media for the card, when a source post had usable media. */
  media?: DigestMediaDto;
  order: number;
}

export interface DigestDto {
  id: string;
  /** ISO date string (yyyy-mm-dd). */
  date: string;
  status: string;
  model: string | null;
  costUsd: number;
  itemCount: number;
  deliveredAt: string | null;
  items: DigestItemDto[];
}

export interface ChannelDto {
  id: string;
  tgId: string;
  username: string | null;
  title: string;
  isActive: boolean;
  subscribers: number | null;
  /** base64 data URL of the channel avatar, or null. */
  avatar: string | null;
  addedAt: string;
}

export interface ChannelSearchResultDto {
  tgId: string;
  username: string | null;
  title: string;
  subscribers: number | null;
  avatar: string | null;
  /** Whether this channel is already added. */
  added: boolean;
}

/** Lightweight entry for the history list. */
export interface DigestSummaryDto {
  id: string;
  date: string;
  status: string;
  itemCount: number;
  createdAt: string;
}

// --- Multi-tenant: identity, language, onboarding ---

/** UI + digest display language. */
export type Language = 'uk' | 'en';

/** Subscription plan. */
export type Tier = 'free' | 'regional' | 'personal';

/** How a user feels about a topic. */
export type InterestStance = 'like' | 'dislike' | 'neutral';

/** Active country offered during onboarding. */
export interface CountryDto {
  code: string;
  title: string;
  defaultLanguage: string;
}

/** A topic from the fixed taxonomy (display name is localized on render). */
export interface TopicDto {
  key: string;
  order: number;
  /** Dev/fallback label (uk); clients prefer their own localized string. */
  title: string;
}

/** A user's stance on a single topic. */
export interface UserInterestDto {
  topicKey: string;
  stance: InterestStance;
  weight?: number;
}

/** Payload for PUT /api/me/interests (replaces the whole set). */
export interface InterestsInput {
  interests: { topicKey: string; stance: InterestStance }[];
}

/** Current authenticated user (from initData), as returned by GET /api/me. */
export interface MeDto {
  id: string;
  language: Language;
  /** Raw Telegram IETF code (e.g. "uk-UA", "ru"); used to skip the language step. */
  languageCode: string | null;
  country: string | null;
  tier: Tier | null;
  cityKey: string | null;
  /** ISO timestamp, or null when onboarding is not yet complete. */
  onboardedAt: string | null;
}

/** Payload for POST /api/me/onboarding. */
export interface OnboardingInput {
  language: Language;
  country: string;
  tier: Tier;
  /** Stances picked in the interest quiz (optional; defaults to none). */
  interests?: { topicKey: string; stance: InterestStance }[];
}

// --- Admin panel (separate desktop web app; password -> JWT) ---

export interface AdminLoginInput {
  password: string;
}

export interface AdminLoginResult {
  token: string;
  /** Token lifetime in seconds. */
  expiresIn: number;
}

export interface AdminUserDto {
  id: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  language: Language;
  languageCode: string | null;
  country: string | null;
  tier: Tier | null;
  cityKey: string | null;
  isPremium: boolean;
  onboardedAt: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  interestCount: number;
  channelCount: number;
}

export interface AdminChannelDto {
  id: string;
  tgId: string;
  username: string | null;
  title: string;
  isActive: boolean;
  subscribers: number | null;
  /** base64 data URL of the channel avatar, or null. */
  avatar: string | null;
}

/** A channel within a segment, with the per-segment enable/disable toggle. */
export interface AdminSegmentChannelDto extends AdminChannelDto {
  /** Only active channels feed the segment digest. */
  active: boolean;
}

/** Payload for POST /admin/segments/:id/channels/bulk (raw pasted list of @channels). */
export interface AdminBulkImportInput {
  text: string;
}

/** Returned when a bulk import is enqueued. */
export interface AdminBulkImportStartedDto {
  jobId: string;
  /** Distinct usernames parsed from the input. */
  total: number;
}

/** Progress/result of a bulk import job (polled by the admin UI). */
export interface AdminImportJobDto {
  id: string;
  state: 'waiting' | 'active' | 'completed' | 'failed' | 'unknown';
  total: number;
  done: number;
  /** Newly resolved + linked (via Telegram). */
  added: number;
  /** Linked from an already-known channel (no Telegram call). */
  linked: number;
  /** Already linked to this segment. */
  skipped: number;
  failed: number;
  failures: { username: string; error: string }[];
  /** Transient status line (e.g. "rate-limited, waiting 20s"). */
  note?: string;
}

export interface AdminSegmentDto {
  id: string;
  /** national | city */
  type: string;
  countryCode: string;
  cityKey: string | null;
  title: string;
  channelCount: number;
}

/** Payload for POST /admin/segments. */
export interface AdminSegmentInput {
  type: string;
  countryCode: string;
  cityKey?: string | null;
  title: string;
}

/** Payload for POST /admin/segments/:id/channels (link an existing channel or add by username). */
export interface AdminSegmentChannelInput {
  channelId?: string;
  username?: string;
}
