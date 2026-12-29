# 0003. Adopt a calm editorial design system and live bilingual RTL UI foundation

**Date**: 2026-12-29
**Status**: In Progress

## Summary

You are establishing the visual language, reusable mobile components, and English and Arabic bilingual engine for `apps/mobile`. The system pairs a warm paper light theme and soft charcoal dark theme with bundled editorial fonts (`Newsreader`, `Inter`, and `IBM Plex Sans Arabic`), synchronous local preference storage in `expo-sqlite`, smooth native keyboard handling, and instant live right to left layout mirroring without forcing an app restart. Building this foundation now means every screen from Slice 1 onward shares one accessible, bilingual component kit and one written design reference (`docs/ux/design.md`) instead of drifting across ad hoc styles.

## Requirements

**User stories**:
- As a bilingual reader, I want to switch between English and Arabic at any time and see the entire interface mirror cleanly between left to right and right to left without losing my place or restarting the app.
- As a reader studying at night or in daylight, I want the app to follow my device light or dark theme automatically while letting me override it manually with zero color flash when the app opens.
- As a knowledge worker using forms and chat on Android or iOS, I want inputs, primary buttons, and source citation sheets to stay clear of the keyboard, respect system text scaling, and support comfortable touch targets.
- As a developer building Slices 1 through 5, I want one typed token system, one editorial component kit, and one `docs/ux/design.md` contract so every screen looks cohesive and handles all nine document ingestion states consistently.

**Acceptance criteria**:
- **AC-1**: `docs/ux/design.md` documents the complete visual contract: light and dark semantic color tokens (meeting WCAG AA `4.5:1` contrast for normal text and `3:1` for large text and UI controls), English and Arabic typography ramp, `4pt` spacing grid, continuous corner radii, `boxShadow` elevation levels, motion timings, icon mirroring rules, and all four async screen states (loading, empty, error, content).
- **AC-2**: Language (`en` or `ar`) and theme mode (`system`, `light`, or `dark`) persist synchronously in `expo-sqlite/kv-store`, hydrate Redux `uiPreferencesSlice` before the splash screen hides (`SplashScreen.preventAutoHideAsync()`) with zero theme or language flash (including dark native splash background `#141619` in `app.json`), and sync manual light or dark overrides to native OS chrome via `Appearance.setColorScheme`. First launch with no saved `ui.language` detects the device locale via `expo-localization` (`ar` when device language is Arabic, otherwise `en`) without writing `ui.language` until the user explicitly chooses a language, and defaults theme mode to `system`.
- **AC-3**: Switching between English and Arabic updates `i18next` translations (consumed via `useTranslation()` so React Compiler never holds stale strings) and flips layout direction (`ltr` or `rtl`) live without requiring an app restart: both `Screen` and `BottomSheet` wrappers explicitly set `direction: isRtl ? 'rtl' : 'ltr'`, Expo Router `<Stack>` keeps `headerShown: false` so `AppHeader` mirrors live, rows always use `flexDirection: 'row'` (never `row-reverse`), `AppText` and `TextField` set explicit `writingDirection` and `textAlign`, and native `I18nManager.forceRTL` stays synced for the next cold launch.
- **AC-4**: Exactly eight static bundled editorial font faces (`Newsreader_600SemiBold`, `Inter_400Regular`, `Inter_500Medium`, `Inter_600SemiBold`, `IBMPlexSansArabic_400Regular`, `IBMPlexSansArabic_500Medium`, `IBMPlexSansArabic_600SemiBold`, `IBMPlexSansArabic_700Bold`) load via `expo-font` using static `fontFamily` names with `fontWeight` omitted when loaded. `AppText` sets `includeFontPadding: false` on Android, auto selects `IBMPlexSansArabic_*` when an English screen renders Arabic characters (`script?: 'auto' | 'en' | 'ar'`), and falls back gracefully to system fonts with explicit numeric `fontWeight` (`'400'` to `'700'`) restored if font loading fails or exceeds `3000ms`.
- **AC-5**: Localization runs through `i18next` and `react-i18next` with TypeScript module augmentation (`src/core/i18n/i18next.d.ts`, `defaultNS: 'common'`), local repository JSON namespaces (`common`, `navigation`, `states`, `showcase`), full Arabic six form CLDR pluralization (`zero`, `one`, `two`, `few`, `many`, `other`), Western numerals (`0` to `9`) in both English and Arabic, `formatDate(value, preset: 'short' | 'medium')` using Latin digits (`ar-EG-u-nu-latn` in Arabic), and `isolateBidi(text, dir?)` defaulting to Unicode First Strong Isolate (`\u2068...\u2069`) with explicit `'ltr'` and `'rtl'` overrides.
- **AC-6**: The base editorial component kit lives in `apps/mobile/src/shared/ui/` and exports `Screen` (`scrollable?: boolean` plus optional sticky footer), `AppHeader`, `AppText`, `Icon` (Lucide component ref, token sizes `sm: 16` / `md: 20` / `lg: 24`, canonical `mirrorInRtl` directional list), `Button`, `IconButton`, `TextField` (label, helper, error, `accentPrimary` focus border, `inputDirection?: 'auto' | 'ltr'` for emails and API keys), `Surface`, `Divider`, `StatusBadge` (exhaustively covering all nine `DOCUMENT_INGESTION_STATES` using paired semantic ink and soft fill tokens), `CitationChip` (`indexLabel`, `documentTitle`, `pageNumber`, `onPress`), `StateView` (`loading`, `empty`, `error` full slot states plus non blocking inline `offline` banner), and `BottomSheet` (wrapping universal `BottomSheet` from `@expo/ui` with `isPresented`, `onDismiss`, `title`, and `<RNHostView matchContents>` carrying `containerColor={colors.bgSurface}` and explicit `direction`). Every interactive control enforces at least a `48dp` minimum touch target, exposes pressed/disabled/loading states and accessibility roles/labels, and uses logical layout properties (`marginStart`, `paddingEnd`, `gap`).
- **AC-7**: Keyboard and focus behavior runs on `react-native-keyboard-controller` inside the exact root provider nesting (`GestureHandlerRootView` → `SafeAreaProvider` → `KeyboardProvider` → Redux `Provider` → `ThemeProvider` → `Stack`), with `KeyboardAwareScrollView` and `KeyboardStickyView` inside `Screen` keeping focused `TextField` inputs and primary action buttons visible above the keyboard with `keyboardShouldPersistTaps="handled"` and clean focus advancement.
- **AC-8**: Accessibility scaling and motion rules hold across every component: `allowFontScaling` is never disabled app wide, body text scales up to `1.6x` while compact chrome (`StatusBadge`, `CitationChip`, `AppHeader`) caps at `1.25x` (`maxFontSizeMultiplier`), reduced motion (`AccessibilityInfo.isReduceMotionEnabled`) disables shimmer and spring animations, and any Reanimated 4 shared values use `.get()` and `.set()`.
- **AC-9**: The existing foundation screen is upgraded into an interactive Bilingual Design System Showcase (rendering all theme tokens, light/dark/system toggle, live EN/AR toggle, all nine `StatusBadge` states, `CitationChip`, `BottomSheet`, `StateView` modes including inline `offline` banner, mixed BiDi text, and a keyboard aware `TextField` form), accompanied by Vitest unit tests (`"test": "vitest run"` in `apps/mobile/package.json` wired into root `pnpm test`, with native calls isolated behind injectable adapters), concise `why` code comments, and `docs/learning/04-design-system-question-bank.md`.

## Decision

**Chosen option**: Option 2: Warm Editorial `StyleSheet` token system with `Newsreader` + `Inter` + `IBM Plex Sans Arabic`, live React Native RTL mirroring synced with `I18nManager`, synchronous `expo-sqlite/kv-store` preference persistence, `i18next` local namespaces, `lucide-react-native` directional icons, `react-native-keyboard-controller`, and `@expo/ui` for native controls.

We will build a single token source of truth in `apps/mobile/src/core/theme/`, a bilingual and BiDi engine in `apps/mobile/src/core/i18n/`, synchronous preference storage in `apps/mobile/src/core/storage/`, and a composable base component kit in `apps/mobile/src/shared/ui/`, documented in `docs/ux/design.md`.

**Implementation skills**: `expo-design-system` (`expo/skills`, built in Expo plugin) · `expo-native-ui` (`expo/skills`, built in Expo plugin) · `expo-ui` (`expo/skills`, built in Expo plugin) · `i18next-localization` (`i18next/i18next-cli`, `.agents/skills/i18next-localization/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`) · `maestro-mobile-testing` (`tovimx/maestro-mobile-testing-skill`, `.agents/skills/maestro-mobile-testing/`)

## Rationale

Reasoning, visual direction options, palette comparison, and tradeoffs: see [rationale.md](rationale.md).

## Feature design

**Data model sketch**:
No backend database schema changes are needed. Server side language preference already exists on `user_profiles.preferred_language` (`'en' | 'ar'`, Spec 0002). On the mobile device, Feature 4 persists two typed local preference keys in `expo-sqlite/kv-store` (backed by the local SQLite database already chosen in Spec 0001) and mirrors them into Redux `uiPreferencesSlice`:

| Storage key | Type | Default | Constraints |
|---|---|---|---|
| `ui.language` | `'en' \| 'ar'` | Unset until explicit user switch (falls back to device locale: `'ar'` if Arabic, else `'en'`) | Validated against `SUPPORTED_UI_LANGUAGES` from `@ai-companion/shared`; leaving unset distinguishes device default from explicit user pick for Slice 1 sync |
| `ui.themeMode` | `'system' \| 'light' \| 'dark'` | `'system'` | Validated by Zod enum `themeModeSchema` |

Redux `uiPreferencesSlice` adds `themeMode: ThemeMode` and `hasExplicitLanguageChoice: boolean` alongside existing `language: SupportedUiLanguage` and `quotaModePreview: AccountQuotaMode`. When Slice 1 authentication loads a user profile, `user_profiles.preferred_language` reconciles cleanly: if `hasExplicitLanguageChoice` is false, the server profile wins; if true, the user's explicit choice wins and syncs back.

**State transitions**:
- **App boot hydration**: `unhydrated` (`SplashScreen.preventAutoHideAsync()`) → `reading_kv_store` (synchronous `readUiPreferences()` hydrates Redux store before first render) → `loading_fonts` (`useFonts` for the 8 static faces with `3000ms` safety timeout) → `ready_custom_fonts` or `ready_system_fallback` → `splash_hidden` (`SplashScreen.hideAsync()`).
- **Language switch**: `active(en)` ↔ `active(ar)` atomically writes `ui.language` in `expo-sqlite/kv-store`, calls `i18next.changeLanguage(next)`, dispatches `setUiLanguage(next)` (setting `hasExplicitLanguageChoice: true` and flipping `direction: 'rtl' | 'ltr'` on `Screen` and `BottomSheet`), and calls `I18nManager.allowRTL(true)` + `I18nManager.forceRTL(next === 'ar')` so native system dialogs and the next cold boot match without forcing an immediate restart.
- **Theme switch**: `system` | `light` | `dark` updates `expo-sqlite/kv-store` (`ui.themeMode`), dispatches `setThemeMode(next)`, resolves `resolvedColorScheme` (`'light' | 'dark'`), and syncs `Appearance.setColorScheme(next === 'system' ? null : next)`, `expo-status-bar`, and `expo-system-ui` root background color.

**API and module interface surface**:
No new HTTP endpoints are added in Foundation 4. The mobile module contract exposes these internal surfaces (native storage and locale calls sit behind thin injectable adapters so Vitest Node tests run without React Native runtime crashes):

| Module path | Exported contract | Key inputs | Key outputs | Auth | Key errors / fallbacks |
|---|---|---|---|---|---|
| `src/core/storage/preferences-store.ts` | `readUiPreferences(adapter?)`, `writeUiLanguage(lang, adapter?)`, `writeThemeMode(mode, adapter?)` | `SupportedUiLanguage`, `ThemeMode`, optional `KvStoreAdapter` | Validated `{ language, hasExplicitLanguageChoice, themeMode }` | Local device | Corrupt or missing value falls back safely to defaults without throwing |
| `src/core/theme/tokens.ts` | `lightPalette`, `darkPalette`, `spacing`, `iconSize`, `radius`, `shadows`, `motion`, `typography`, `systemFallbackTypography` | None (static pure tokens) | Frozen typed token maps | None | Compile time exhaustiveness via `satisfies` |
| `src/core/theme/theme-provider.tsx` | `ThemeProvider`, `useTheme()` | `children` | `{ mode, scheme, colors, spacing, iconSize, radius, shadows, motion, typography, isRtl, direction, reducedMotion, fontsLoaded }` | None | Falls back to system scheme and `systemFallbackTypography` if unavailable |
| `src/core/i18n/i18n.ts` | `initI18n()`, `setAppLanguage()`, `formatNumber()`, `formatDate(value, preset)`, `isolateBidi(text, dir?)` | `SupportedUiLanguage`, `Date \| string \| number`, `'short' \| 'medium'`, `string` | Initialized `i18next`, typed `i18next.d.ts` keys, formatted Western digit strings, BiDi isolated text | None | Missing key falls back to `en` namespace, never renders blank |
| `src/shared/ui/index.ts` | `Screen`, `AppHeader`, `AppText`, `Icon`, `Button`, `IconButton`, `TextField`, `Surface`, `Divider`, `StatusBadge`, `CitationChip`, `StateView`, `BottomSheet` | Component props (`variant`, `size`, `state`, `style`, `testID`, `scrollable`, `inputDirection`, `script`, `mirrorInRtl`) | Accessible, RTL aware React Native elements | None | Invalid state rejected by TypeScript; `StatusBadge` exhaustively covers all 9 ingestion states |

**Value sourcing**:

| Action | Value produced or displayed | Source |
|---|---|---|
| Cold launch theme resolution | `resolvedColorScheme` (`'light' \| 'dark'`) | `ui.themeMode` from `expo-sqlite/kv-store` (default `'system'`); when `'system'`, resolved from React Native `useColorScheme()` (fallback `'light'`) |
| Cold launch language resolution | `language` (`'en' \| 'ar'`) and `hasExplicitLanguageChoice` | `ui.language` from `expo-sqlite/kv-store` (when present, `hasExplicitLanguageChoice = true`); when unset, `expo-localization` `getLocales()[0]?.languageCode === 'ar' ? 'ar' : 'en'` (`hasExplicitLanguageChoice = false`) |
| Live layout direction | `direction` (`'ltr' \| 'rtl'`) and `isRtl` | Derived deterministically from `language === 'ar'` via `isRtlLanguage(language)`, applied explicitly on both `Screen` and `BottomSheet` inner `RNHostView` wrappers |
| `AppText` resolved font family and weight | Static `fontFamily` or fallback `fontWeight` | Derived from `(variant, language, script, text, fontsLoaded)`: `IBMPlexSansArabic_*` when `language === 'ar'` or `script === 'ar'` or (`script === 'auto'` and text matches `/[\u0600-\u06FF]/`); else `Newsreader_600SemiBold` / `Inter_*`; when `fontsLoaded === false`, uses `systemFallbackTypography[variant]` with explicit numeric `fontWeight` |
| `StatusBadge` label, icon, and tone | Localized label, Lucide icon, semantic ink and soft fill color | Exhaustive map keyed by `DocumentIngestionState` (`DOCUMENT_INGESTION_STATES` in `@ai-companion/shared`) mapping to paired `status*` + `status*Soft` tokens and `i18next` `states:ingestion.<state>` |
| Arabic pluralized counts (for example, pages or sources) | Grammatically correct Arabic plural string | `i18next` `compatibilityJSON: 'v4'` using Hermes `Intl.PluralRules` with `_zero`, `_one`, `_two`, `_few`, `_many`, `_other` keys |
| Page numbers, quotas, and dates in Arabic | Western digits (`0-9`) with Arabic month and unit labels | `Intl.NumberFormat('en-US')` for numbers; `formatDate(value, preset)` via `Intl.DateTimeFormat('ar-EG-u-nu-latn')` for Arabic and `'en-US'` for English (`short`: `Dec 29`, `medium`: `Dec 29, 2026`) |
| Mixed script strings (English book title inside Arabic UI) | Non scrambled inline text | `isolateBidi(text, dir?)` wrapping spans with Unicode First Strong Isolate (`\u2068...\u2069`) by default, or `\u2066...\u2069` (`'ltr'`) / `\u2067...\u2069` (`'rtl'`) when explicit |
| Reduced motion toggle | `reducedMotion` boolean | React Native `AccessibilityInfo.isReduceMotionEnabled()` plus `reduceMotionChanged` subscription |

**Key invariants**:
- **Single token authority**: Zero raw hex colors, raw font sizes, or arbitrary non grid spacing literals inside `apps/mobile/src/shared/ui/` or `apps/mobile/src/features/`; every visual value comes from `src/core/theme/`.
- **Logical layout and explicit direction**: Zero hardcoded `marginLeft`, `marginRight`, `paddingLeft`, `paddingRight`, `left`, or `right`; rows always use `flexDirection: 'row'` (never `row-reverse` for RTL mirroring, which double flips under Yoga `direction: 'rtl'`); both `Screen` and `BottomSheet` wrappers explicitly set `direction: isRtl ? 'rtl' : 'ltr'`.
- **No synthetic bold on custom fonts**: When `fontsLoaded === true`, every text style uses its exact static `fontFamily` asset name and omits `fontWeight`; when `fontsLoaded === false`, `systemFallbackTypography` restores numeric `fontWeight`. Android always sets `includeFontPadding: false` on `AppText`.
- **React Compiler and Reanimated 4 safety**: Components consume translations exclusively via `useTranslation()` (never bare `i18next.t()` inside render) and access Reanimated 4 shared values via `.get()` and `.set()`.
- **Accessible touch targets and scaling**: Every interactive control (`Button`, `IconButton`, `CitationChip`, header actions) enforces a `48dp` minimum hit area (`minHeight: 48` or `hitSlop`), exposes `accessibilityRole` and `accessibilityState`, and never sets `allowFontScaling={false}`.
- **Exhaustive ingestion states**: `StatusBadge` uses a TypeScript `Record<DocumentIngestionState, StatusBadgeSpec>` so adding or renaming a state in `@ai-companion/shared` fails typecheck until the badge mapping and both English and Arabic translations are updated.
- **Western numerals invariant**: All numeric formatting helpers force Latin digits (`0-9`) regardless of OS Arabic locale settings.

**Security model**:
- `expo-sqlite/kv-store` stores only non sensitive UI preferences (`ui.language`, `ui.themeMode`). Authentication tokens, BYOK API keys, and user document text are strictly forbidden in `preferences-store.ts` (those belong in `expo-secure-store` or encrypted backend storage per Spec 0001).
- `i18next` interpolation keeps `escapeValue: false` (safe in React Native `<Text>` nodes which do not parse HTML) and never evaluates dynamic code or untrusted document content as translation keys.

**Configuration required**:
- No new backend environment variables or third party API secrets are required.
- `apps/mobile/app.json` pins exact `plugins`: `"expo-router"`, `["expo-splash-screen", { "backgroundColor": "#F7F4EE", "image": "./assets/images/splash-icon.png", "imageWidth": 76, "dark": { "backgroundColor": "#141619", "image": "./assets/images/splash-icon.png" } }]`, `"expo-font"`, `["expo-localization", { "supportedLocales": ["en", "ar"] }]`, `"expo-sqlite"`, while keeping `extra.supportsRTL: true` and `userInterfaceStyle: "automatic"`.
- New mobile dependencies installed via `npx @expo/agent-cli install`: `i18next`, `react-i18next`, `expo-localization`, `expo-sqlite`, `lucide-react-native`, `react-native-svg`, `react-native-keyboard-controller`, `@expo-google-fonts/newsreader`, `@expo-google-fonts/inter`, `@expo-google-fonts/ibm-plex-sans-arabic`.
- `apps/mobile/package.json` adds `"test": "vitest run"` and root `package.json` chains `@ai-companion/mobile` into `pnpm test`.

**Critical test scenarios**:
- Happy path: Switching between English and Arabic on the showcase screen flips `direction`, text alignment, directional chevron icons, and translated copy immediately without crashing or restarting, and persists across store rehydration, verifies **AC-2**, **AC-3**, **AC-5**.
- Happy path: Toggling light, dark, and system theme modes updates every surface, text token, status badge, and citation chip cleanly with contrast compliant tokens, verifies **AC-1**, **AC-2**.
- Bilingual edge case: Arabic pluralization renders distinct forms for `0`, `1`, `2`, `5`, `15`, and `100` items, dates render Arabic month names with Western digits (`0-9`), and `isolateBidi` preserves punctuation order around an English PDF filename inside an Arabic label, verifies **AC-5**.
- Failure case: Corrupt or unknown values in `expo-sqlite/kv-store` fall back safely to device locale and `system` theme without throwing on boot, verifies **AC-2**.
- Failure case: Simulated font load rejection or `3000ms` timeout releases the splash screen and renders cleanly with system fallback fonts, verifies **AC-4**.
- Keyboard and accessibility: Focusing a `TextField` near the bottom of a scrollable form keeps the input and primary submit `Button` visible above the keyboard, `StatusBadge` renders all nine `DOCUMENT_INGESTION_STATES`, and reduced motion disables skeleton pulse animations, verifies **AC-6**, **AC-7**, **AC-8**, **AC-9**.

## Build plan

Ordered by the project **Tracer Bullet** approach: stand up the written design contract and core theme/i18n/storage thread first, wire it live into the root app shell, then build the reusable editorial primitives and interactive showcase so the full bilingual system can be verified end to end on Android.

1. Author `docs/ux/design.md` with the complete warm paper light and charcoal dark token palette, Forest Sage accents, `Newsreader`/`Inter`/`IBM Plex Sans Arabic` type ramp, `4pt` spacing grid, continuous radii, `boxShadow` elevations, motion rules, icon mirroring rules, and four async screen states, satisfies **AC-1**.
2. Install the required Expo SDK 58 compatible mobile packages (`i18next`, `react-i18next`, `expo-localization`, `expo-sqlite`, `lucide-react-native`, `react-native-svg`, `react-native-keyboard-controller`, and the three `@expo-google-fonts/*` packages) via `npx @expo/agent-cli install` and configure `apps/mobile/app.json`, satisfies **AC-2**, **AC-4**, **AC-5**, **AC-7**.
3. Implement synchronous preference persistence (`src/core/storage/preferences-store.ts`) behind an injectable adapter, extend `uiPreferencesSlice` with `themeMode` and `hasExplicitLanguageChoice`, build the token modules and `ThemeProvider` (`src/core/theme/*`) with reduced motion tracking, `Appearance.setColorScheme` sync, and font fallback timeout, and wire the exact root hierarchy (`GestureHandlerRootView` → `SafeAreaProvider` → `KeyboardProvider` → Redux `Provider` → `ThemeProvider` → `Stack` with `headerShown: false`) into `src/app/_layout.tsx`, satisfies **AC-2**, **AC-4**, **AC-7**, **AC-8**.
4. Implement the `i18next` bilingual engine (`src/core/i18n/*`) with `src/core/i18n/i18next.d.ts` type augmentation, typed English and Arabic locale JSON namespaces (`common`, `navigation`, `states`, `showcase`) including all six Arabic plural forms, Western numeral and `formatDate` (`'short' | 'medium'`, `ar-EG-u-nu-latn`) helpers, live RTL direction switching synced to `I18nManager`, and `isolateBidi`, satisfies **AC-3**, **AC-5**.
5. Build the base editorial component kit in `apps/mobile/src/shared/ui/` (`Screen` with `scrollable` and sticky footer, `AppHeader`, `AppText` with Android `includeFontPadding: false` and auto Arabic script fallback, `Icon` with canonical `mirrorInRtl` list, `Button`, `IconButton`, `TextField` with `inputDirection`, `Surface`, `Divider`, `StatusBadge` for all nine ingestion states with soft fill tokens, `CitationChip`, `StateView` with inline `offline` banner, and `@expo/ui` `BottomSheet` with `<RNHostView matchContents>`) with logical layout styles, `48dp` touch targets, `maxFontSizeMultiplier` bounds, and concise `why` comments, satisfies **AC-6**, **AC-7**, **AC-8**.
6. Upgrade the foundation screen into the interactive Bilingual Design System Showcase (`src/features/foundation/`), add `"test": "vitest run"` to `apps/mobile/package.json` wired into root `pnpm test` with Vitest unit tests covering preferences fallback, theme resolution, Arabic plurals, Western digit formatting, `isolateBidi`, and exhaustive ingestion badge mapping, and write `docs/learning/04-design-system-question-bank.md`, satisfies **AC-9**.

## Consequences

**Positive**:
- Every feature from Slice 1 through Slice 5 inherits consistent editorial typography, light and dark themes, accessible touch targets, keyboard avoidance, and English/Arabic RTL mirroring automatically.
- Switching languages feels instantaneous without an awkward app restart, while `I18nManager` stays synced for native OS surfaces.
- Synchronous `expo-sqlite/kv-store` hydration and dark native splash config eliminate the jarring white flash on dark mode startup or wrong language flicker.

**Negative / tradeoffs**:
- Bundling eight static font faces (`Newsreader_600SemiBold`, three `Inter` weights, and four `IBM Plex Sans Arabic` weights) adds roughly `1.2 MB` to `2.0 MB` to the Android app binary.
- `react-native-keyboard-controller` requires an Expo Development Build rather than plain Expo Go (already accepted in Spec 0001).
- Live RTL switching without an immediate restart means native OS stack swipe back gestures and system alert button order wait until the next cold launch to mirror, while all React Native views and headers mirror immediately.

**Neutral**:
- Screens must import primitives from `@/shared/ui` and tokens from `@/core/theme` rather than raw React Native `Text` or hardcoded hex strings.
- Adding a new `DocumentIngestionState` in `@ai-companion/shared` will intentionally break mobile typecheck until its badge token and bilingual labels are added.

## Follow-up

- [ ] `i18next-localization` conventions are installed in `.agents/skills/i18next-localization/` and not yet listed in `apps/mobile/AGENTS.md`; add a bullet pointing to `.agents/skills/i18next-localization/` in `apps/mobile/AGENTS.md` (area scoped to mobile, not root `AGENTS.md`).
- [ ] Consider installing the `expo/expo@expo-sqlite` skill (`npx skills add expo/expo --skill expo-sqlite`) before Slice 3 adds full SQLite tables for offline draft persistence and local metadata caching.
- [ ] If you share visual reference screenshots before starting `/develop design system and bilingual UI foundation`, fold any palette or spacing adjustments directly into `docs/ux/design.md` first.
