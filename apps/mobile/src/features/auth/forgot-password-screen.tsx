import React, { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { authClient } from '@/core/auth/auth-client';
import { mapAuthErrorToTranslationKey } from '@/core/auth/auth-error-mapper';
import { useTheme } from '@/core/theme';
import { AppText, Button, TextField } from '@/shared/ui';
import { AuthShell } from './auth-shell';

export function ForgotPasswordScreen() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const { spacing } = useTheme();

  const [email, setEmail] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorText(t('errors.emailRequired'));
      return;
    }

    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await authClient.requestPasswordReset({
        email: trimmedEmail,
        redirectTo: 'ai-companion://reset-password',
      });

      if (result.error) {
        const key = mapAuthErrorToTranslationKey(result.error.code, result.error.status);
        setErrorText(t(key));
        return;
      }

      setSent(true);
    } catch {
      setErrorText(t('errors.networkError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={t('forgotPassword.title')}
      subtitle={t('forgotPassword.subtitle')}
      testID="forgot-password-screen"
      footer={
        <Button
          variant="ghost"
          fullWidth
          label={t('forgotPassword.backToSignIn')}
          onPress={() => router.replace('/(auth)/sign-in')}
          testID="forgot-back-to-sign-in"
        />
      }
    >
      {sent ? (
        <View style={{ gap: spacing.sm }} testID="forgot-password-sent-state">
          <AppText variant="sectionTitle" color="statusSuccess">
            {t('forgotPassword.sentTitle')}
          </AppText>
          <AppText variant="body" color="inkSecondary">
            {t('forgotPassword.sentBody')}
          </AppText>
        </View>
      ) : (
        <>
          <TextField
            label={t('forgotPassword.emailLabel')}
            placeholder={t('forgotPassword.emailPlaceholder')}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            inputDirection="ltr"
            errorText={errorText ?? undefined}
            testID="forgot-email-input"
          />

          <Button
            variant="primary"
            fullWidth
            loading={submitting}
            label={submitting ? t('forgotPassword.submitting') : t('forgotPassword.submit')}
            onPress={() => void handleSubmit()}
            testID="forgot-submit-button"
          />
        </>
      )}
    </AuthShell>
  );
}
