#!/usr/bin/env node
// One-command dev orchestrator:
//   1. docker compose up -d        (Postgres + Redis)
//   2. cloudflared quick tunnel    (public HTTPS for Telegram) -> capture URL
//   3. write WEBAPP_URL into .env  (so the bot's /app opens the Mini App)
//   4. start API daemon (watch)    (bot + worker + scheduler)
//   5. start Mini App (Vite, HMR via tunnel)
//
// Skip the tunnel with NO_TUNNEL=1 (browser-only dev).

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = join(ROOT, '.env');
const NO_TUNNEL = !!process.env.NO_TUNNEL;

// Probe a single port: resolves true if nothing is listening on it.
function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '0.0.0.0');
  });
}

// Pick the first free port at/after `preferred`, skipping ones we've already
// handed out this run (probe sockets are released immediately, so without this
// two services could be assigned the same not-yet-bound port).
async function findFreePort(preferred, exclude = new Set(), attempts = 50) {
  for (let p = preferred; p < preferred + attempts; p++) {
    if (exclude.has(p)) continue;
    if (await isPortFree(p)) return p;
  }
  return preferred;
}

const children = [];
let shuttingDown = false;

function log(name, line) {
  process.stdout.write(`\x1b[2m[${name}]\x1b[0m ${line}\n`);
}

function run(name, cmd, args, opts = {}) {
  const child = spawn(cmd, args, { cwd: ROOT, ...opts });
  children.push({ name, child });
  const pipe = (stream) => {
    let buf = '';
    stream.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) log(name, l);
    });
  };
  if (child.stdout) pipe(child.stdout);
  if (child.stderr) pipe(child.stderr);
  child.on('exit', (code) => {
    log(name, `exited with code ${code}`);
    if (!shuttingDown) shutdown(code ?? 0);
  });
  return child;
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('dev', 'shutting down…');
  for (const { child } of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function setEnvVar(key, value) {
  let content = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  content = re.test(content) ? content.replace(re, line) : `${content.trimEnd()}\n${line}\n`;
  writeFileSync(ENV_PATH, content);
}

function getEnvVar(key) {
  if (!existsSync(ENV_PATH)) return undefined;
  const m = readFileSync(ENV_PATH, 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1].trim() : undefined;
}

function dockerUp() {
  return new Promise((resolve) => {
    log('infra', 'docker compose up -d …');
    const p = spawn('docker', ['compose', 'up', '-d'], { cwd: ROOT, stdio: 'ignore' });
    p.on('exit', () => resolve());
    p.on('error', () => {
      log('infra', 'docker not available — skipping (start Postgres/Redis manually)');
      resolve();
    });
  });
}

function startTunnel(vitePort) {
  return new Promise((resolve) => {
    log('tunnel', 'starting cloudflared…');
    const child = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${vitePort}`], {
      cwd: ROOT,
    });
    children.push({ name: 'tunnel', child });
    let resolved = false;
    const onData = (chunk) => {
      const text = chunk.toString();
      for (const l of text.split('\n')) if (l.trim()) log('tunnel', l.trim());
      // Skip cloudflared's registration host (api.trycloudflare.com); capture the
      // real quick-tunnel URL (https://<random-words>.trycloudflare.com).
      const m = text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
      if (m && !resolved) {
        resolved = true;
        resolve(m[0]);
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', () => {
      log('tunnel', 'cloudflared not available — skipping tunnel');
      if (!resolved) {
        resolved = true;
        resolve(null);
      }
    });
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(null);
      }
    }, 30000);
  });
}

// Stable named Cloudflare tunnel (requires one-time `cloudflared login` + `tunnel
// create` + `tunnel route dns`). The public hostname is fixed, so WEBAPP_URL is
// read from .env rather than parsed from output.
function startNamedTunnel(name, vitePort) {
  log('tunnel', `starting cloudflared named tunnel "${name}"…`);
  const child = spawn('cloudflared', ['tunnel', 'run', '--url', `http://localhost:${vitePort}`, name], {
    cwd: ROOT,
  });
  children.push({ name: 'tunnel', child });
  const pipe = (stream) => {
    let buf = '';
    stream.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) log('tunnel', l.trim());
    });
  };
  if (child.stdout) pipe(child.stdout);
  if (child.stderr) pipe(child.stderr);
  child.on('error', () => log('tunnel', 'cloudflared not available — install it or run with NO_TUNNEL=1'));
}

async function main() {
  await dockerUp();

  // Resolve free ports up front so the API, the Vite proxy target, and the tunnel
  // all agree — and so running other projects in parallel never clashes.
  const chosen = new Set();
  const apiPort = await findFreePort(Number(process.env.PORT) || 3000, chosen);
  chosen.add(apiPort);
  const vitePort = await findFreePort(Number(process.env.MINIAPP_PORT) || 5173, chosen);
  chosen.add(vitePort);
  const adminPort = await findFreePort(Number(process.env.ADMIN_PORT) || 5174, chosen);
  chosen.add(adminPort);
  log('dev', `ports: api=${apiPort}, miniapp=${vitePort}, admin=${adminPort}`);
  // Persist the API port so a standalone `pnpm dev:admin` proxies to the right daemon.
  setEnvVar('API_PORT', String(apiPort));

  const namedTunnel = getEnvVar('CF_TUNNEL_NAME');

  if (!NO_TUNNEL) {
    if (namedTunnel) {
      // Stable named tunnel: WEBAPP_URL is a fixed hostname kept in .env.
      startNamedTunnel(namedTunnel, vitePort);
      const webapp = getEnvVar('WEBAPP_URL');
      if (webapp) {
        log('dev', `named tunnel "${namedTunnel}" → ${webapp} (use /app in the bot)`);
      } else {
        log('dev', `named tunnel "${namedTunnel}" running — set WEBAPP_URL to its hostname in .env`);
      }
    } else {
      const url = await startTunnel(vitePort);
      if (url) {
        setEnvVar('WEBAPP_URL', url);
        log('dev', `WEBAPP_URL=${url} (written to .env; use /app in the bot)`);
      } else {
        // Tunnel failed: clear WEBAPP_URL so the bot's /app reports "not set" instead
        // of opening a stale/invalid URL (which makes the Mini App load forever).
        setEnvVar('WEBAPP_URL', '');
        log('dev', 'tunnel failed — cleared WEBAPP_URL. Retry pnpm dev, or use pnpm dev:no-tunnel + browser.');
      }
    }
  }

  // Pass the resolved WEBAPP_URL host + ports to the children so API (PORT), the Vite
  // dev server (MINIAPP_PORT), and its /api proxy target (API_PORT) all line up.
  const webappUrl = getEnvVar('WEBAPP_URL') || '';
  run('api', 'pnpm', ['--filter', '@nexus/api', 'start:dev'], {
    env: { ...process.env, PORT: String(apiPort) },
  });
  run('miniapp', 'pnpm', ['--filter', '@nexus/miniapp', NO_TUNNEL ? 'dev' : 'dev:tunnel'], {
    env: {
      ...process.env,
      WEBAPP_URL: webappUrl,
      MINIAPP_PORT: String(vitePort),
      API_PORT: String(apiPort),
    },
  });
  // Admin (desktop web, no tunnel): proxies /admin to the API daemon.
  run('admin', 'pnpm', ['--filter', '@nexus/admin', 'dev'], {
    env: { ...process.env, ADMIN_PORT: String(adminPort), API_PORT: String(apiPort) },
  });

  // Re-print a concise banner once the noisy startup settles, so the URLs stay
  // easy to find even if a child floods the terminal.
  setTimeout(() => {
    if (shuttingDown) return;
    log('dev', '──────────── nexus dev ────────────');
    log('dev', `API      : http://localhost:${apiPort}`);
    log('dev', `Mini App : http://localhost:${vitePort}${webappUrl ? `  (tunnel: ${webappUrl})` : ''}`);
    log('dev', `Admin    : http://localhost:${adminPort}`);
    log('dev', '───────────────────────────────────');
  }, 5000);
}

main().catch((err) => {
  console.error(err);
  shutdown(1);
});
