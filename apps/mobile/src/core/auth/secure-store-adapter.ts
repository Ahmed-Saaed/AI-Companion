/**
 * WHY AN INJECTABLE SecureStoreAdapter WRAPS expo-secure-store:
 * 1. @better-auth/expo expects a synchronous getItem/setItem storage object backed by
 *    hardware-encrypted expo-secure-store so session cookies never touch plaintext SQLite.
 * 2. Providing a lazy require fallback lets Node.js Vitest suites test session wipe and
 *    auth bootstrap logic without loading native React Native bindings.
 */
export interface SecureStoreAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const AUTH_STORAGE_PREFIX = 'ai-companion-auth';

export const BETTER_AUTH_STORAGE_KEYS = [
  `${AUTH_STORAGE_PREFIX}_cookie`,
  `${AUTH_STORAGE_PREFIX}_session_data`,
] as const;

function createNativeSecureStoreAdapter(): SecureStoreAdapter {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const SecureStore = require('expo-secure-store') as {
      getItem: (key: string) => string | null;
      setItem: (key: string, value: string) => void;
      getItemAsync: (key: string) => Promise<string | null>;
      setItemAsync: (key: string, value: string) => Promise<void>;
      deleteItemAsync: (key: string) => Promise<void>;
    };
    if (typeof SecureStore.getItem === 'function' && typeof SecureStore.setItem === 'function') {
      return {
        getItem: (key) => SecureStore.getItem(key),
        setItem: (key, value) => SecureStore.setItem(key, value),
        getItemAsync: (key) => SecureStore.getItemAsync(key),
        setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
        deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
      };
    }
  } catch {
    // Fallback for Node.js Vitest environment.
  }

  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value);
    },
    getItemAsync: async (key) => memory.get(key) ?? null,
    setItemAsync: async (key, value) => {
      memory.set(key, value);
    },
    deleteItemAsync: async (key) => {
      memory.delete(key);
    },
  };
}

export const secureStoreAdapter: SecureStoreAdapter = createNativeSecureStoreAdapter();

export async function clearBetterAuthSecureStore(
  storage: SecureStoreAdapter = secureStoreAdapter,
): Promise<void> {
  await Promise.all(
    BETTER_AUTH_STORAGE_KEYS.map(async (key) => {
      try {
        await storage.deleteItemAsync(key);
      } catch {
        // Best-effort clear; never block sign-out cleanup if a key does not exist.
      }
    }),
  );
}
