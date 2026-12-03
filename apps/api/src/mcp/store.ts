export interface DigestSummary {
  id: string;
  date: string;
  language: string;
  status: string;
  segmentId: string | null;
  itemCount: number;
}

export interface DigestItemView {
  title: string;
  summary: string;
  importance: number;
  topicKey: string;
  sourceCount: number;
  links: string[];
}

export interface DigestView extends DigestSummary {
  items: DigestItemView[];
}

export interface PostHit {
  channelTitle: string;
  channelUsername: string | null;
  tgMessageId: number;
  date: string;
  text: string;
}

export interface ChannelView {
  title: string;
  username: string | null;
  subscribers: number | null;
}

/**
 * Read-only view of the digest database that the MCP tools work against.
 * Only segment-level (non-personal) digests are exposed; nothing here
 * returns user data.
 */
export interface DigestStore {
  listDigests(args: { limit: number; language?: string }): Promise<DigestSummary[]>;
  getDigest(args: { id?: string; date?: string; language?: string }): Promise<DigestView | null>;
  searchPosts(args: { query: string; since: Date; limit: number }): Promise<PostHit[]>;
  listChannels(args: { limit: number }): Promise<ChannelView[]>;
}
