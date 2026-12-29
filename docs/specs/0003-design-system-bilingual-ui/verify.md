# Verify: Design system and bilingual UI foundation · spec 0003 · updated 2026-12-29
_Steps derived from spec 0003 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Launch the app in dark device mode with no saved preference -> splash screen shows `#141619` with zero white flash and renders Deep Charcoal surfaces immediately -> AC-2
- [ ] Launch on an Arabic device locale with no saved `ui.language` -> app opens in Arabic RTL (`hasExplicitLanguageChoice: false`) without writing `ui.language` to `expo-sqlite/kv-store`, defaulting theme mode to `system` -> AC-2
- [ ] Tap the header language toggle (`العربية` / `English`) on the Bilingual Design System Showcase -> `AppHeader`, directional chevron icons, text alignment, and all copy mirror live between LTR and RTL without restarting the app, and survive a cold restart -> AC-2, AC-3, AC-9
- [ ] Toggle `System`, `Light`, and `Dark` theme buttons -> every surface, token swatch, `StatusBadge`, `CitationChip`, status bar style, and native OS sheet backdrop updates cleanly -> AC-1, AC-2, AC-9
- [ ] Inspect the Editorial Type and BiDi section in English and Arabic -> mixed Arabic title inside English uses `IBMPlexSansArabic_*`, mixed English `.pdf` title inside Arabic keeps punctuation unscrambled via `isolateBidi`, dates show Western digits (`0-9`) with Arabic month names (`ar-EG-u-nu-latn`), and Arabic plurals render distinct forms for `0`, `1`, `2`, `5`, `15`, and `100` pages -> AC-4, AC-5, AC-9
- [ ] Inspect the Ingestion Lifecycle section -> all nine `DOCUMENT_INGESTION_STATES` render with distinct semantic ink and soft fill tokens, icons, and active indicators -> AC-6, AC-9
- [ ] Tap a `CitationChip` -> native `@expo/ui` `BottomSheet` opens with matching `bgSurface` container color, live RTL or LTR direction inside `RNHostView`, and a `48dp` close button -> AC-3, AC-6, AC-9
- [ ] Switch `StateView` through `Content`, `Loading`, `Empty`, and `Error`, and toggle the non blocking inline `offline` banner -> each state renders cleanly; enabling system Reduce Motion stops the loading skeleton pulse -> AC-6, AC-8, AC-9
- [ ] Focus the `TextField` inputs near the bottom of the screen -> `KeyboardAwareScrollView` scrolls focused fields into view, `BYOK key` stays left to right even in Arabic mode, `returnKeyType="next"` advances focus, and the sticky `KeyboardStickyView` submit button remains visible above the keyboard -> AC-6, AC-7, AC-9
- [ ] Increase system accessibility font scale -> body copy scales smoothly up to `1.6x` while compact chrome (`AppHeader`, `StatusBadge`, `CitationChip`) caps at `1.25x` without clipping or breaking `48dp` touch targets -> AC-6, AC-8

## Commands
- [ ] `pnpm typecheck` -> exits `0` across `@ai-companion/shared`, `@ai-companion/api`, and `@ai-companion/mobile` -> AC-1, AC-6
- [ ] `pnpm test` -> exits `0` with all `19` mobile Vitest tests passing (preferences corrupt fallback, device locale detection, WCAG AA contrast ratios, custom font vs system fallback `fontWeight`, Arabic six form plurals, Western digits, `isolateBidi`, and exhaustive 9 state `StatusBadge` config) -> AC-1, AC-2, AC-4, AC-5, AC-6, AC-9
- [ ] `pnpm lint` -> exits `0` with zero ESLint errors or warnings -> AC-9
- [ ] `pnpm format:check` -> exits `0` with all files formatted by Prettier -> AC-9

## Acceptance-criteria coverage
- AC-1 covered by `docs/ux/design.md`, theme toggle UI check, and `tokens.test.ts` WCAG AA contrast checks
- AC-2 covered by cold boot dark splash check, first launch locale check, and `preferences-store.test.ts`
- AC-3 covered by live EN/AR toggle UI check, `BottomSheet` RTL check, and `i18n.test.ts` `setAppLanguage` sync
- AC-4 covered by mixed script UI check and `tokens.test.ts` custom font vs system fallback checks
- AC-5 covered by BiDi / plural / date UI check and `i18n.test.ts`
- AC-6 covered by `StatusBadge`, `CitationChip`, `BottomSheet`, `StateView`, `TextField`, and `status-badge-config.test.ts`
- AC-7 covered by keyboard aware form and sticky footer UI check
- AC-8 covered by system font scaling and Reduce Motion UI checks
- AC-9 covered by Bilingual Design System Showcase UI checks, `pnpm test`, and `docs/learning/04-design-system-question-bank.md`
