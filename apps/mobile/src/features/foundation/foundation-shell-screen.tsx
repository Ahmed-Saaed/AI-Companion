/**
 * WHY THIS FOUNDATION SCREEN IS THE BILINGUAL DESIGN SYSTEM SHOWCASE:
 * Per Spec 0003 (AC-9), this screen exercises every Foundation 4 primitive end to end:
 * live light/dark/system theme switching, live English LTR <-> Arabic RTL mirroring,
 * semantic color tokens, editorial typography with mixed-script BiDi isolation and
 * Arabic 6-form plurals, all 9 DOCUMENT_INGESTION_STATES badges, CitationChip opening a
 * native @expo/ui BottomSheet, all 4 StateView modes plus non-blocking offline banner,
 * and a keyboard-aware form with focus advancement and sticky submit footer.
 */
import React, { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  DOCUMENT_INGESTION_STATES,
  EMBEDDING_VECTOR_DIMENSIONS,
  SYSTEM_LIMITS,
} from '@ai-companion/shared';
import { ChevronRight, Globe, RefreshCw, Sparkles, WifiOff } from 'lucide-react-native';
import { useGetApiReadinessQuery } from '@/core/api/base-api';
import { formatDate, formatNumber, isolateBidi, setAppLanguage } from '@/core/i18n';
import { THEME_MODES, writeThemeMode, type ThemeMode } from '@/core/storage/preferences-store';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { setThemeMode } from '@/core/store/ui-preferences.slice';
import { useTheme, type SemanticColorPalette } from '@/core/theme';
import {
  AppHeader,
  AppText,
  BottomSheet,
  Button,
  CitationChip,
  Divider,
  Icon,
  Screen,
  StateView,
  StatusBadge,
  Surface,
  TextField,
  type TextFieldRef,
} from '@/shared/ui';

type AsyncPreviewMode = 'content' | 'loading' | 'empty' | 'error';

const SWATCH_TOKENS: ReadonlyArray<{
  readonly key: keyof SemanticColorPalette;
  readonly label: string;
}> = [
  { key: 'bgCanvas', label: 'bgCanvas' },
  { key: 'bgSurface', label: 'bgSurface' },
  { key: 'bgSubtle', label: 'bgSubtle' },
  { key: 'accentPrimary', label: 'accentPrimary' },
  { key: 'accentSoft', label: 'accentSoft' },
  { key: 'statusInfo', label: 'statusInfo' },
  { key: 'statusSuccess', label: 'statusSuccess' },
  { key: 'statusWarning', label: 'statusWarning' },
  { key: 'statusDanger', label: 'statusDanger' },
];

const PLURAL_SAMPLES = [0, 1, 2, 5, 15, 100] as const;

export function FoundationShellScreen() {
  const dispatch = useAppDispatch();
  const { language, themeMode } = useAppSelector((state) => state.uiPreferences);
  const { colors, spacing, radius, direction, fontsLoaded, reducedMotion } = useTheme();
  const { t } = useTranslation('showcase');
  const { t: tCommon } = useTranslation('common');
  const { t: tNav } = useTranslation('navigation');
  const { data: readiness, isFetching, isError, refetch } = useGetApiReadinessQuery();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedCitation, setSelectedCitation] = useState<{
    readonly title: string;
    readonly page: number;
  }>({
    title: 'Designing Data-Intensive Applications.pdf',
    page: 42,
  });
  const [asyncMode, setAsyncMode] = useState<AsyncPreviewMode>('content');
  const [showOfflineBanner, setShowOfflineBanner] = useState(false);

  const [noteTitle, setNoteTitle] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteError, setNoteError] = useState<string | undefined>(undefined);
  const [savedNotice, setSavedNotice] = useState<string | undefined>(undefined);

  const apiKeyRef = useRef<TextFieldRef | null>(null);
  const noteBodyRef = useRef<TextFieldRef | null>(null);

  const handleToggleLanguage = () => {
    const next = language === 'en' ? 'ar' : 'en';
    void setAppLanguage(next, { dispatch });
  };

  const handleSelectTheme = (nextMode: ThemeMode) => {
    writeThemeMode(nextMode);
    dispatch(setThemeMode(nextMode));
  };

  const handleOpenCitation = (title: string, page: number) => {
    setSelectedCitation({ title, page });
    setSheetOpen(true);
  };

  const handleSubmitForm = () => {
    if (noteBody.trim().length < 3) {
      setNoteError(t('form.noteBodyError'));
      setSavedNotice(undefined);
      return;
    }
    setNoteError(undefined);
    setSavedNotice(
      t('form.savedConfirmation', {
        title: noteTitle.trim() || t('form.noteTitlePlaceholder'),
      }),
    );
  };

  const sampleDate = formatDate(new Date('2026-12-29T12:00:00Z'), 'medium', language);
  const mixedTitle =
    language === 'ar'
      ? isolateBidi(t('typography.mixedEnglishBookTitle'), 'ltr')
      : isolateBidi(t('typography.mixedArabicBookTitle'), 'rtl');

  return (
    <>
      <Screen
        testID="design-system-showcase-screen"
        scrollable
        offlineBanner={showOfflineBanner}
        header={
          <AppHeader
            title={tNav('headers.showcase')}
            subtitle={t('eyebrow')}
            trailing={
              <Button
                testID="header-language-toggle"
                label={
                  language === 'en'
                    ? tCommon('actions.switchToArabic')
                    : tCommon('actions.switchToEnglish')
                }
                variant="secondary"
                size="sm"
                leadingIcon={Globe}
                onPress={handleToggleLanguage}
              />
            }
          />
        }
        footer={
          <Button
            testID="showcase-submit-note-button"
            label={tCommon('actions.submit')}
            variant="primary"
            fullWidth
            trailingIcon={ChevronRight}
            onPress={handleSubmitForm}
          />
        }
      >
        <View style={{ gap: spacing.xs }}>
          <AppText variant="displayTitle" color="inkPrimary">
            {t('title')}
          </AppText>
          <AppText variant="body" color="inkSecondary">
            {t('subtitle')}
          </AppText>
        </View>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.controls')}
          </AppText>

          <View style={[styles.wrapRow, { gap: spacing.sm }]}>
            {THEME_MODES.map((option) => (
              <Button
                key={option}
                testID={`theme-mode-${option}`}
                label={tCommon(`theme.${option}`)}
                variant={themeMode === option ? 'primary' : 'secondary'}
                size="sm"
                onPress={() => handleSelectTheme(option)}
              />
            ))}
          </View>

          <Divider />

          <View style={[styles.metaRow, { gap: spacing.sm }]}>
            <AppText variant="caption" color="inkSecondary">
              {t('controls.directionBadge', { dir: direction.toUpperCase() })}
            </AppText>
            <AppText variant="caption" color="inkSecondary">
              {fontsLoaded ? t('controls.fontStateLoaded') : t('controls.fontStateFallback')}
            </AppText>
            <AppText variant="caption" color="inkSecondary">
              {reducedMotion ? t('controls.reducedMotionOn') : t('controls.reducedMotionOff')}
            </AppText>
          </View>
        </Surface>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.tokens')}
          </AppText>
          <View style={[styles.swatchGrid, { gap: spacing.sm }]}>
            {SWATCH_TOKENS.map((item) => (
              <View
                key={item.key}
                style={[
                  styles.swatchItem,
                  {
                    backgroundColor: colors.bgSubtle,
                    borderColor: colors.borderHairline,
                    borderRadius: radius.sm,
                    borderCurve: 'continuous',
                    padding: spacing.sm,
                    gap: spacing.xs,
                  },
                ]}
              >
                <View
                  style={[
                    styles.swatchChip,
                    {
                      backgroundColor: colors[item.key],
                      borderColor: colors.borderHairline,
                      borderRadius: radius.sm,
                      borderCurve: 'continuous',
                    },
                  ]}
                />
                <AppText variant="caption" color="inkPrimary" script="en">
                  {item.label}
                </AppText>
                <AppText variant="caption" color="inkMuted" script="en">
                  {colors[item.key]}
                </AppText>
              </View>
            ))}
          </View>
        </Surface>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.typography')}
          </AppText>
          <AppText variant="label" color="inkSecondary">
            {t('typography.mixedSampleLabel')}
          </AppText>
          <AppText variant="body" color="inkPrimary">
            {t('typography.mixedSampleText', {
              title: mixedTitle,
              date: sampleDate,
            })}
          </AppText>

          <Divider />

          <AppText variant="label" color="inkSecondary">
            {t('typography.pluralPreviewLabel')}
          </AppText>
          <View style={[styles.wrapRow, { gap: spacing.sm }]}>
            {PLURAL_SAMPLES.map((count) => (
              <Surface key={count} variant="subtle" padding="sm" radiusToken="sm">
                <AppText variant="caption" color="inkPrimary">
                  {tCommon('counts.pages', { count, formattedCount: formatNumber(count) })}
                </AppText>
              </Surface>
            ))}
          </View>
        </Surface>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.badges')}
          </AppText>
          <View style={[styles.wrapRow, { gap: spacing.sm }]}>
            {DOCUMENT_INGESTION_STATES.map((state) => (
              <StatusBadge key={state} state={state} testID={`status-badge-${state}`} />
            ))}
          </View>
        </Surface>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.citations')}
          </AppText>
          <AppText variant="subhead" color="inkSecondary">
            {t('citations.description')}
          </AppText>
          <CitationChip
            testID="citation-chip-en"
            indexLabel="1"
            documentTitle="Designing Data-Intensive Applications.pdf"
            pageNumber={42}
            onPress={() => handleOpenCitation('Designing Data-Intensive Applications.pdf', 42)}
          />
          <CitationChip
            testID="citation-chip-ar"
            indexLabel="2"
            documentTitle="مقدمة ابن خلدون"
            pageNumber={118}
            onPress={() => handleOpenCitation('مقدمة ابن خلدون', 118)}
          />
        </Surface>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <AppText variant="sectionTitle" color="inkPrimary" style={styles.flex}>
              {t('sections.asyncStates')}
            </AppText>
            <Button
              testID="toggle-offline-banner"
              label={t('asyncStates.toggleOffline')}
              variant={showOfflineBanner ? 'primary' : 'secondary'}
              size="sm"
              leadingIcon={WifiOff}
              onPress={() => setShowOfflineBanner((prev) => !prev)}
            />
          </View>

          <View style={[styles.wrapRow, { gap: spacing.sm }]}>
            {(
              [
                ['content', t('asyncStates.modeContent')],
                ['loading', t('asyncStates.modeLoading')],
                ['empty', t('asyncStates.modeEmpty')],
                ['error', t('asyncStates.modeError')],
              ] as const
            ).map(([modeKey, label]) => (
              <Button
                key={modeKey}
                testID={`async-mode-${modeKey}`}
                label={label}
                variant={asyncMode === modeKey ? 'primary' : 'secondary'}
                size="sm"
                onPress={() => setAsyncMode(modeKey)}
              />
            ))}
          </View>

          {asyncMode === 'content' ? (
            <Surface variant="subtle" padding="ms" radiusToken="md" style={{ gap: spacing.xs }}>
              <View style={[styles.inlineRow, { gap: spacing.sm }]}>
                <Icon icon={Sparkles} size="sm" color="accentPrimary" />
                <AppText variant="subhead" color="inkPrimary" style={styles.flex}>
                  {t('asyncStates.contentReady')}
                </AppText>
              </View>
            </Surface>
          ) : (
            <StateView
              mode={asyncMode}
              onAction={asyncMode === 'error' ? () => setAsyncMode('content') : undefined}
            />
          )}
        </Surface>

        <Surface variant="card" style={{ gap: spacing.ms }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.keyboardForm')}
          </AppText>

          <TextField
            testID="showcase-note-title-input"
            label={t('form.noteTitleLabel')}
            placeholder={t('form.noteTitlePlaceholder')}
            helperText={t('form.noteTitleHelper')}
            value={noteTitle}
            onChangeText={setNoteTitle}
            returnKeyType="next"
            onSubmitEditing={() => apiKeyRef.current?.focus()}
          />

          <TextField
            testID="showcase-api-key-input"
            inputRef={apiKeyRef}
            label={t('form.apiKeyLabel')}
            placeholder={t('form.apiKeyPlaceholder')}
            helperText={t('form.apiKeyHelper')}
            inputDirection="ltr"
            autoCapitalize="none"
            autoCorrect={false}
            value={apiKey}
            onChangeText={setApiKey}
            returnKeyType="next"
            onSubmitEditing={() => noteBodyRef.current?.focus()}
          />

          <TextField
            testID="showcase-note-body-input"
            inputRef={noteBodyRef}
            label={t('form.noteBodyLabel')}
            placeholder={t('form.noteBodyPlaceholder')}
            errorText={noteError}
            multiline
            value={noteBody}
            onChangeText={(text) => {
              setNoteBody(text);
              if (noteError) {
                setNoteError(undefined);
              }
            }}
          />

          {savedNotice ? (
            <AppText variant="caption" color="statusSuccess" accessibilityLiveRegion="polite">
              {savedNotice}
            </AppText>
          ) : null}
        </Surface>

        <Surface variant="subtle" style={{ gap: spacing.sm }}>
          <AppText variant="sectionTitle" color="inkPrimary">
            {t('sections.backend')}
          </AppText>
          <AppText variant="subhead" color="inkSecondary">
            {isFetching
              ? t('backend.checking')
              : isError || !readiness
                ? t('backend.offline')
                : t('backend.ready', {
                    status: readiness.status,
                    mode: readiness.adapterMode,
                    ports: formatNumber(Object.keys(readiness.checks).length),
                  })}
          </AppText>
          <AppText variant="caption" color="inkMuted">
            {t('backend.contractsSummary', {
              dims: formatNumber(EMBEDDING_VECTOR_DIMENSIONS),
              states: formatNumber(DOCUMENT_INGESTION_STATES.length),
              maxMb: formatNumber(SYSTEM_LIMITS.maxFileBytes / (1024 * 1024)),
              maxPages: formatNumber(SYSTEM_LIMITS.maxBookPages),
            })}
          </AppText>
          <Button
            label={tCommon('actions.retry')}
            variant="secondary"
            size="sm"
            leadingIcon={RefreshCw}
            onPress={() => void refetch()}
          />
        </Surface>
      </Screen>

      <BottomSheet
        testID="citation-preview-sheet"
        isPresented={sheetOpen}
        onDismiss={() => setSheetOpen(false)}
        title={t('citations.sheetTitle')}
      >
        <AppText variant="label" color="accentPrimary">
          {t('citations.sheetSourceMeta', {
            title: isolateBidi(selectedCitation.title),
            page: tCommon('citation.pageShort', {
              page: formatNumber(selectedCitation.page),
            }),
          })}
        </AppText>
        <Surface variant="subtle" padding="ms" radiusToken="md">
          <AppText variant="body" color="inkPrimary">
            {t('citations.sheetExcerpt')}
          </AppText>
        </Surface>
        <Button
          label={tCommon('actions.close')}
          variant="primary"
          fullWidth
          onPress={() => setSheetOpen(false)}
        />
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  swatchItem: {
    width: '30%',
    minWidth: 96,
    flexGrow: 1,
    borderWidth: StyleSheet.hairlineWidth,
  },
  swatchChip: {
    height: 28,
    width: '100%',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
