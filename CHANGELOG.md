# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Account sign up, sign in, sign out, session revocation across all devices, and deep link password reset via self hosted Better Auth on `/api/auth/*` backed by Drizzle PostgreSQL and transactional email delivery through `EmailSenderPort` (see spec 0004).
- Atomic user provisioning (`user_profiles` and `quota_balances`) on signup alongside authenticated `/v1/me` profile and storage endpoints (see spec 0004).
- Private knowledge space management (`/v1/spaces` list with `base64url` microsecond cursor pagination, create, get, rename, archive, and restore) with automatic embedding model defaulting and a 20 active space limit per user (see spec 0004).
- Shared Zod contracts and constants in `@ai-companion/shared` for user profiles, `SpaceDto`, `VALID_EMBEDDING_MODEL_PAIRS`, space error codes, and `SYSTEM_LIMITS` account and space caps (see spec 0004).
- Bilingual English (LTR) and Arabic (RTL) mobile `(auth)` screens (Sign In, Sign Up, Forgot Password, Reset Password) and `(app)` screens (Spaces Library with Active and Archived filters, Create or Rename Space sheet, and Account Settings) wired to `@better-auth/expo`, `expo-secure-store`, and RTK Query (see spec 0004).
- New backend environment configuration for `RESEND_API_KEY`, `EMAIL_FROM_ADDRESS`, and `MOBILE_DEEP_LINK_SCHEME`, plus mobile `EXPO_PUBLIC_API_URL` support (see spec 0004).

### Security
- Global fail closed `AuthGuard` on `/v1/*` routes (running before user aware `@nestjs/throttler`) that validates database backed Better Auth sessions, rejects accounts with `user_profiles.deleting_at` set (`403 ACCOUNT_DELETING`), and returns `503 SERVICE_UNAVAILABLE` in `ADAPTER_MODE=stub` (see spec 0004).
- Strict `owner_user_id` scoping on all space queries and mutations with `404 SPACE_NOT_FOUND` non enumeration for foreign or missing IDs, `SELECT ... FOR UPDATE` quota locking on `user_profiles`, Fastify validated `request.ip` rate limiting, redacted auth audit logging, and full mobile `expo-secure-store` plus in memory RTK Query cache wipe on sign out or `401`/`403` (see spec 0004).
