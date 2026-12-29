# 04. Design System and Bilingual UI Foundation Question Bank

Self quiz covering Foundation 4 (`docs/specs/0003-design-system-bilingual-ui/index.md`, `docs/ux/design.md`, `apps/mobile/src/core/theme/`, `apps/mobile/src/core/i18n/`, `apps/mobile/src/core/storage/`, and `apps/mobile/src/shared/ui/`).

---

### 1. Why does `preferences-store.ts` use synchronous `expo-sqlite/kv-store` instead of async storage, and what is strictly forbidden from being stored there?

<details>
<summary>Show answer</summary>

Reading `ui.language` and `ui.themeMode` synchronously before `RootLayout` renders (while `SplashScreen.preventAutoHideAsync()` holds the splash) prevents a white flash in dark mode or a brief wrong language layout flicker on cold boot.

Security boundary: `preferences-store.ts` only stores non sensitive UI preferences (`ui.language`, `ui.themeMode`). Authentication tokens, BYOK API keys, and user document text are strictly forbidden there and belong in `expo-secure-store` or encrypted backend storage.

</details>

---

### 2. Why does first launch detect device locale via `expo-localization` without immediately writing `ui.language` to `expo-sqlite/kv-store`?

<details>
<summary>Show answer</summary>

Leaving `ui.language` unset until the user explicitly switches language lets `uiPreferencesSlice` track `hasExplicitLanguageChoice: false`. When Slice 1 authentication loads `user_profiles.preferred_language` from the server, the app knows whether the server profile should win (no explicit local choice yet) or the user's explicit device choice should win and sync back.

</details>

---

### 3. Why must rows always use `flexDirection: 'row'` (never `row-reverse` for RTL mirroring) when `Screen` and `BottomSheet` set explicit `direction: isRtl ? 'rtl' : 'ltr'`?

<details>
<summary>Show answer</summary>

Under React Native's Yoga layout engine, setting `direction: 'rtl'` automatically mirrors `flexDirection: 'row'` from right to left. Using `row-reverse` on top of `direction: 'rtl'` double flips the row back to left to right and breaks Arabic layout. Likewise, Expo Router `<Stack>` keeps `headerShown: false` so `AppHeader` lives inside `Screen` and mirrors live without forcing an app restart, while `I18nManager.forceRTL` stays synced for native system dialogs and the next cold launch.

</details>

---

### 4. Why does `resolveTypographyStyle` omit `fontWeight` when custom fonts are loaded, and restore numeric `fontWeight` when `fontsLoaded` is `false`?

<details>
<summary>Show answer</summary>

The app bundles eight static per weight font files (`Newsreader_600SemiBold`, three `Inter` weights, and four `IBM Plex Sans Arabic` weights). Passing `fontWeight` alongside a static `fontFamily` causes iOS and Android to synthesize fake bold or silently fall back to the system font. If font loading fails or exceeds the `3000ms` safety timeout, `systemFallbackTypography` omits `fontFamily` and restores explicit numeric `fontWeight` (`'400'` to `'700'`) so hierarchy stays intact.

</details>

---

### 5. Why does `AppText` auto detect Arabic characters (`script="auto"`) even when the app language is English, and why does it set `includeFontPadding: false`?

<details>
<summary>Show answer</summary>

A bilingual reader in English UI mode routinely views Arabic book titles, citations, or notes. Auto detecting `/[\u0600-\u06FF]/` switches that text to `IBMPlexSansArabic_*` instead of falling back to an inconsistent system Arabic font. Setting `includeFontPadding: false` removes Android's extra vertical font padding so Arabic ascenders and English baselines align cleanly inside buttons, chips, and badges.

</details>

---

### 6. How does the app handle Arabic pluralization, dates, and mixed script titles without scrambling punctuation or showing Eastern Arabic digits?

<details>
<summary>Show answer</summary>

1. `i18next` (`compatibilityJSON: 'v4'`) uses Hermes `Intl.PluralRules` with all six Arabic CLDR plural forms (`_zero`, `_one`, `_two`, `_few`, `_many`, `_other`).
2. `formatNumber` uses `Intl.NumberFormat('en-US')` and `formatDate` uses `ar-EG-u-nu-latn` in Arabic (plus a defensive digit normalizer) so page numbers, quotas, and dates always show Western digits (`0-9`) alongside Arabic month names.
3. `isolateBidi(text, dir?)` wraps embedded filenames or titles in Unicode First Strong Isolate (`\u2068...\u2069`) or explicit LRI/RLI controls so punctuation around an English `.pdf` filename inside Arabic text never scrambles.

</details>

---

### 7. Why does `BottomSheet` wrap `@expo/ui`'s universal `BottomSheet` with `<RNHostView matchContents={{ vertical: true }}>` and `containerColor={colors.bgSurface}` instead of building a custom Reanimated modal?

<details>
<summary>Show answer</summary>

`@expo/ui` renders a real native Jetpack Compose sheet on Android and SwiftUI sheet on iOS, avoiding custom web modal anti patterns and matching platform gestures and scrims. Passing `containerColor={colors.bgSurface}` paints the native sheet chrome in the active warm paper or deep charcoal theme, while `<RNHostView matchContents={{ vertical: true }}>` lets our React Native editorial children take full width, size vertically to content, and apply explicit `direction: isRtl ? 'rtl' : 'ltr'`.

</details>

---

### 8. Why does `STATUS_BADGE_CONFIG` use `satisfies Record<DocumentIngestionState, StatusBadgeSpec>` in a React Native free module?

<details>
<summary>Show answer</summary>

Binding the config object to `DocumentIngestionState` from `@ai-companion/shared` makes it exhaustive at compile time: adding or renaming an ingestion state immediately breaks mobile typecheck until its semantic ink/fill tokens, icon, and English/Arabic labels are added. Keeping the config pure TypeScript also allows Vitest to verify all nine states and both locales in Node without booting a native runtime.

</details>

---

### 9. Why does `Screen` use `react-native-keyboard-controller` (`KeyboardAwareScrollView` + `KeyboardStickyView`) inside the root `KeyboardProvider`?

<details>
<summary>Show answer</summary>

React Native's built in `KeyboardAvoidingView` has inconsistent frame jumps on Android edge to edge screens. `react-native-keyboard-controller` tracks the native keyboard frame smoothly on both Android and iOS so focused `TextField` inputs scroll cleanly into view (`keyboardShouldPersistTaps="handled"`) and sticky footer action buttons stay anchored above the keyboard.

</details>
