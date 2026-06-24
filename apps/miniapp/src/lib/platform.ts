import { isColorDark, retrieveLaunchParams } from '@telegram-apps/sdk-react';

type Platform = 'ios' | 'base';
type Appearance = 'light' | 'dark';

/** iOS/macOS → iOS look (SF fonts); everything else → base (Material-like). */
export function detectPlatform(): Platform {
  try {
    const lp = retrieveLaunchParams() as unknown as { tgWebAppPlatform?: string };
    return ['ios', 'macos'].includes(lp.tgWebAppPlatform ?? '') ? 'ios' : 'base';
  } catch {
    return 'base';
  }
}

export function detectAppearance(): Appearance {
  try {
    const lp = retrieveLaunchParams() as unknown as {
      tgWebAppThemeParams?: { bg_color?: string };
    };
    const bg = lp.tgWebAppThemeParams?.bg_color;
    if (bg && isColorDark(bg)) return 'dark';
  } catch {
    /* ignore */
  }
  return 'light';
}
