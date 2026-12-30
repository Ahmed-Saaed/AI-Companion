import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { authClient } from '@/core/auth/auth-client';
import { mapAuthErrorToTranslationKey } from '@/core/auth/auth-error-mapper';
import { clearAuthNotice, setAuthStatus } from '@/core/store/auth.slice';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { AppText, Button, TextField } from '@/shared/ui';
import { AuthShell } from './auth-shell';

export function SignInScreen() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const noticeKey = useAppSelector((state) => state.auth.noticeKey);
  const { spacing } = useTheme();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const noticeMessage =
    noticeKey === 'sessionExpired'
      ? t('notices.sessionExpired')
      : noticeKey === 'accountDeleting'
        ? t('notices.accountDeleting')
        : noticeKey === 'passwordResetSuccess'
          ? t('notices.passwordResetSuccess')
          : null;

  const handleSubmit = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorText(t('errors.emailRequired'));
      return;
    }
    if (password.length === 0) {
      setErrorText(t('errors.invalidCredentials'));
      return;
    }

    setErrorText(null);
    setSubmitting(true);
    try {
      const result = await authClient.signIn.email({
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
      title={t('signIn.title')}
      subtitle={t('signIn.subtitle')}
      noticeMessage={noticeMessage}
      noticeTone={noticeKey === 'passwordResetSuccess' ? 'success' : 'warning'}
      testID="sign-in-screen"
      footer={
        <View style={[styles.footerRow, { gap: spacing.xs }]}>
          <AppText variant="subhead" color="inkSecondary">
            {t('signIn.noAccount')}
          </AppText>
          <Button
            variant="ghost"
            size="sm"
            label={t('signIn.createAccountLink')}
            onPress={() => router.push('/(auth)/sign-up')}
            testID="go-to-sign-up-button"
          />
        </View>
      }
    >
      <TextField
        label={t('signIn.emailLabel')}
        placeholder={t('signIn.emailPlaceholder')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        inputDirection="ltr"
        testID="sign-in-email-input"
      />

      <TextField
        label={t('signIn.passwordLabel')}
        placeholder={t('signIn.passwordPlaceholder')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="password"
        inputDirection="ltr"
        errorText={errorText ?? undefined}
        testID="sign-in-password-input"
      />

      <View style={styles.forgotRow}>
        <Button
          variant="ghost"
          size="sm"
          label={t('signIn.forgotLink')}
          onPress={() => router.push('/(auth)/forgot-password')}
          testID="forgot-password-link"
        />
      </View>

      <Button
        variant="primary"
        fullWidth
        loading={submitting}
        label={submitting ? t('signIn.submitting') : t('signIn.submit')}
        onPress={() => void handleSubmit()}
        testID="sign-in-submit-button"
      />
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  forgotRow: {
    alignItems: 'flex-end',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
});
