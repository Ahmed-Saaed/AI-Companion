# 0003. Adopt a calm editorial design system and live bilingual RTL UI foundation (Rationale)

## Context

AI Companion is a bilingual (English and Arabic) mobile personal knowledge and memory companion targeting Android first with iOS compatible Expo libraries. The product promise is a calm, trustworthy personal library where users read long books, inspect verifiable source citations, and review spaced repetition cards, not a generic noisy chat wrapper.

Without a shared design system and bilingual foundation before Slice 1 begins, every new screen (sign in, private spaces, document upload, streaming chat, citation sheets) will invent its own colors, font sizes, spacing, keyboard avoidance workarounds, and ad hoc right to left overrides. Retrofitting Arabic right to left layout, dynamic type scaling, dark mode, and keyboard frame tracking across dozens of screens later is slow and error prone.

At the same time, the mobile app runs on Expo SDK 58+ (React Native 0.88 New Architecture / Fabric) with Redux Toolkit, `expo-sqlite` already planned for local drafts, and `@expo/ui` already installed in `apps/mobile/package.json`. The foundation must feel refined and editorial, stay lightweight on Android mid range devices, and avoid adding unnecessary styling runtime overhead.

## Options considered

### Option 1: Minimal system fonts with built in React Native primitives only

Use system fonts (`Roboto` / `San Francisco` / system Arabic), React Native's built in `KeyboardAvoidingView`, `@expo/vector-icons`, and native `I18nManager.forceRTL` requiring a full app reload on language switch.

**Pros**:
- Zero added font bundle size and fewest native packages to configure.
- Native OS gestures mirror immediately after the forced restart.

**Cons**:
- Generic system typography loses the calm editorial personal library identity, especially for long Arabic and English reading.
- Built in `KeyboardAvoidingView` has well known layout jumps on Android devices with edge to edge navigation, which directly hurts the chat composer in Slice 1.
- Forcing an app restart on language switch creates a jarring UX during onboarding and bilingual testing.

### Option 2: Warm editorial `StyleSheet` token system, bundled English and Arabic fonts, live RTL mirroring, `expo-sqlite/kv-store`, `lucide-react-native`, `react-native-keyboard-controller`, and `@expo/ui` native controls

Build a single typed token module (`src/core/theme/`) using warm paper light and deep charcoal dark surfaces with Deep Forest Sage accents, bundled editorial fonts (`Newsreader`, `Inter`, `IBM Plex Sans Arabic`), live React Native `direction` mirroring synced with `I18nManager`, synchronous preference storage in `expo-sqlite/kv-store`, `i18next` local namespaces with Arabic six form plurals and Western digits, `lucide-react-native` icons with RTL mirroring, `react-native-keyboard-controller`, and `@expo/ui` for native platform controls (such as sheets, switches, and pickers).

**Pros**:
- Zero CSS runtime overhead (pure React Native `StyleSheet` + static tokens) while delivering a distinct editorial reading aesthetic in both English and Arabic.
- Reuses `expo-sqlite` from Spec 0001 for synchronous startup hydration with zero theme or language flash.
- Smooth native keyboard frame tracking prepares the foundation cleanly for Slice 1 forms and streaming chat.
- Instant live EN/AR layout mirroring makes bilingual usage and Maestro E2E verification fast and smooth.

**Cons**:
- Adds `~1.2 MB` to `2.0 MB` of static font assets to the binary and requires an Expo Development Build for `react-native-keyboard-controller`.
- Requires strict discipline around logical style properties (`marginStart`/`paddingEnd`) and `mirrorInRtl` icon rules so nothing breaks when flipped live.

### Option 3: Utility CSS framework (NativeWind) or pure `@expo/ui` native components everywhere

Either introduce NativeWind (Tailwind CSS runtime compiler for React Native) for styling, or build every screen and card exclusively out of `@expo/ui` Jetpack Compose and SwiftUI primitives.

**Pros**:
- NativeWind offers fast utility class authoring for web developers; pure `@expo/ui` mirrors OS settings apps closely.

**Cons**:
- NativeWind adds a Metro/Babel build pipeline layer and conflicts with the `StyleSheet` token decision already settled in Spec 0001.
- Pure `@expo/ui` is designed for native controls (sheets, switches, pickers, grouped settings lists), not custom editorial reading surfaces, inline citation pills, or streaming chat bubbles.

## Rationale

Option 2 aligns directly with the forces in Context and Spec 0001. Spec 0001 already chose Expo Development Builds, React Native `StyleSheet` semantic tokens, `i18next` with `expo-localization`, and `expo-sqlite`. Reusing `expo-sqlite/kv-store` avoids adding a second local storage native module (`MMKV`) while still giving synchronous startup reads so the splash screen never flashes the wrong theme or language.

Pairing `Newsreader` (English display serif), `Inter` (clean UI sans), and `IBM Plex Sans Arabic` (highly legible Arabic editorial typeface designed for screen reading) gives the app a calm library feel that system fonts alone do not achieve, while keeping static per weight `fontFamily` names prevents iOS font synthesis bugs. Using Western numerals (`0-9`) with `ar-EG-u-nu-latn` dates matches modern Arabic technical and reading apps and keeps page numbers, citations, and quota meters immediately scannable alongside English book titles.

Finally, adopting `react-native-keyboard-controller` in Foundation 4 rather than deferring it to Slice 1 prevents rewriting `Screen` and form layouts twice, and reserving `@expo/ui` for native platform controls (sheets, switches, pickers) while keeping custom editorial surfaces in `StyleSheet` gives the best balance of native feel and reading craft.

## Design token specification baseline (feeds `docs/ux/design.md`)

This baseline records the exact token values decided in the design conversation so `/develop` can author `docs/ux/design.md` and `src/core/theme/` without inventing values.

### Color palette (WCAG AA verified targets)

| Semantic token | Light (Warm Paper) | Dark (Deep Charcoal) | Role |
|---|---|---|---|
| `bgCanvas` | `#F7F4EE` | `#141619` | Primary app background |
| `bgSurface` | `#FFFFFF` | `#1C1F24` | Cards, sheets, elevated containers |
| `bgSubtle` | `#EFEAE0` | `#252930` | Input fills, muted pills, secondary chips |
| `borderHairline` | `#E5DFD3` | `#2E333C` | Dividers, card outlines |
| `borderStrong` | `#8A8175` | `#6E7785` | Focused inputs, active secondary outlines (`>= 3:1` on `bgCanvas` and `bgSurface`) |
| `inkPrimary` | `#1E242B` | `#F1EFEA` | Primary headings and body copy |
| `inkSecondary` | `#4A5562` | `#A7B0BC` | Subtitles, metadata, timestamps |
| `inkMuted` | `#596370` | `#8E98A6` | Placeholders, muted captions (`>= 4.5:1` on `bgSubtle`, `bgCanvas`, and `bgSurface`) |
| `accentPrimary` | `#2F5D50` | `#6BA895` | Primary buttons, active highlights, citation accents (Deep Forest Sage) |
| `accentOnPrimary` | `#FFFFFF` | `#0F1A17` | Text and icons placed on `accentPrimary` |
| `accentSoft` | `#E3EFEA` | `#1E332D` | Citation pill background, selected chip fill |
| `statusInfo` | `#2B5B84` | `#74A9D8` | `uploaded`, `queued`, `extracting`, `chunking`, `embedding` ink |
| `statusInfoSoft` | `#E6EFF7` | `#1A2B3B` | Info badge and banner surface fill |
| `statusSuccess` | `#26664B` | `#63B38E` | `indexed` ink |
| `statusSuccessSoft` | `#E4F1EA` | `#182E24` | Success badge surface fill |
| `statusWarning` | `#8F5A12` | `#E0A44E` | `deleting`, offline banner, quota near limit ink |
| `statusWarningSoft` | `#F7EFE1` | `#332615` | Warning badge and inline offline banner surface fill |
| `statusDanger` | `#A83232` | `#E57373` | `failed`, destructive actions, form validation errors ink |
| `statusDangerSoft` | `#F9E8E8` | `#381E20` | Error badge and error banner surface fill |
| `statusNeutral` | `#5C6570` | `#8D96A3` | `deleted`, archived items ink |
| `statusNeutralSoft` | `#ECEAE5` | `#272B33` | Neutral badge surface fill |

### Typography ramp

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

### Spacing, icon sizes, radius, shadows, and motion

- **Spacing (`4pt` grid)**: `xxs: 2`, `xs: 4`, `sm: 8`, `ms: 12`, `md: 16`, `lg: 24`, `xl: 32`, `xxl: 48`. Screen edge horizontal padding defaults to `spacing.md` (`16`).
- **Icon sizes**: `sm: 16`, `md: 20`, `lg: 24` (`lucide-react-native` component refs). Directional icons that set `mirrorInRtl` (`scaleX: -1` in RTL): `ChevronLeft`, `ChevronRight`, `ArrowLeft`, `ArrowRight`, `ArrowUpRight`, `ExternalLink`, `SendHorizontal`, `Reply`. Non directional icons never mirror (`CheckCircle2`, `Search`, `Clock`, `Sparkles`, `AlertCircle`, `UploadCloud`, `FileText`, `Scissors`, `Trash2`, `Archive`).
- **Radius** (paired with `borderCurve: 'continuous'` on all non capsule shapes): `sm: 8`, `md: 12`, `lg: 16`, `xl: 20`, `full: 9999`.
- **Shadows (`boxShadow`)**: `none: 'none'`, `card: '0 1px 2px rgba(20, 22, 25, 0.06)'`, `raised: '0 4px 12px rgba(20, 22, 25, 0.10)'`, `overlay: '0 8px 24px rgba(20, 22, 25, 0.18)'` (with dark mode favoring hairline borders over heavy drop shadows).
- **Motion**: `fast: 150` ms (press and toggle feedback), `base: 240` ms (fade and layout transitions), `slow: 360` ms (sheet enter and exit); all animated durations collapse to `0` ms when `reducedMotion` is enabled.

### Exhaustive `DOCUMENT_INGESTION_STATES` badge mapping

| State | Ink / Soft fill tokens | Icon (Lucide) | Spinner / active indicator |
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
