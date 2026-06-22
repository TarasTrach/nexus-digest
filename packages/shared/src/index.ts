// Shared DTO types used by the API (apps/api) and the Mini App (apps/miniapp).

export interface SourceRefDto {
  /** t.me link to the original post, when the channel has a username. */
  url?: string;
  channelTitle?: string;
}

export interface DigestItemDto {
  id: string;
  title: string;
  /** TL;DR. */
  summary: string;
  details: string;
  section: string;
  importance: number;
  sourceCount: number;
  links: string[];
  sources: SourceRefDto[];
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

/** Lightweight entry for the history list. */
export interface DigestSummaryDto {
  id: string;
  date: string;
  status: string;
  itemCount: number;
  createdAt: string;
}
