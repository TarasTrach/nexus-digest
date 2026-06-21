import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

// This file lives at apps/api/src/mtproto (or dist/mtproto after build), which is
// 4 levels below the repo root.
function repoRoot(): string {
  return resolve(__dirname, '..', '..', '..', '..');
}

/**
 * Resolve the mtcute SQLite session file path. Uses TG_SESSION when provided
 * (absolute or relative to repo root), otherwise defaults to <root>/session/user.session.
 * Ensures the parent directory exists.
 */
export function resolveSessionPath(envValue?: string): string {
  const root = repoRoot();
  const path =
    envValue && envValue.length > 0
      ? isAbsolute(envValue)
        ? envValue
        : resolve(root, envValue)
      : join(root, 'session', 'user.session');
  mkdirSync(dirname(path), { recursive: true });
  return path;
}
