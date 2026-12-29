# AI Companion Design System (`docs/ux/design.md`)

**Source**: Spec 0003 (`docs/specs/0003-design-system-bilingual-ui/index.md`)
**Token authority**: `apps/mobile/src/core/theme/tokens.ts`
**Component authority**: `apps/mobile/src/shared/ui/`
**Bilingual engine**: `apps/mobile/src/core/i18n/`

## Character and Build Mandate

AI Companion is a calm, trustworthy personal knowledge library for reading books, inspecting cited passages, and reviewing daily memory cards in English and Arabic. It must feel like a refined editorial study desk, never a loud generic chat wrapper.

**Build mandate**:
- Warm paper light theme (`#F7F4EE`) and deep charcoal dark theme (`#141619`) paired with Deep Forest Sage (`#2F5D50` light, `#6BA895` dark) as the single disciplined accent.
- Zero raw hex colors, raw font sizes, or off grid spacing literals in `apps/mobile/src/shared/ui/` or `apps/mobile/src/features/`. Every visual value comes from `useTheme()` or `src/core/theme/`.
- Every screen is bilingual (English LTR and Arabic RTL) from day one. Use logical layout properties (`marginStart`, `marginEnd`, `paddingStart`, `paddingEnd`, `gap`), keep rows as `flexDirection: 'row'` (never `row-reverse` for RTL mirroring), and apply explicit `direction` on both `Screen` and `BottomSheet` containers.
- Every interactive control enforces at least a `48dp` touch target (`minHeight: 48` or `hitSlop`), exposes pressed/disabled/loading feedback, and provides semantic `accessibilityRole`, `accessibilityLabel`, and `accessibilityState`.
- Reserve `@expo/ui` for native platform controls (`BottomSheet`, switches, pickers, grouped settings lists) and pure React Native `StyleSheet` tokens for editorial reading surfaces, inline citation pills, and status badges.

## Semantic Color Tokens (WCAG AA Verified)

All normal body and caption text meets at least `4.5:1` contrast against its surface; large text, icons, and active input borders meet at least `3:1`. Authoritative runtime values live in `apps/mobile/src/core/theme/tokens.ts`.

| Semantic token | Light (Warm Paper) | Dark (Deep Charcoal) | Usage |
|---|---|---|---|
| `bgCanvas` | `#F7F4EE` | `#141619` | Primary screen background and splash background |
| `bgSurface` | `#FFFFFF` | `#1C1F24` | Elevated cards, sheets, and header surfaces |
| `bgSubtle` | `#EFEAE0` | `#252930` | Input fills, muted pills, secondary chips |
| `borderHairline` | `#E5DFD3` | `#2E333C` | Dividers and subtle card outlines |
| `borderStrong` | `#8A8175` | `#6E7785` | Focused inputs and active secondary outlines (`>= 3:1`) |
| `inkPrimary` | `#1E242B` | `#F1EFEA` | Primary headings and body copy |
| `inkSecondary` | `#4A5562` | `#A7B0BC` | Subtitles, metadata, timestamps |
| `inkMuted` | `#596370` | `#8E98A6` | Placeholders and muted captions (`>= 4.5:1`) |
| `accentPrimary` | `#2F5D50` | `#6BA895` | Primary actions, active focus ring, citation accents |
| `accentOnPrimary` | `#FFFFFF` | `#0F1A17` | Text and icons rendered on `accentPrimary` |
| `accentSoft` | `#E3EFEA` | `#1E332D` | Citation chip background and selected pill fill |
| `statusInfo` | `#2B5B84` | `#74A9D8` | In flight ingestion states (`uploaded`, `queued`, `extracting`, `chunking`, `embedding`) |
| `statusInfoSoft` | `#E6EFF7` | `#1A2B3B` | Info badge and banner fill |
| `statusSuccess` | `#26664B` | `#63B38E` | `indexed` state ink |
| `statusSuccessSoft` | `#E4F1EA` | `#182E24` | Success badge fill |
| `statusWarning` | `#8F5A12` | `#E0A44E` | `deleting` state, offline banner, quota warning ink |
| `statusWarningSoft` | `#F7EFE1` | `#332615` | Warning badge and inline offline banner fill |
| `statusDanger` | `#A83232` | `#E57373` | `failed` state, destructive actions, field errors ink |
| `statusDangerSoft` | `#F9E8E8` | `#381E20` | Error badge and error banner fill |
| `statusNeutral` | `#5C6570` | `#8D96A3` | `deleted` and archived items ink |
| `statusNeutralSoft` | `#ECEAE5` | `#272B33` | Neutral badge fill |

## Typography Ramp and Bilingual Script Rules

Eight static bundled font faces load via `expo-font`:
- English display serif: `Newsreader_600SemiBold`
- English UI and body sans: `Inter_400Regular`, `Inter_500Medium`, `Inter_600SemiBold`
- Arabic editorial and UI sans: `IBMPlexSansArabic_400Regular`, `IBMPlexSansArabic_500Medium`, `IBMPlexSansArabic_600SemiBold`, `IBMPlexSansArabic_700Bold`

**Rules**:
- When bundled fonts are loaded, always specify the exact static `fontFamily` and omit `fontWeight` so iOS and Android never synthesize fake bold.
- If font loading fails or exceeds `3000ms`, fall back cleanly to `systemFallbackTypography`, which restores explicit numeric `fontWeight` (`'400'` to `'700'`).
- Set `includeFontPadding: false` on Android inside `AppText` so Arabic ascenders and English baselines align cleanly inside pills and buttons.
- When an English screen renders Arabic characters (for example, an Arabic book title), `AppText` (`script="auto"`) automatically switches to `IBMPlexSansArabic_*` so Arabic glyphs never drop to mismatched fallback fonts.
- Never disable `allowFontScaling` app wide. Body text scales up to `1.6x`; compact chrome (`AppHeader`, `StatusBadge`, `CitationChip`, `label`, `caption`) caps at `1.25x` via `maxFontSizeMultiplier`.
- Numbers and dates always use Western digits (`0` to `9`) in both English and Arabic (`ar-EG-u-nu-latn` for Arabic dates). Wrap mixed script titles or filenames with `isolateBidi(text, dir?)` using Unicode First Strong Isolate (`\u2068...\u2069`).

| Variant | English `fontFamily` | Arabic `fontFamily` | System fallback `fontWeight` | Size / Line height | `maxFontSizeMultiplier` |
|---|---|---|---|---|---|
| `displayTitle` | `Newsreader_600SemiBold` | `IBMPlexSansArabic_700Bold` | `'700'` | `28 / 36` | `1.35` |
| `screenTitle` | `Newsreader_600SemiBold` | `IBMPlexSansArabic_600SemiBold` | `'600'` | `22 / 30` | `1.25` |
| `sectionTitle` | `Inter_600SemiBold` | `IBMPlexSansArabic_600SemiBold` | `'600'` | `17 / 24` | `1.35` |
| `body` | `Inter_400Regular` | `IBMPlexSansArabic_400Regular` | `'400'` | `16 / 25` | `1.60` |
| `bodyMedium` | `Inter_500Medium` | `IBMPlexSansArabic_500Medium` | `'500'` | `16 / 25` | `1.60` |
| `subhead` | `Inter_400Regular` | `IBMPlexSansArabic_400Regular` | `'400'` | `14 / 21` | `1.50` |
| `label` | `Inter_600SemiBold` | `IBMPlexSansArabic_600SemiBold` | `'600'` | `14 / 20` | `1.25` |
| `caption` | `Inter_400Regular` | `IBMPlexSansArabic_400Regular` | `'400'` | `12 / 17` | `1.25` |

## Spacing, Radii, Elevation, and Motion

- **Spacing (`4pt` grid)**: `xxs: 2`, `xs: 4`, `sm: 8`, `ms: 12`, `md: 16`, `lg: 24`, `xl: 32`, `xxl: 48`. Screen edge horizontal padding defaults to `spacing.md` (`16`). Prefer `gap` over margins between siblings.
- **Radius** (paired with `borderCurve: 'continuous'` on every non capsule shape): `sm: 8`, `md: 12`, `lg: 16`, `xl: 20`, `full: 9999`.
- **Elevation (`boxShadow`)**:
  - `none`: `'none'`
  - `card`: `'0 1px 2px rgba(20, 22, 25, 0.06)'`
  - `raised`: `'0 4px 12px rgba(20, 22, 25, 0.10)'`
  - `overlay`: `'0 8px 24px rgba(20, 22, 25, 0.18)'`
  - In dark mode, prefer `borderHairline` outlines over heavy drop shadows for crisp separation.
- **Motion**:
  - `fast`: `150ms` (press feedback, toggles)
  - `base`: `240ms` (state transitions, fades)
  - `slow`: `360ms` (sheet entry and exit)
  - When `reducedMotion` (`AccessibilityInfo.isReduceMotionEnabled`) is `true`, collapse animated durations to `0ms` and disable skeleton shimmer or spring motion.

## Iconography and RTL Mirroring Rules

Icons come from `lucide-react-native` rendered through `Icon` (`src/shared/ui/icon.tsx`) at tokenized sizes: `sm: 16`, `md: 20`, `lg: 24`.

- **Mirror in RTL (`scaleX: -1`)**: directional navigation and flow icons (`ChevronLeft`, `ChevronRight`, `ArrowLeft`, `ArrowRight`, `ArrowUpRight`, `ExternalLink`, `SendHorizontal`, `Reply`).
- **Never mirror in RTL**: universal symbols, checkmarks, clocks, search, media, and status icons (`CheckCircle2`, `Search`, `Clock`, `Sparkles`, `AlertCircle`, `UploadCloud`, `FileText`, `Scissors`, `Trash2`, `Archive`).
- Decorative icons hide from assistive technology (`importantForAccessibility="no"`, `accessibilityElementsHidden`); standalone interactive icons must live inside `IconButton` with a localized `accessibilityLabel`.

## Document Ingestion State Badges

`StatusBadge` (`src/shared/ui/status-badge.tsx`) exhaustively maps every member of `DOCUMENT_INGESTION_STATES` from `@ai-companion/shared`:

| State | Ink / Soft fill | Lucide icon | Active indicator |
|---|---|---|---|
| `uploaded` | `statusInfo` / `statusInfoSoft` | `UploadCloud` | No |
| `queued` | `statusInfo` / `statusInfoSoft` | `Clock` | No |
| `extracting` | `statusInfo` / `statusInfoSoft` | `FileText` | Yes |
| `chunking` | `statusInfo` / `statusInfoSoft` | `Scissors` | Yes |
| `embedding` | `statusInfo` / `statusInfoSoft` | `Sparkles` | Yes |
| `indexed` | `statusSuccess` / `statusSuccessSoft` | `CheckCircle2` | No |
| `failed` | `statusDanger` / `statusDangerSoft` | `AlertCircle` | No |
| `deleting` | `statusWarning` / `statusWarningSoft` | `Trash2` | Yes |
| `deleted` | `statusNeutral` / `statusNeutralSoft` | `Archive` | No |

## Four Async Screen States (Plus Inline Offline Banner)

Every data backed screen handles four explicit states via `StateView` (`src/shared/ui/state-view.tsx`) without flashing empty states during initial fetches:
1. **Loading**: calm editorial skeleton or indicator with accessible busy state (respects `reducedMotion`).
2. **Empty**: clear localized heading, helpful explanation, and optional primary action to add the first source or space.
3. **Error**: calm danger tinted message explaining what failed and a `48dp` retry button.
4. **Content**: the primary screen layout.
5. **Inline `offline` banner** (non blocking): `statusWarningSoft` surface with `statusWarning` ink rendered above cached content when the device is offline so readers can still inspect already downloaded spaces and notes.
