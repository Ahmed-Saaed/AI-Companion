/**
 * WHY SaveBookmarkSheet IS REUSED ACROSS CHAT, CITATIONS, DOCUMENT CHUNKS, AND SAVED LIBRARY:
 * Every bookmark creation or note edit flows through one bilingual @expo/ui BottomSheet so
 * title/note limits, keyboard handling, and RTL mirroring stay consistent across all entry points.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import { useTheme } from '@/core/theme';
import { BottomSheet, Button, TextField } from '@/shared/ui';

export interface SaveBookmarkSheetProps {
  readonly isPresented: boolean;
  readonly mode: 'create' | 'edit';
  readonly initialTitle: string;
  readonly initialNote?: string | null;
  readonly isSubmitting?: boolean;
  readonly onDismiss: () => void;
  readonly onSubmit: (values: { readonly title: string; readonly userNote: string | null }) => void;
}

export function SaveBookmarkSheet({
  isPresented,
  mode,
  initialTitle,
  initialNote,
  isSubmitting = false,
  onDismiss,
  onSubmit,
}: SaveBookmarkSheetProps) {
  const { t } = useTranslation('saved');
  const { spacing } = useTheme();
  const [title, setTitle] = useState(initialTitle);
  const [note, setNote] = useState(initialNote ?? '');
  const [titleError, setTitleError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (isPresented) {
      setTitle(initialTitle);
      setNote(initialNote ?? '');
      setTitleError(undefined);
    }
  }, [isPresented, initialTitle, initialNote]);

  const handleSave = () => {
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0 || trimmedTitle.length > SYSTEM_LIMITS.maxSavedItemTitleLength) {
      setTitleError(t('sheet.titleRequired'));
      return;
    }
    const trimmedNote = note.trim();
    onSubmit({
      title: trimmedTitle,
      userNote: trimmedNote.length > 0 ? trimmedNote : null,
    });
  };

  return (
    <BottomSheet
      isPresented={isPresented}
      onDismiss={onDismiss}
      title={mode === 'create' ? t('sheet.createTitle') : t('sheet.editTitle')}
      testID="save-bookmark-sheet"
    >
      <View style={{ gap: spacing.md }}>
        <TextField
          label={t('sheet.titleLabel')}
          placeholder={t('sheet.titlePlaceholder')}
          value={title}
          onChangeText={(value) => {
            setTitle(value);
            if (titleError) {
              setTitleError(undefined);
            }
          }}
          errorText={titleError}
          maxLength={SYSTEM_LIMITS.maxSavedItemTitleLength}
          testID="bookmark-title-input"
        />

        <TextField
          label={t('sheet.noteLabel')}
          placeholder={t('sheet.notePlaceholder')}
          value={note}
          onChangeText={setNote}
          multiline
          numberOfLines={3}
          maxLength={SYSTEM_LIMITS.maxSavedItemNoteLength}
          testID="bookmark-note-input"
        />

        <View style={[styles.actionsRow, { gap: spacing.sm }]}>
          <View style={styles.actionFlex}>
            <Button
              variant="secondary"
              fullWidth
              label={t('actions.cancel')}
              onPress={onDismiss}
              disabled={isSubmitting}
              testID="bookmark-cancel-button"
            />
          </View>
          <View style={styles.actionFlex}>
            <Button
              variant="primary"
              fullWidth
              label={mode === 'create' ? t('actions.saveBookmark') : t('actions.save')}
              onPress={handleSave}
              loading={isSubmitting}
              testID="bookmark-submit-button"
            />
          </View>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionFlex: {
    flex: 1,
  },
});
