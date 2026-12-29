/**
 * WHY APPLICATION-GENERATED UUIDv7 PRIMARY KEYS:
 * Domain tables (spaces, documents, chunks, messages, flashcards, ledger entries) use
 * time-ordered UUIDv7 primary keys generated in Node.js before insert so high-write
 * B-tree indexes stay locality-friendly (avoiding random UUIDv4 page splits) and services
 * like AesGcmEnvelopeKeyring can bind the entity ID into AES-GCM AAD before persistence.
 * Intended for Node.js API, worker, and test runtimes; mobile uses expo-crypto if needed.
 */
import { v7 as uuidv7 } from 'uuid';

export function createEntityId(): string {
  return uuidv7();
}
