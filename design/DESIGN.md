---
version: "alpha"
name: Nexus Digest — Editorial Noir (Dark)
description: >
  Design system for the Nexus Digest Telegram Mini App. A personalized AI news
  digest built from Telegram channels: cross-channel dedup, relevance scoring,
  three reading depths (headline → TL;DR → details). Dark-first. Native Telegram
  structure with a restrained editorial brand accent. This is the PRIMARY theme;
  alternative moods live in THEME_VARIANTS.md.

colors:
  # Surfaces (dark-first). Map 1:1 to Telegram theme params (see Overview).
  background: "#121316"          # tg bg_color — app canvas behind grouped lists
  surface: "#1B1D21"             # tg section_bg_color — inset grouped cards/rows
  surface-variant: "#24272C"     # secondary fills: search field, chips, skeleton
  header-bg: "#16181B"           # tg header_bg_color
  tabbar-bg: "#16181B"           # bottom tab bar background
  outline: "#2C3036"             # hairline dividers / borders

  # Text
  on-background: "#F2F0EC"       # tg text_color — warm off-white, high emphasis
  on-surface: "#E9E7E2"          # text on cards
  muted: "#9A9DA3"               # tg hint_color — TL;DR, meta, captions
  on-primary: "#FFFFFF"          # text/icons on the accent

  # Brand accent — the SINGLE driver of interaction & identity ("Boston clay").
  primary: "#C24E36"             # tg button_color / accent_text_color / link_color
  primary-container: "#3A241F"   # tinted container behind selected/active states
  on-primary-container: "#F4C7B8"

  # Semantic
  hot: "#E0A042"                 # amber — "🔥 important" markers (importance ≥ 0.85)
  success: "#5BA17A"
  destructive: "#E0584F"         # tg destructive_text_color — delete/remove

typography:
  # Brand headline = serif for journalistic gravitas; body = humanist sans.
  display:
    fontFamily: Fraunces
    fontSize: 30px
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  h1:
    fontFamily: Fraunces
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.18
    letterSpacing: "-0.01em"
  section-header:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.06em"      # rendered UPPERCASE (Telegram section header)
  card-title:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.45
  summary:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.4
  caption:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.3
  label:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.2

spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px

rounded:
  sm: 8px
  md: 12px
  lg: 16px      # grouped section cards
  xl: 22px
  full: 999px   # pill buttons, chips, avatars

  # Only spec-recognized sub-tokens are used here (backgroundColor, textColor,
  # typography, rounded, padding, size, height, width). Borders/dividers/active
  # colors/placeholder/summary tones are described in the Components prose below.
components:
  # Telegram-native grouped list: inset rounded card holding Cell rows.
  section-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: 0
  cell:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    padding: 12px 16px
    height: 48px
  # Primary action = Telegram MainButton (full-width, bottom, brand color).
  main-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
    padding: 15px
    typography: "{typography.label}"
  button-secondary:
    backgroundColor: "{colors.surface-variant}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.full}"
    padding: 10px 16px
  chip:
    backgroundColor: "{colors.surface-variant}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.full}"
    padding: 8px 14px
  chip-selected:
    backgroundColor: "{colors.primary-container}"
    textColor: "{colors.on-primary-container}"
    rounded: "{rounded.full}"
    padding: 8px 14px
  # Expandable digest item (accordion). Title = textColor; summary uses muted (prose).
  digest-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
    padding: 14px 16px
  badge-hot:
    textColor: "{colors.hot}"
  badge-sources:
    textColor: "{colors.muted}"
  # Active item uses primary; top hairline uses outline (prose).
  tabbar:
    backgroundColor: "{colors.tabbar-bg}"
    textColor: "{colors.muted}"
  # Placeholder uses muted (prose).
  search-field:
    backgroundColor: "{colors.surface-variant}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    padding: 10px 14px
  # Telegram system header tint we mirror (Telegram renders the header itself).
  header:
    backgroundColor: "{colors.header-bg}"
    textColor: "{colors.on-background}"
  # Destructive action (remove a channel).
  button-destructive:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.destructive}"
    rounded: "{rounded.full}"
    padding: 10px 16px
  # Positive confirmation ("✓ додано", channel active).
  badge-success:
    textColor: "{colors.success}"
---

## Overview

**Brand & style:** *Editorial Noir* — architectural minimalism meets journalistic
gravitas. Nexus Digest should feel like a calm, trustworthy newsroom in your
pocket, not a noisy social feed. A serif headline (Fraunces) carries the brand;
everything else is quiet humanist sans (Inter) on deep ink. Exactly **one**
accent ("Boston clay" `#C24E36`) drives interaction and identity — used
sparingly so it always means "act here / this is ours."

### Product
Nexus Digest turns a user's Telegram channels into a daily, de-duplicated,
relevance-ranked digest. Every story has three reading depths: a **headline**, a
one-line **TL;DR (summary)**, and expandable **details** with links back to the
source posts. Content is organized by two independent axes: **country** (content
geography — what the news is about) and **language** (display + digest language —
uk / en). Three tiers: **free** (national digest), **regional** (national + city),
**personal** (own channels + interest profile).

### Platform — Telegram Mini App (READ THIS, it constrains everything)
This UI runs **inside Telegram** as a full-screen mobile webview. It is NOT a
standalone app and must obey Telegram conventions:
- **Mobile-first portrait**, design at 390×844 (iPhone). Content fills the full
  width; there is no browser chrome.
- **Theme-driven:** every color maps to a Telegram theme param. Dark-first now,
  but the palette must also work when Telegram swaps to light. Token → Telegram:
  `background→bg_color`, `surface→section_bg_color`, `surface-variant→secondary_bg_color`,
  `on-background→text_color`, `muted→hint_color`, `primary→button_color / link_color / accent_text_color`,
  `on-primary→button_text_color`, `destructive→destructive_text_color`,
  `header-bg→header_bg_color`.
- **Telegram owns the top chrome:** the system header (title, back, close) is
  provided by Telegram. Do **not** draw a custom top app bar that duplicates it.
- **Primary actions use the Telegram MainButton:** a full-width button pinned to
  the bottom in the brand color (e.g. "Continue", "Finish setup"). Use it in
  flows instead of inventing custom footer bars.
- **Bottom Tabbar (3 tabs)** on the main app: Digest · Channels · Settings.
  Flow screens (Onboarding, Quiz, Paywall) have **no** tab bar.
- Respect safe areas (notch + home indicator). Use native **grouped lists**
  (inset rounded `section-card` holding `cell` rows with a header/footer label).

### Target user
Ukrainian-first (UA), bilingual (uk/en). Information-dense readers who follow
many Telegram channels and want signal without scrolling. Default content is in
**Ukrainian** — all sample copy in the prompts is Ukrainian on purpose.

## Colors
- **background `#121316`** — the app canvas behind grouped lists; the darkest layer.
- **surface `#1B1D21`** — inset grouped cards and rows (one step lighter than canvas).
- **surface-variant `#24272C`** — quiet fills: search field, chips, skeletons.
- **on-background `#F2F0EC` / on-surface `#E9E7E2`** — warm off-white, never pure
  white (reduces glare on dark, reads "editorial paper").
- **muted `#9A9DA3`** — the workhorse secondary: TL;DR text, meta lines, captions,
  inactive tabs, section-header labels.
- **primary `#C24E36`** — the ONLY high-emphasis interaction color: MainButton,
  links, selected checkmarks, active tab, "add" affordances. If everything is
  accented, nothing is — keep it scarce.
- **primary-container `#3A241F`** — tinted background behind selected/active items.
- **hot `#E0A042`** — amber, reserved for the "🔥 important" marker on high-impact
  stories (importance ≥ 0.85). Never used as a general accent.
- **destructive `#E0584F`** — remove/delete a channel only.
Maintain WCAG AA: body/meta text ≥ 4.5:1 on its surface. Validate with the
linter (`npx @google/design.md lint design/DESIGN.md`) before handing to code.

## Typography
**Fraunces** (serif) is the brand voice — used only for screen titles and the
welcome/display moments. **Inter** does all functional work (rows, body, meta).
- `display` / `h1` — Fraunces, the brand headline. Screen titles ("Дайджест").
- `section-header` — Inter 13px 600, **UPPERCASE** with +0.06em tracking, in
  `muted`. This is the Telegram grouped-list section label ("ПОЛІТИКА").
- `card-title` — Inter 16px 600, story headlines and channel names.
- `body` — Inter 15px, expanded details.
- `summary` — Inter 14px in `muted`, the TL;DR (clamp to 2 lines when collapsed).
- `caption` / `label` — meta, counts, chips.

## Layout
- Single-column, vertically scrolling. Outer horizontal padding `spacing.md` (16px).
- **Grouped lists** are the backbone: a `section-card` (radius `rounded.lg`, inset
  by 16px) contains `cell` rows separated by `outline` hairlines that start at the
  text, not the card edge (iOS-style inset dividers).
- Vertical rhythm: `spacing.lg` (24px) between groups, `spacing.sm` (8px) between a
  section header and its card.
- Tap targets ≥ 48px tall. Bottom content padding ≥ 88px so the Tabbar / MainButton
  never covers the last row.

## Elevation & Depth
Dark UI = depth by **surface lightness + hairlines**, not drop shadows. Layer
order: `background` (0) → `section-card`/`surface` (1) → `surface-variant` (2).
Avoid heavy shadows and glows (they look cheap on OLED). A 1px `outline` border or
a one-step lighter surface is enough to separate a card from the canvas. Sticky
elements (Tabbar, MainButton dock) get a subtle top hairline, no shadow.

## Shapes
Soft, friendly-but-serious. Grouped cards `rounded.lg` (16px). Buttons and chips
are fully pill-shaped (`rounded.full`) except the full-width MainButton which is
`rounded.md` (12px). Avatars are circular. No sharp 0px corners anywhere.

## Components
- **section-card + cell** — the default container for any list (settings, channels,
  onboarding options). Header = `section-header` label above the card; optional
  footer = `caption` in `muted` below it.
- **main-button** — full-width brand action docked above the safe area in flows.
- **digest-card** — expandable story: collapsed shows `card-title` (with optional
  `🔥` in `hot`) + 2-line `summary` in `muted` + a right-aligned `📡 N` sources
  badge. Expanded reveals `body` details + pill `button-secondary` source links.
- **chip / chip-selected** — interest topics and filters; multi-select, pill shaped.
- **tabbar** — 3 items, icon + label, active item in `primary`, others `muted`.
- **search-field** — rounded filled input in `surface-variant` with a leading
  magnifier glyph and `muted` placeholder.
- **header** — we mirror Telegram's `header-bg`; Telegram draws the actual header.
- **button-destructive** — remove/delete (e.g. unfollow a channel); `destructive` text.
- **badge-success** — positive confirmation like "✓ додано" / an active channel, in `success`.

## Do's and Don'ts
- **Do** let Telegram render the top header and the MainButton; match their colors
  to our tokens.
- **Do** keep the accent scarce — one `primary` action per screen region.
- **Do** use grouped inset lists with section headers/footers (native Telegram feel).
- **Do** design dark-first but keep contrast AA; test that the same tokens survive
  a light theme swap.
- **Don't** add a custom top app bar, hamburger menu, or web-style top nav.
- **Don't** put a bottom tab bar on flow screens (onboarding, quiz, paywall).
- **Don't** use drop shadows / neon glows for elevation on dark — use surfaces + hairlines.
- **Don't** use pure white (#FFFFFF) for large text or pure black (#000) for canvas.
- **Don't** introduce a second accent color; semantic `hot`/`destructive` are not accents.
