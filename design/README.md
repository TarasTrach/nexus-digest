# Nexus Digest — design package for Google Stitch

Everything needed to generate (and iterate on) the Mini App UI in **Google Stitch**,
then hand the result back into code. Start here.

## What's in this folder

| File | What it is | How you use it |
|---|---|---|
| **`DESIGN.md`** | The design system in Google's official open format (YAML tokens + rationale). Primary theme = *Editorial Noir (dark)*. | **Import into Stitch** as the source of truth so screens stay consistent. Lint/export with the CLI. |
| **`STITCH_PROMPTS.md`** | Copy-paste prompt library: a master preamble + one prompt per screen + states + refinement prompts. | Paste prompts one screen at a time into Stitch. |
| **`THEME_VARIANTS.md`** | 5 distinct dark moods (token blocks + restyle prompts) to explore the look. | Swap a block into `DESIGN.md` or paste a restyle prompt. |

> These describe the **future product vision** (incl. interest quiz and tier branching that
> aren't built yet), grounded in the real Stage-1 code. Screens are tagged `[LIVE]` vs
> `[VISION]` in the prompts. The non-negotiable constraint baked into everything: this is a
> **Telegram Mini App**, not a standalone app.

## Recommended workflow (end to end)

1. **Open Stitch** → `stitch.withgoogle.com`, sign in, new project.
2. **Import the design system:** load `DESIGN.md` (or paste it) so colors/type/shape are locked.
   This is the single best defense against Stitch's known palette-drift between screens.
3. **Paste the master preamble** (STITCH_PROMPTS §1) if the project doesn't already carry the
   DESIGN.md context.
4. **Generate the Digest feed first** (§2.5). It sets the tone — get it right before anything else.
5. **Generate the rest** reusing that look: Channels → Onboarding (×3) → Quiz → Tier branching →
   Settings → States.
6. **Enforce consistency:** Shift-click multiple screens and send one theme prompt to align them.
7. **Explore moods:** duplicate the project, swap in a variant from `THEME_VARIANTS.md`,
   regenerate the feed, compare side by side on the canvas. Keep the winners.
8. **Export** (see below) and bring it back to me to re-implement in the real stack.

## Modes & budgets

- **Standard** (Gemini 2.5 Flash, ~350 gens/mo): fast iteration, **text only**, **Figma export**.
  Use it for 90% of the work — structure, layout, copy, theming.
- **Experimental** (Gemini 2.5 Pro, ~50 gens/mo): higher fidelity, **accepts image references**,
  exports **HTML/CSS** (no Figma export from images). Save it for hero screens and when you feed
  reference screenshots.

## Feed it references (huge quality lever)

Stitch output scales with input specificity. Give it visual anchors in Experimental mode:
- **Screenshot the current app.** Run it locally and grab the real `telegram-ui` screens so
  Stitch keeps the native Telegram grouping:
  ```bash
  pnpm dev:no-tunnel   # opens the Mini App in the browser (mockEnv provides fake initData)
  ```
  Capture Digest / Channels / Onboarding and drop them in as "match this structure, restyle to Editorial Noir."
- **Competitor/aesthetic refs:** screenshots of apps you like (Linear, Revolut, Axios, Arc) for the *feel*.
- **Extract a design system from a URL:** point Stitch at a site whose palette you like to seed tokens.
- **Telegram look:** tell it explicitly "iOS-style grouped inset lists, bottom tab bar, full-width bottom MainButton, no custom top app bar."

## Export & handoff

- **Figma** (Standard mode, from text): pixel refinement, share with others.
- **HTML/CSS/Tailwind** (either mode): a **scaffold, not production**. We will NOT ship Stitch
  code directly — we'll re-implement the approved design with `@telegram-apps/telegram-ui` +
  CSS variables so it stays native and theme-reactive (light/dark follow the user's Telegram).
- **DESIGN.md round-trip:** the approved tokens become our real theme. Validate first:
  ```bash
  npx @google/design.md lint design/DESIGN.md          # checks schema + WCAG contrast
  npx @google/design.md export --format tailwind design/DESIGN.md
  ```

## Extra tips for a genuinely great result

- **Pick the mood before polishing.** Generate the feed in 2–3 variants, choose one, then go deep.
  Polishing five directions at once wastes your gen budget.
- **One accent, used scarcely.** The fastest way to look generic is accenting everything. Keep the
  brand color on the primary action, links, and the active tab only.
- **Design the unglamorous screens.** Loading / empty / error and a 1-channel "just starting" state
  are what make it feel finished. They're in §2.12 — don't skip them.
- **Real content beats lorem ipsum.** The prompts already use real Ukrainian headlines; keep them so
  line lengths, clamping, and density are honest.
- **Density check.** A digest lives or dies on how many stories fit above the fold — ask Stitch to
  tighten spacing while keeping 48px tap targets.
- **Accessibility on dark.** Stitch won't flag contrast unless asked. Use the §4 contrast prompt and
  the linter; never pure-white text on near-black.
- **Motion is a later layer.** Stitch does static UI. Note interactions (accordion expand, tab switch,
  add-channel feedback) as comments; we'll add them in code.
- **Want a logo / app icon / topic glyphs?** Those aren't Stitch's strength — ask me and I'll generate
  brand marks and an icon set to drop into the mockups.

## Open questions worth deciding soon

- Final mood (A–E in `THEME_VARIANTS.md`).
- Tab bar icons: emoji (current) vs a real icon set (recommended for a commercial look).
- Whether onboarding uses Telegram's MainButton (recommended) or the current custom footer button.
- Paywall depth (we skipped a dedicated paywall screen for now — the free-tier upgrade banner §2.10 covers the funnel).
