import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PrismaClient } from '@prisma/client';
import { PrismaDigestStore } from './prisma-store';
import { registerDigestTools } from './tools';

// Read-only MCP server over the digest database (stdio transport).
// stdout belongs to the protocol, so diagnostics go to stderr only.
async function main() {
  const prisma = new PrismaClient();
  const server = new McpServer({ name: 'nexus-digest', version: '0.1.0' });
  registerDigestTools(server, new PrismaDigestStore(prisma));

  const shutdown = async () => {
    await server.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
