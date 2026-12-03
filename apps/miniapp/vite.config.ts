import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// When serving through an HTTPS tunnel (cloudflared/ngrok) for in-Telegram testing,
// run with TUNNEL=1 so HMR connects over wss:443 instead of the local port.
const tunnel = !!process.env.TUNNEL;

// For a stable named tunnel, the public hostname (from WEBAPP_URL) must be allowed.
const webappHost = (() => {
  try {
    return process.env.WEBAPP_URL ? new URL(process.env.WEBAPP_URL).host : undefined;
  } catch {
    return undefined;
  }
})();

// Ports are resolved by the dev orchestrator (scripts/dev.mjs) to avoid clashes
// with other projects, and passed in via env. Defaults keep standalone use working.
const devPort = Number(process.env.MINIAPP_PORT) || 5173;
const apiPort = Number(process.env.API_PORT) || 3000;

export default defineConfig({
  plugins: [react()],
  // Built assets are served by the API under a subpath, so use relative asset paths.
  base: './',
  // Don't wipe the terminal on start/restart — keeps the dev orchestrator banner visible.
  clearScreen: false,
  server: {
    host: true,
    port: devPort,
    // Bind exactly the chosen port (the tunnel targets it); fail loudly if taken.
    strictPort: true,
    // Allow Telegram to load the dev server via these tunnel domains.
    allowedHosts: [
      '.trycloudflare.com',
      '.ngrok-free.app',
      '.ngrok.io',
      '.ngrok.app',
      ...(webappHost ? [webappHost] : []),
    ],
    // Proxy API calls to the local Nest daemon → single tunnel, no CORS.
    proxy: {
      '/api': {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
      },
    },
    ...(tunnel ? { hmr: { clientPort: 443, protocol: 'wss' as const } } : {}),
  },
});
