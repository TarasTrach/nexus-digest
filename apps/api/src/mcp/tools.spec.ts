import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DigestStore, DigestView, PostHit } from './store';
import { postLink, registerDigestTools, snippet } from './tools';

const NOW = new Date('2026-07-06T12:00:00.000Z');

const digest: DigestView = {
  id: 'dg1',
  date: '2026-07-06',
  language: 'en',
  status: 'delivered',
  segmentId: 'seg1',
  itemCount: 2,
  items: [
    { title: 'First', summary: 'A', importance: 0.9, topicKey: 'economy', sourceCount: 3, links: ['https://t.me/a/1'] },
    { title: 'Second', summary: 'B', importance: 0.4, topicKey: 'other', sourceCount: 1, links: [] },
  ],
};

const post: PostHit = {
  channelTitle: 'Channel A',
  channelUsername: 'chan_a',
  tgMessageId: 42,
  date: '2026-07-05T08:00:00.000Z',
  text: 'Lorem ipsum. The central bank raised the rate today. Dolor sit amet.',
};

class FakeStore implements DigestStore {
  calls: Record<string, unknown[]> = {};

  private record(name: string, args: unknown) {
    (this.calls[name] ??= []).push(args);
  }

  async listDigests(args: { limit: number; language?: string }) {
    this.record('listDigests', args);
    const { items: _items, ...summary } = digest;
    return [summary].slice(0, args.limit);
  }

  async getDigest(args: { id?: string; date?: string; language?: string }) {
    this.record('getDigest', args);
    return args.id === digest.id || args.date === digest.date ? digest : null;
  }

  async searchPosts(args: { query: string; since: Date; limit: number }) {
    this.record('searchPosts', args);
    return post.text.toLowerCase().includes(args.query.toLowerCase()) ? [post] : [];
  }

  async listChannels(args: { limit: number }) {
    this.record('listChannels', args);
    return [{ title: 'Channel A', username: 'chan_a', subscribers: 1000 }];
  }
}

async function connect(store: DigestStore) {
  const server = new McpServer({ name: 'nexus-digest-test', version: '0.0.0' });
  registerDigestTools(server, store, () => NOW);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function parse(result: Awaited<ReturnType<Client['callTool']>>) {
  const content = result.content as Array<{ type: string; text: string }>;
  return content[0].text;
}

describe('helpers', () => {
  it('builds a t.me link only for channels with a username', () => {
    expect(postLink({ channelUsername: 'chan_a', tgMessageId: 42 })).toBe('https://t.me/chan_a/42');
    expect(postLink({ channelUsername: null, tgMessageId: 42 })).toBeNull();
  });

  it('cuts a snippet around the match and marks truncation', () => {
    const text = `${'a'.repeat(300)} needle ${'b'.repeat(300)}`;
    const result = snippet(text, 'NEEDLE', 20);
    expect(result).toContain('needle');
    expect(result.startsWith('…')).toBe(true);
    expect(result.endsWith('…')).toBe(true);
    expect(result.length).toBeLessThan(60);
  });

  it('falls back to the beginning of the text when there is no match', () => {
    expect(snippet('short text', 'absent')).toBe('short text');
  });
});

describe('digest MCP tools', () => {
  let store: FakeStore;
  let client: Client;

  beforeEach(async () => {
    store = new FakeStore();
    client = await connect(store);
  });

  it('exposes four tools, all marked read-only', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_digest',
      'list_channels',
      'list_digests',
      'search_posts',
    ]);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint).toBe(true);
  });

  it('applies the default limit and passes the language through', async () => {
    const result = await client.callTool({ name: 'list_digests', arguments: { language: 'en' } });
    expect(store.calls.listDigests).toEqual([{ limit: 10, language: 'en' }]);
    expect(JSON.parse(parse(result))).toEqual([
      { id: 'dg1', date: '2026-07-06', language: 'en', status: 'delivered', segmentId: 'seg1', itemCount: 2 },
    ]);
  });

  it('rejects a limit above the maximum before touching the store', async () => {
    const result = await client
      .callTool({ name: 'list_digests', arguments: { limit: 500 } })
      .catch((error: unknown) => ({ isError: true, content: [{ type: 'text', text: String(error) }] }));
    expect(result.isError).toBe(true);
    expect(store.calls.listDigests).toBeUndefined();
  });

  it('returns a digest with its items in order', async () => {
    const result = await client.callTool({ name: 'get_digest', arguments: { date: '2026-07-06' } });
    const body = JSON.parse(parse(result)) as DigestView;
    expect(body.items.map((item) => item.title)).toEqual(['First', 'Second']);
  });

  it('asks for an id or a date when neither is given', async () => {
    const result = await client.callTool({ name: 'get_digest', arguments: {} });
    expect(result.isError).toBe(true);
    expect(store.calls.getDigest).toBeUndefined();
  });

  it('reports a missing digest as an error result', async () => {
    const result = await client.callTool({ name: 'get_digest', arguments: { id: 'nope' } });
    expect(result.isError).toBe(true);
  });

  it('searches posts within the requested window and returns link and snippet', async () => {
    const result = await client.callTool({
      name: 'search_posts',
      arguments: { query: 'central bank', days: 3 },
    });
    const [call] = store.calls.searchPosts as Array<{ query: string; since: Date; limit: number }>;
    expect(call.limit).toBe(20);
    expect(call.since.toISOString()).toBe('2026-07-03T12:00:00.000Z');
    expect(JSON.parse(parse(result))).toEqual([
      {
        channel: 'Channel A',
        date: '2026-07-05T08:00:00.000Z',
        link: 'https://t.me/chan_a/42',
        snippet: 'Lorem ipsum. The central bank raised the rate today. Dolor sit amet.',
      },
    ]);
  });

  it('lists channels with the default limit', async () => {
    const result = await client.callTool({ name: 'list_channels', arguments: {} });
    expect(store.calls.listChannels).toEqual([{ limit: 50 }]);
    expect(JSON.parse(parse(result))[0].username).toBe('chan_a');
  });
});
