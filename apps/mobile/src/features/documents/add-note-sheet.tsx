import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { useTranslation } from 'react-i18next';
import { FilePlus2, PenLine } from 'lucide-react-native';
import { SYSTEM_LIMITS, type DocumentDto } from '@ai-companion/shared';
import {
  readStoredPushToken,
  requestAndGetExpoPushToken,
} from '@/core/notifications/book-notifications';
import { useTheme } from '@/core/theme';
import { useRegisterPushTokenMutation } from '@/features/account/account.api';
import { BottomSheet, Button, AppText, TextField } from '@/shared/ui';
import {
  clearQuickNoteDraft,
  readQuickNoteDraft,
  utf8ByteLength,
  writeQuickNoteDraft,
} from './quick-note-draft';
import { useNoteUpload, type UploadPhase } from './use-note-upload';

interface AddNoteSheetProps {
  readonly isPresented: boolean;
  readonly onDismiss: () => void;
  readonly userId: string;
  readonly spaceId: string;
  readonly onAccepted: (document: DocumentDto) => void;
}

type Mode = 'menu' | 'quick';

function phaseBusy(phase: UploadPhase): boolean {
  return (
    phase.kind === 'hashing' ||
    phase.kind === 'uploading' ||
    phase.kind === 'finalizing' ||
    phase.kind === 'saving'
  );
}

export function AddNoteSheet({
  isPresented,
  onDismiss,
  userId,
  spaceId,
  onAccepted,
}: AddNoteSheetProps) {
  const { t } = useTranslation('documents');
  const { spacing, colors, radius } = useTheme();
  const [mode, setMode] = useState<Mode>('menu');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const restoredForRef = useRef<string | null>(null);

  const handleAccepted = useCallback(
    (document: DocumentDto) => {
      clearQuickNoteDraft(userId, spaceId);
      setTitle('');
      setContent('');
      setMode('menu');
      onAccepted(document);
    },
    [onAccepted, spaceId, userId],
  );

  const [registerPushToken] = useRegisterPushTokenMutation();
  const promptedPushRef = useRef(false);

  const handleBookUploadStarted = useCallback(() => {
    if (promptedPushRef.current || readStoredPushToken()) {
      return;
    }
    promptedPushRef.current = true;
    void requestAndGetExpoPushToken().then((result) => {
      if (result.status === 'granted') {
        void registerPushToken({
          expoPushToken: result.token,
          platform: result.platform,
          bookNotificationsEnabled: true,
        }).catch(() => undefined);
      }
    });
  }, [registerPushToken]);

  const { phase, duplicate, uploadFile, cancelUpload, saveQuickNote, reset } = useNoteUpload(
    spaceId,
    handleAccepted,
    { onBookUploadStarted: handleBookUploadStarted },
  );

  // Restore the (userId, spaceId) scoped draft once per space when the sheet first opens.
  useEffect(() => {
    const scope = `${userId}:${spaceId}`;
    if (!isPresented || restoredForRef.current === scope) {
      return;
    }
    restoredForRef.current = scope;
    const draft = readQuickNoteDraft(userId, spaceId);
    if (draft) {
      setTitle(draft.title);
      setContent(draft.content);
      setDraftRestored(true);
    }
  }, [isPresented, spaceId, userId]);

  // Persist on every edit so backgrounding or a crash never loses typed text.
  useEffect(() => {
    if (restoredForRef.current === `${userId}:${spaceId}`) {
      writeQuickNoteDraft(userId, spaceId, { title, content });
    }
  }, [content, spaceId, title, userId]);

  // Native confirm dialog for DUPLICATE_DOCUMENT (both upload-url and finalize paths).
  useEffect(() => {
    if (!duplicate) {
      return;
    }
    Alert.alert(
      t('duplicate.title'),
      duplicate.name
        ? t('duplicate.body', { name: duplicate.name, status: duplicate.status })
        : t('duplicate.bodyUnknown'),
      [
        { text: t('duplicate.cancel'), style: 'cancel', onPress: duplicate.dismiss },
        { text: t('duplicate.confirm'), onPress: duplicate.confirm },
      ],
      { cancelable: false },
    );
  }, [duplicate, t]);

  const pickFile = async () => {
    reset();
    const result = await DocumentPicker.getDocumentAsync({
      type: '*/*',
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) {
      await uploadFile({ uri: asset.uri, name: asset.name });
    }
  };

  const contentBytes = utf8ByteLength(content);
  const busy = phaseBusy(phase);

  const submitQuickNote = async () => {
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0 || trimmedTitle.length > SYSTEM_LIMITS.maxQuickNoteTitleLength) {
      setValidationError(t('add.titleRequired'));
      return;
    }
    if (content.trim().length === 0) {
      setValidationError(t('add.contentRequired'));
      return;
    }
    if (contentBytes > SYSTEM_LIMITS.maxQuickNoteBytes) {
      setValidationError(t('add.contentTooLarge'));
      return;
    }
    setValidationError(null);
    await saveQuickNote(trimmedTitle, content);
  };

  const phaseLabel =
    phase.kind === 'hashing'
      ? t('add.hashing')
      : phase.kind === 'uploading'
        ? t('add.uploading', { percent: Math.round(phase.progress * 100) })
        : phase.kind === 'finalizing'
          ? t('add.finalizing')
          : phase.kind === 'saving'
            ? t('add.saving')
            : null;

  const errorText =
    validationError ??
    (phase.kind === 'error'
      ? phase.failureCode
        ? t(`failure.${phase.failureCode}`)
        : t(`errors.${phase.key}`)
      : null);

  return (
    <BottomSheet
      isPresented={isPresented}
      onDismiss={() => {
        if (!busy) {
          reset();
          setMode('menu');
          onDismiss();
        }
      }}
      title={t('add.title')}
      testID="add-note-sheet"
    >
      <View style={{ gap: spacing.md }}>
        {phaseLabel ? (
          <View style={{ gap: spacing.sm }} testID="upload-progress">
            <AppText variant="subhead" color="inkSecondary">
              {phaseLabel}
            </AppText>
            {phase.kind === 'uploading' ? (
              <View
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: Math.round(phase.progress * 100) }}
                style={[
                  styles.track,
                  { backgroundColor: colors.bgSubtle, borderRadius: radius.full },
                ]}
              >
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${Math.round(phase.progress * 100)}%`,
                      backgroundColor: colors.accentPrimary,
                      borderRadius: radius.full,
                    },
                  ]}
                />
              </View>
            ) : null}
            {phase.kind === 'uploading' ? (
              <Button
                variant="secondary"
                label={t('add.cancelUpload')}
                onPress={cancelUpload}
                testID="cancel-upload-button"
              />
            ) : null}
          </View>
        ) : mode === 'menu' ? (
          <View style={{ gap: spacing.sm }}>
            <Button
              variant="primary"
              fullWidth
              leadingIcon={FilePlus2}
              label={t('add.uploadFile')}
              onPress={() => void pickFile()}
              testID="add-note-upload-file"
            />
            <AppText variant="caption" color="inkSecondary">
              {t('add.uploadFileHint')}
            </AppText>
            <Button
              variant="secondary"
              fullWidth
              leadingIcon={PenLine}
              label={t('add.quickNote')}
              onPress={() => {
                reset();
                setMode('quick');
              }}
              testID="add-note-quick-note"
            />
          </View>
        ) : (
          <View style={{ gap: spacing.md }}>
            {draftRestored ? (
              <AppText variant="caption" color="inkSecondary">
                {t('add.draftRestored')}
              </AppText>
            ) : null}
            <TextField
              label={t('add.titleLabel')}
              placeholder={t('add.titlePlaceholder')}
              value={title}
              onChangeText={setTitle}
              maxLength={SYSTEM_LIMITS.maxQuickNoteTitleLength}
              testID="quick-note-title-input"
            />
            <TextField
              label={t('add.contentLabel')}
              placeholder={t('add.contentPlaceholder')}
              value={content}
              onChangeText={setContent}
              multiline
              helperText={t('add.byteCounter', {
                used: (contentBytes / 1024).toFixed(1),
                max: Math.round(SYSTEM_LIMITS.maxQuickNoteBytes / 1024),
              })}
              testID="quick-note-content-input"
            />
            <View style={[styles.actions, { gap: spacing.sm }]}>
              <Button variant="secondary" label={t('add.back')} onPress={() => setMode('menu')} />
              <Button
                variant="primary"
                label={t('add.save')}
                onPress={() => void submitQuickNote()}
                testID="quick-note-save-button"
              />
            </View>
          </View>
        )}

        {errorText ? (
          <AppText variant="subhead" color="statusDanger" testID="add-note-error">
            {errorText}
          </AppText>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  track: { height: 8, overflow: 'hidden', width: '100%' },
  fill: { height: 8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
});
