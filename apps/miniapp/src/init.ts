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

  // Match the native Telegram chrome (header, background, bottom bar) to the
  // app's page color so the Mini App blends edge-to-edge with no color seams.
  try {
    if (miniApp.setBackgroundColor.isAvailable()) miniApp.setBackgroundColor('secondary_bg_color');
    if (miniApp.setHeaderColor.isAvailable()) miniApp.setHeaderColor('secondary_bg_color');
    if (miniApp.setBottomBarColor.isAvailable()) miniApp.setBottomBarColor('secondary_bg_color');
  } catch (err) {
    console.warn('[tg] set colors skipped', err);
  }

  try {
    if (viewport.mount.isAvailable()) {
      void viewport.mount().then(() => {
        if (viewport.bindCssVars.isAvailable()) viewport.bindCssVars();
      });
    }
    if (viewport.expand.isAvailable()) viewport.expand();
  } catch (err) {
    console.warn('[tg] viewport mount skipped', err);
  }
}
