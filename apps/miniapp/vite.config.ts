import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// When serving through an HTTPS tunnel (cloudflared/ngrok) for in-Telegram testing,
// run with TUNNEL=1 so HMR connects over wss:443 instead of the local port.
const tunnel = !!process.env.TUNNEL;

export default defineConfig({
  plugins: [react()],
  // Built assets are served by the API under a subpath, so use relative asset paths.
  base: './',
  server: {
    host: true,
    port: 5173,
    // Allow Telegram to load the dev server via these tunnel domains.
    allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.io', '.ngrok.app'],
    // Proxy API calls to the local Nest daemon → single tunnel, no CORS.
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
    ...(tunnel ? { hmr: { clientPort: 443, protocol: 'wss' as const } } : {}),
  },
});
