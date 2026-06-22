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
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = join(ROOT, '.env');
const NO_TUNNEL = !!process.env.NO_TUNNEL;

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

function startTunnel() {
  return new Promise((resolve) => {
    log('tunnel', 'starting cloudflared…');
    const child = spawn('cloudflared', ['tunnel', '--url', 'http://localhost:5173'], { cwd: ROOT });
    children.push({ name: 'tunnel', child });
    let resolved = false;
    const onData = (chunk) => {
      const text = chunk.toString();
      for (const l of text.split('\n')) if (l.trim()) log('tunnel', l.trim());
      const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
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

async function main() {
  await dockerUp();

  if (!NO_TUNNEL) {
    const url = await startTunnel();
    if (url) {
      setEnvVar('WEBAPP_URL', url);
      log('dev', `WEBAPP_URL=${url} (written to .env; use /app in the bot)`);
    } else {
      log('dev', 'no tunnel URL — continuing without it');
    }
  }

  run('api', 'pnpm', ['--filter', '@nexus/api', 'start:dev']);
  run('miniapp', 'pnpm', ['--filter', '@nexus/miniapp', NO_TUNNEL ? 'dev' : 'dev:tunnel']);
}

main().catch((err) => {
  console.error(err);
  shutdown(1);
});
