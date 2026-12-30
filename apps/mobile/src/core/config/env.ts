/**
 * WHY NEVER PUT PROVIDER API KEYS IN EXPO_PUBLIC_* VARIABLES:
 * Every EXPO_PUBLIC_* variable is embedded in plaintext inside the shipped Android bundle.
 * Only non-secret configuration such as our NestJS API base URL belongs here; managed AI
 * credentials live strictly on apps/api, and user BYOK keys submit over TLS into encrypted
 * server vault storage (or stay in hardware-backed expo-secure-store).
 */
import { Platform } from 'react-native';

function resolveDefaultApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL ?? process.env.EXPO_PUBLIC_API_BASE_URL;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  // Inside Android emulator, 10.0.2.2 routes to host localhost:3000.
  return Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}

export const mobileEnv = {
  apiBaseUrl: resolveDefaultApiBaseUrl(),
} as const;
