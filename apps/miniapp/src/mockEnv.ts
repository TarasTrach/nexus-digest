import { mockTelegramEnv, retrieveLaunchParams } from '@telegram-apps/sdk-react';

function isInsideTelegram(): boolean {
  try {
    retrieveLaunchParams();
    return true;
  } catch {
    return false;
  }
}

// Fake the Telegram environment ONLY when running in a plain browser (not inside
// Telegram). This is important: the Vite dev server is also DEV when opened inside
// Telegram via a tunnel, and we must NOT override the real environment there.
if (import.meta.env.DEV && !isInsideTelegram()) {
  const themeParams = {
    bg_color: '#ffffff',
    text_color: '#000000',
    hint_color: '#999999',
    link_color: '#2481cc',
    button_color: '#2481cc',
    button_text_color: '#ffffff',
    secondary_bg_color: '#f1f1f1',
    section_bg_color: '#ffffff',
    header_bg_color: '#ffffff',
  };

  const initDataRaw = new URLSearchParams([
    ['user', JSON.stringify({ id: 1, first_name: 'Dev', username: 'dev', language_code: 'uk' })],
    ['auth_date', Math.floor(Date.now() / 1000).toString()],
    // transformers 2.x requires the signature field in init data; any value works for the mock.
    ['signature', 'dev-mock-signature'],
    ['hash', 'dev-mock-hash'],
  ]).toString();

  mockTelegramEnv({
    launchParams: {
      tgWebAppData: initDataRaw,
      tgWebAppThemeParams: themeParams,
      tgWebAppVersion: '8.0',
      tgWebAppPlatform: 'tdesktop',
    },
  } as Parameters<typeof mockTelegramEnv>[0]);

  // eslint-disable-next-line no-console
  console.info('[mockEnv] Telegram environment mocked for browser dev');
}
