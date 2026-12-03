# nexus-digest

A Telegram news digest pipeline. It reads the channels a user follows, drops ads and duplicates, ranks what is left and writes a short daily digest with an LLM. The digest is delivered by a bot and a Telegram Mini App; an admin panel manages users and channel segments. A read-only MCP server exposes the published digests to AI agents.

## How the pipeline works

| Stage | Module | What it does |
|---|---|---|
| 1. Ingest | `ingest`, `mtproto` | Reads new posts from the followed channels through a Telegram user session (mtcute) |
| 2. Filter | `filter` | Scores and removes ads with rule-based checks |
| 3. Embed | `embedding` | Stores a 768-dimension embedding per post in PostgreSQL (pgvector) |
| 4. Deduplicate | `dedup` | Clusters posts about the same story; a repeat guard skips stories already covered |
| 5. Score | `score` | Ranks clusters by importance and keeps the score history |
| 6. Compose | `digest`, `llm` | Writes titles, summaries and details with an LLM (Gemini or Claude), tracking every call and its cost |
| 7. Media | `media` | Attaches a photo or video from the source posts, stored in S3-compatible storage |
| 8. Deliver | `bot`, `http` | Sends the digest through a Telegram bot and serves it to the Mini App |

Two kinds of digest are built from the same stages: personal (the channels one user follows) and segment (a shared set of channels for a country or a city, in several languages). Long-running work goes through BullMQ queues.

## Stack

- **Backend:** TypeScript, NestJS, Prisma, PostgreSQL with pgvector, Redis and BullMQ
- **Telegram:** mtcute (user session for reading channels), Telegraf (bot), Telegram Mini Apps
- **LLM:** Gemini and Anthropic Claude behind one provider interface; Gemini embeddings
- **Frontend:** React and Vite for the Mini App and the admin panel
- **Infrastructure:** Docker Compose for PostgreSQL and Redis, S3-compatible media storage

## Repository layout

```
apps/api       NestJS backend: pipeline, bot, HTTP API, admin API, MCP server
apps/miniapp   Telegram Mini App (React, Vite)
apps/admin     Admin panel (React, Vite)
packages/shared  Types shared between the apps
design         Design system notes for the Mini App
```

## MCP server

`apps/api/src/mcp` is a Model Context Protocol server (stdio transport) that lets an AI agent read the digest database. It is read-only and exposes only segment-level digests: nothing in it returns user data.

| Tool | Purpose |
|---|---|
| `list_digests` | Recent published digests with id, date, language and item count |
| `get_digest` | One digest with its items in reading order, by id or by date |
| `search_posts` | Case-insensitive search over ingested posts from the last N days, with a snippet and a link to the original post |
| `list_channels` | Active source channels, largest first |

Inputs are validated with zod schemas, limits are capped, and every tool carries the read-only annotation. The tools work against a small `DigestStore` interface, so they are tested without a database through a real MCP client and an in-memory transport.

Run it against a local database:

```bash
pnpm --filter @nexus/api mcp
```

Example client configuration:

```json
{
  "mcpServers": {
    "nexus-digest": {
      "command": "pnpm",
      "args": ["--filter", "@nexus/api", "mcp"],
      "cwd": "/path/to/nexus-digest"
    }
  }
}
```

## Running locally

Requirements: Node.js 22, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env        # fill in Telegram, LLM and storage keys
pnpm infra:up               # PostgreSQL with pgvector and Redis
pnpm api prisma:migrate    # apply migrations
pnpm api login              # create the Telegram user session
pnpm dev:no-tunnel          # dev orchestrator without the public tunnel
```

Secrets live only in `.env` and in the `session/` folder; both are ignored by git.

## Tests and CI

```bash
pnpm --filter @nexus/api test
```

GitHub Actions installs dependencies, generates the Prisma client, type-checks the backend, runs the tests and builds all apps on pushes to main and on pull requests.

## Status

A personal project under development. Test coverage currently focuses on the MCP server.

## License

All rights reserved. The source is published for reading and reference; no license is granted for reuse.
