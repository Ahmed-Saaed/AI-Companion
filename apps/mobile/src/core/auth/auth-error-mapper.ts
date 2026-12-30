/**
 * WHY BETTER AUTH AND API ERROR CODES MAP TO LOCALIZED i18n KEYS:
 * Raw English server errors must never render directly in an Arabic RTL interface or leak
 * internal transport details. Mapping known Better Auth and ApiErrorEnvelope codes to
 * stable auth:errors.* keys keeps copy clear, calm, and bilingual.
 */
export type AuthErrorTranslationKey =
  | 'errors.invalidCredentials'
  | 'errors.emailAlreadyExists'
  | 'errors.passwordTooShort'
  | 'errors.passwordTooLong'
  | 'errors.invalidResetToken'
  | 'errors.rateLimited'
  | 'errors.serviceUnavailable'
  | 'errors.accountDeleting'
  | 'errors.networkError'
  | 'errors.generic';

export function mapAuthErrorToTranslationKey(
  errorCode?: string | null,
  status?: number,
): AuthErrorTranslationKey {
  const normalized = errorCode?.trim().toUpperCase();

  switch (normalized) {
    case 'INVALID_EMAIL_OR_PASSWORD':
    case 'INVALID_CREDENTIALS':
    case 'UNAUTHORIZED':
      return 'errors.invalidCredentials';
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      return 'errors.emailAlreadyExists';
    case 'PASSWORD_TOO_SHORT':
      return 'errors.passwordTooShort';
    case 'PASSWORD_TOO_LONG':
      return 'errors.passwordTooLong';
    case 'INVALID_TOKEN':
    case 'TOKEN_EXPIRED':
      return 'errors.invalidResetToken';
    case 'TOO_MANY_REQUESTS':
    case 'RATE_LIMITED':
      return 'errors.rateLimited';
    case 'SERVICE_UNAVAILABLE':
    case 'DATABASE_UNAVAILABLE':
      return 'errors.serviceUnavailable';
    case 'ACCOUNT_DELETING':
      return 'errors.accountDeleting';
    default:
      break;
  }

  if (status === 401) {
    return 'errors.invalidCredentials';
  }
  if (status === 422) {
    return 'errors.emailAlreadyExists';
  }
  if (status === 429) {
    return 'errors.rateLimited';
  }
  if (status === 503) {
    return 'errors.serviceUnavailable';
  }
  if (status === 0) {
    return 'errors.networkError';
  }

  return 'errors.generic';
}
