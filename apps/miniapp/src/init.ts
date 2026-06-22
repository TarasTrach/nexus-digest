import { init as initSDK, miniApp, themeParams, viewport } from '@telegram-apps/sdk-react';

/** Initialize the Telegram SDK and bind theme/viewport CSS vars (best-effort). */
export function initSdk(): void {
  try {
    initSDK();
  } catch (err) {
    console.error('[tg] init failed (outside Telegram?)', err);
    return;
  }

  try {
    if (themeParams.mountSync.isAvailable()) {
      themeParams.mountSync();
      themeParams.bindCssVars();
    }
  } catch (err) {
    console.warn('[tg] themeParams mount skipped', err);
  }

  try {
    if (miniApp.mountSync.isAvailable()) {
      miniApp.mountSync();
      miniApp.bindCssVars();
    }
  } catch (err) {
    console.warn('[tg] miniApp mount skipped', err);
  }

  try {
    if (viewport.mount.isAvailable()) {
      void viewport.mount().then(() => {
        if (viewport.bindCssVars.isAvailable()) viewport.bindCssVars();
      });
    }
  } catch (err) {
    console.warn('[tg] viewport mount skipped', err);
  }
}
