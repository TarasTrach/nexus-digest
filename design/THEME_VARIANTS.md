# Nexus Digest — mood variants (dark-first)

Five distinct visual directions to try in Stitch. All keep the **same Telegram Mini
App structure, the same token names, and the same screens** — only the *feel* changes
(palette, type, radius, density). Pick one of two ways to apply a variant:

- **Full swap:** copy a variant's YAML block over the `colors:` / `rounded:` (and the
  font families) in `design/DESIGN.md`, then re-import into Stitch.
- **Quick restyle:** paste the variant's one-paragraph **restyle prompt** onto an
  existing screen in Stitch (then Shift-select all screens to apply everywhere).

Generate the **Digest feed** in each mood first — it's the truest test of the vibe.

> Token names are identical across variants, so swaps are clean. `spacing` stays the
> same everywhere (xs4 / sm8 / md16 / lg24 / xl32). Always re-check contrast:
> `npx @google/design.md lint design/DESIGN.md`.

---

## A · Editorial Noir  — *serious news authority*  (PRIMARY, already in DESIGN.md)

Architectural minimalism + journalistic gravitas. Deep ink, warm off-white, one clay
accent, serif headlines. Trustworthy, calm, "newsroom in your pocket." Full tokens live
in `design/DESIGN.md` — this is the default. Reference feel: Axios / Reuters / Bloomberg dark.

Fonts: **Fraunces** (titles) · **Inter** (everything else).

---

## B · Obsidian  — *premium / fintech*

Crisp, high-contrast, "expensive." Near-black canvas, subtle glassy cards (thin light
border + faint top highlight), an electric indigo accent, geometric display type, tight
grid and small radii. Reference feel: Linear · Revolut · Arc (dark).

Fonts: **Space Grotesk** (titles) · **Inter** (body). Letter-spacing slightly tighter.

```yaml
colors:
  background: "#0B0C10"
  surface: "#14161C"
  surface-variant: "#1E2129"
  header-bg: "#0E1014"
  tabbar-bg: "#0E1014"
  outline: "#2A2E38"
  on-background: "#EDEFF5"
  on-surface: "#E2E5EC"
  muted: "#8A8F9C"
  on-primary: "#FFFFFF"
  primary: "#6C5CE7"
  primary-container: "#211C3D"
  on-primary-container: "#CBC2FF"
  hot: "#FFB020"
  success: "#2DD4A7"
  destructive: "#FF5C5C"
rounded:
  sm: 6px
  md: 10px
  lg: 14px
  xl: 18px
  full: 999px
```

**Restyle prompt:**
```text
Restyle this screen as a premium fintech dark UI ("Obsidian"): a near-black #0B0C10 canvas,
crisp #14161C cards with thin #2A2E38 borders and a very faint top highlight (subtle glass),
an electric indigo accent #6C5CE7 used only on the primary button, links and the active tab.
Space Grotesk for titles, Inter for body, tighter letter-spacing, smaller radii (10–14px),
denser grid. High contrast, no serif, no heavy shadows — separate cards with hairlines.
```

---

## C · Aurora  — *friendly / warm*

Inviting and human. Warm near-black (slightly brown, not blue), cream text, soft pillowy
cards with large radii, a warm coral accent, rounded humanist type, generous spacing.
Still calm and legible — warmth without childishness. Reference feel: mature Headspace /
Duolingo, but editorial.

Fonts: **Bricolage Grotesque** or **Fraunces Soft** (titles) · **Manrope** / **Nunito Sans** (body).

```yaml
colors:
  background: "#14110D"
  surface: "#1F1B16"
  surface-variant: "#2A251E"
  header-bg: "#181410"
  tabbar-bg: "#181410"
  outline: "#34302A"
  on-background: "#F5EFE6"
  on-surface: "#ECE6DC"
  muted: "#A39C90"
  on-primary: "#2A1206"
  primary: "#FF7A59"
  primary-container: "#3A211A"
  on-primary-container: "#FFCBB8"
  hot: "#FFC04D"
  success: "#5FBF8A"
  destructive: "#F2645B"
rounded:
  sm: 12px
  md: 16px
  lg: 20px
  xl: 28px
  full: 999px
```

**Restyle prompt:**
```text
Restyle this screen as a warm, friendly dark UI ("Aurora"): a warm near-black #14110D canvas
(brownish, not blue), cream text #F5EFE6, soft #1F1B16 cards with large rounded corners
(16–20px) and lots of breathing room, a warm coral accent #FF7A59 for the primary button,
links and selection. Rounded humanist type — Manrope/Nunito for body, a soft display face for
titles. Gentle and inviting, but still calm and readable; no shadows, soft hairlines.
```

---

## D · Neon Pulse  — *bold / vibrant*

Energetic and expressive, for a younger audience. Deep violet-black, a magenta→violet
gradient on hero titles and the primary button, big confident headlines, a single
controlled glow. Use with restraint so body text stays readable. Reference feel: modern
crypto / gaming wallets (Phantom, Brave).

Fonts: **Space Grotesk** / **Clash Display** (titles) · **Inter** (body).

```yaml
colors:
  background: "#0C0815"
  surface: "#161226"
  surface-variant: "#211A3A"
  header-bg: "#0F0A1C"
  tabbar-bg: "#0F0A1C"
  outline: "#2E2750"
  on-background: "#F4F1FF"
  on-surface: "#E8E3FF"
  muted: "#9E97C2"
  on-primary: "#FFFFFF"
  primary: "#FF2D95"        # gradient start
  accent-2: "#7C3AED"       # gradient end (note: extra token for the duotone gradient)
  primary-container: "#241640"
  on-primary-container: "#E9D9FF"
  hot: "#FFE14D"
  success: "#2EE6C5"
  destructive: "#FF5470"
rounded:
  sm: 8px
  md: 14px
  lg: 18px
  xl: 24px
  full: 999px
```

**Restyle prompt:**
```text
Restyle this screen as a bold, vibrant dark UI ("Neon Pulse"): a deep violet-black #0C0815
canvas, a magenta→violet gradient (#FF2D95 → #7C3AED) on the screen title and the primary
button, big confident headlines, energetic but controlled. Allow a subtle outer glow ONLY on
the primary button. Space Grotesk display type, Inter body kept high-contrast and legible.
Amber #FFE14D for the 🔥 marker. Don't overuse the gradient — surfaces stay flat and dark.
```

---

## E · Graphite  — *minimal / monochrome*

Maximum restraint. Grayscale surfaces, a single restrained blue accent, no serif, small
radii, hairline dividers, lots of negative space — hierarchy carried entirely by type
weight and spacing. Reference feel: Vercel · Things · Notion (dark).

Fonts: **Inter** everywhere (titles = Inter 700, tight tracking).

```yaml
colors:
  background: "#0A0A0B"
  surface: "#141416"
  surface-variant: "#1C1C1F"
  header-bg: "#0D0D0E"
  tabbar-bg: "#0D0D0E"
  outline: "#2A2A2E"
  on-background: "#EDEDED"
  on-surface: "#E0E0E2"
  muted: "#8A8A8F"
  on-primary: "#06121F"
  primary: "#4F8CFF"
  primary-container: "#16263F"
  on-primary-container: "#BBD4FF"
  hot: "#E0A042"
  success: "#4FB477"
  destructive: "#E5564E"
rounded:
  sm: 6px
  md: 8px
  lg: 12px
  xl: 14px
  full: 999px
```

**Restyle prompt:**
```text
Restyle this screen as a minimal monochrome dark UI ("Graphite"): a #0A0A0B canvas, grayscale
surfaces (#141416 cards, #2A2A2E hairlines), and a single restrained blue accent #4F8CFF used
only for actions, links and the active tab. Inter for everything (no serif), small radii
(8–12px), generous negative space, hairline dividers, zero shadows. Build hierarchy purely
from type weight and spacing. Quiet, precise, editorial.
```

---

### Quick chooser

| Variant | Personality | Best if you want… |
|---|---|---|
| **A · Editorial Noir** | Trustworthy news authority | The safe, on-brand default for a news product |
| **B · Obsidian** | Premium fintech | To signal "paid, serious, modern app" |
| **C · Aurora** | Warm & friendly | Mass-market warmth, approachable onboarding |
| **D · Neon Pulse** | Bold & energetic | A younger, crypto/tech-leaning audience |
| **E · Graphite** | Minimal & quiet | Pure focus on content, designer-restraint |
