import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import { authClient } from '@/core/auth/auth-client';
import { mapAuthErrorToTranslationKey } from '@/core/auth/auth-error-mapper';
import { clearAuthNotice, setAuthStatus } from '@/core/store/auth.slice';
import { useAppDispatch } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { AppText, Button, TextField } from '@/shared/ui';
import { AuthShell } from './auth-shell';

export function SignUpScreen() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { spacing } = useTheme();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (trimmedName.length === 0 || trimmedName.length > SYSTEM_LIMITS.maxUserNameLength) {
      setErrorText(t('errors.nameRequired'));
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorText(t('errors.emailRequired'));
      return;
    }
    if (password.length < SYSTEM_LIMITS.minPasswordLength) {
      setErrorText(t('errors.passwordTooShort'));
      return;
    }
    if (password.length > SYSTEM_LIMITS.maxPasswordLength) {
      setErrorText(t('errors.passwordTooLong'));
      return;
    }

    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await authClient.signUp.email({
        name: trimmedName,
        email: trimmedEmail,
        password,
      });

      if (result.error) {
        const key = mapAuthErrorToTranslationKey(result.error.code, result.error.status);
        setErrorText(t(key));
        return;
      }

      dispatch(clearAuthNotice());
      dispatch(setAuthStatus('authenticated'));
      router.replace('/(app)');
    } catch {
      setErrorText(t('errors.networkError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={t('signUp.title')}
      subtitle={t('signUp.subtitle')}
      testID="sign-up-screen"
      footer={
        <View style={[styles.footerRow, { gap: spacing.xs }]}>
          <AppText variant="subhead" color="inkSecondary">
            {t('signUp.hasAccount')}
          </AppText>
          <Button
            variant="ghost"
            size="sm"
            label={t('signUp.signInLink')}
            onPress={() => router.replace('/(auth)/sign-in')}
            testID="go-to-sign-in-button"
          />
        </View>
      }
    >
      <TextField
        label={t('signUp.nameLabel')}
        placeholder={t('signUp.namePlaceholder')}
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
        autoComplete="name"
        maxLength={SYSTEM_LIMITS.maxUserNameLength}
        testID="sign-up-name-input"
      />

      <TextField
        label={t('signUp.emailLabel')}
        placeholder={t('signUp.emailPlaceholder')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        inputDirection="ltr"
        testID="sign-up-email-input"
      />

      <TextField
        label={t('signUp.passwordLabel')}
        placeholder={t('signUp.passwordPlaceholder')}
        helperText={t('signUp.passwordHelper')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        inputDirection="ltr"
        errorText={errorText ?? undefined}
        testID="sign-up-password-input"
      />

      <Button
        variant="primary"
        fullWidth
        loading={submitting}
        label={submitting ? t('signUp.submitting') : t('signUp.submit')}
        onPress={() => void handleSubmit()}
        testID="sign-up-submit-button"
      />
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
});
