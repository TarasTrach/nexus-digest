import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The admin is a standalone desktop app. It reads the resolved API port from the
// repo-root .env (written by `pnpm dev`) so its /admin proxy hits the right Nest
// daemon even when the API auto-moved off 3000. Its own port auto-bumps if taken.
export default defineConfig(({ mode }) => {
  const rootDir = new URL('../../', import.meta.url).pathname;
  const env = { ...loadEnv(mode, rootDir, ''), ...process.env };
  const devPort = Number(env.ADMIN_PORT) || 5174;
  const apiPort = Number(env.API_PORT) || 3000;

  return {
    plugins: [react()],
    // Don't wipe the terminal on start/restart — keeps the dev orchestrator banner visible.
    clearScreen: false,
    server: {
      host: true,
      port: devPort,
      proxy: {
        '/admin': {
          target: `http://localhost:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
  };
});
