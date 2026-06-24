// mockEnv must run before any SDK usage.
import './mockEnv';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppRoot } from '@telegram-apps/telegram-ui';
import '@telegram-apps/telegram-ui/dist/styles.css';

import { initSdk } from './init';
import { detectAppearance, detectPlatform } from './lib/platform';
import { App } from './App';

initSdk();

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 60_000 } },
});

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AppRoot platform={detectPlatform()} appearance={detectAppearance()}>
        <App />
      </AppRoot>
    </QueryClientProvider>
  </StrictMode>,
);
