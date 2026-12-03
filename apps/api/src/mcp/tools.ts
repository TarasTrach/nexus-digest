import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DigestStore, PostHit } from './store';

const MAX_DIGESTS = 50;
const MAX_POSTS = 50;
const MAX_CHANNELS = 200;
const SNIPPET_RADIUS = 140;
const DAY_MS = 24 * 60 * 60 * 1000;

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});

const failure = (message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
});

export function postLink(hit: Pick<PostHit, 'channelUsername' | 'tgMessageId'>): string | null {
  return hit.channelUsername ? `https://t.me/${hit.channelUsername}/${hit.tgMessageId}` : null;
}

/** Cuts a window of text around the first match so results stay small. */
export function snippet(text: string, query: string, radius = SNIPPET_RADIUS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = flat.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return flat.slice(0, radius * 2) + (flat.length > radius * 2 ? '…' : '');
  const start = Math.max(0, at - radius);
  const end = Math.min(flat.length, at + query.length + radius);
  return (start > 0 ? '…' : '') + flat.slice(start, end) + (end < flat.length ? '…' : '');
}

export function registerDigestTools(
  server: McpServer,
  store: DigestStore,
  now: () => Date = () => new Date(),
): void {
  server.registerTool(
    'list_digests',
    {
      title: 'List digests',
      description:
        'Lists the most recent published segment digests (newest first) with their id, date, language and item count.',
      inputSchema: {
        limit: z.number().int().min(1).max(MAX_DIGESTS).default(10),
        language: z.string().length(2).optional().describe('Two-letter language code, for example "uk" or "en"'),
      },
      annotations: READ_ONLY,
    },
    async ({ limit, language }) => json(await store.listDigests({ limit, language })),
  );

  server.registerTool(
    'get_digest',
    {
      title: 'Get a digest',
      description:
        'Returns one published segment digest with its items in reading order: title, summary, importance, topic, number of sources and links. Pass an id from list_digests, or a date.',
      inputSchema: {
        id: z.string().min(1).optional(),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Digest date as YYYY-MM-DD'),
        language: z.string().length(2).optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ id, date, language }) => {
      if (!id && !date) return failure('Pass either "id" or "date".');
      const digest = await store.getDigest({ id, date, language });
      return digest ? json(digest) : failure('No published digest matches this request.');
    },
  );

  server.registerTool(
    'search_posts',
    {
      title: 'Search source posts',
      description:
        'Case-insensitive text search over ingested channel posts from the last N days. Returns a snippet around the match, the channel and a link to the original post.',
      inputSchema: {
        query: z.string().trim().min(2).max(100),
        days: z.number().int().min(1).max(30).default(7),
        limit: z.number().int().min(1).max(MAX_POSTS).default(20),
      },
      annotations: READ_ONLY,
    },
    async ({ query, days, limit }) => {
      const since = new Date(now().getTime() - days * DAY_MS);
      const hits = await store.searchPosts({ query, since, limit });
      return json(
        hits.map((hit) => ({
          channel: hit.channelTitle,
          date: hit.date,
          link: postLink(hit),
          snippet: snippet(hit.text, query),
        })),
      );
    },
  );

  server.registerTool(
    'list_channels',
    {
      title: 'List channels',
      description: 'Lists the active source channels, largest first.',
      inputSchema: {
        limit: z.number().int().min(1).max(MAX_CHANNELS).default(50),
      },
      annotations: READ_ONLY,
    },
    async ({ limit }) => json(await store.listChannels({ limit })),
  );
}
