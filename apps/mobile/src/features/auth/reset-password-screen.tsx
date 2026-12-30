import React, { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import { authClient } from '@/core/auth/auth-client';
import { mapAuthErrorToTranslationKey } from '@/core/auth/auth-error-mapper';
import { setAuthNotice } from '@/core/store/auth.slice';
import { useAppDispatch } from '@/core/store/hooks';
import { Button, TextField } from '@/shared/ui';
import { AuthShell } from './auth-shell';

export function ResetPasswordScreen() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const params = useLocalSearchParams<{ token?: string }>();
  const token = typeof params.token === 'string' ? params.token.trim() : '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorText, setErrorText] = useState<string | null>(
    token.length === 0 ? t('resetPassword.missingToken') : null,
  );
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (token.length === 0) {
      setErrorText(t('resetPassword.missingToken'));
      return;
    }
    if (newPassword.length < SYSTEM_LIMITS.minPasswordLength) {
      setErrorText(t('errors.passwordTooShort'));
      return;
    }
    if (newPassword.length > SYSTEM_LIMITS.maxPasswordLength) {
      setErrorText(t('errors.passwordTooLong'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorText(t('resetPassword.passwordMismatch'));
      return;
    }

    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await authClient.resetPassword({
        token,
        newPassword,
      });

      if (result.error) {
        const key = mapAuthErrorToTranslationKey(result.error.code, result.error.status);
        setErrorText(t(key));
        return;
      }

      dispatch(setAuthNotice('passwordResetSuccess'));
      router.replace('/(auth)/sign-in');
    } catch {
      setErrorText(t('errors.networkError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={t('resetPassword.title')}
      subtitle={t('resetPassword.subtitle')}
      testID="reset-password-screen"
      footer={
        <Button
          variant="ghost"
          fullWidth
          label={t('resetPassword.backToSignIn')}
          onPress={() => router.replace('/(auth)/sign-in')}
        />
      }
    >
      <TextField
        label={t('resetPassword.newPasswordLabel')}
        helperText={t('resetPassword.newPasswordHelper')}
        value={newPassword}
        onChangeText={setNewPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        inputDirection="ltr"
        testID="reset-new-password-input"
      />

      <TextField
        label={t('resetPassword.confirmPasswordLabel')}
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        inputDirection="ltr"
        errorText={errorText ?? undefined}
        testID="reset-confirm-password-input"
      />

      <Button
        variant="primary"
        fullWidth
        disabled={token.length === 0}
        loading={submitting}
        label={submitting ? t('resetPassword.submitting') : t('resetPassword.submit')}
        onPress={() => void handleSubmit()}
        testID="reset-submit-button"
      />
    </AuthShell>
  );
}
