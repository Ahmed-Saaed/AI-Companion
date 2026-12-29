# 0004. Account sign in and private knowledge spaces with Better Auth (Rationale)

## Context

> ⚠️ Premise note: Feature 4 (`Spec 0003`: Design system and bilingual UI foundation) is currently `Proposed` and not yet built. Feature 5's mobile screens (`(auth)` and `(app)` stacks) rely on the bilingual `i18next` engine, `expo-sqlite` preference store, and editorial component kit defined in Spec `0003`. Build Feature 4 before Step 5 of this spec so mobile screens reuse the real component kit directly instead of building throwaway styles.

AI Companion stores private user books, notes, highlights, and study history across English and Arabic. Slice 1 needs real user authentication, session management, and private knowledge spaces before any note upload (Feature 6) or grounded chat (Feature 7) can safely run. Because this feature enforces the security boundary for the entire application, it carries **GA** rigor in `docs/scope/scope.md`.

Several constraints shape this design:
- **Compliance and privacy scope**: User accounts hold regulated personal data (names, email addresses, IP addresses, user agents, and private space titles) under **GDPR** with EU data residency (Neon Frankfurt, Railway EU West). Security audit logs for sign in, session revocation, and password resets are mandatory, and sensitive tokens or passwords must never appear in logs.
- **Mobile first constraints**: The Android first Expo Development Build must store credentials safely in hardware backed `expo-secure-store` (staying under the `2048` byte iOS value limit for cross platform parity), survive app restarts, clear every trace of private data on sign out or `401` on shared devices, and switch smoothly between English LTR and Arabic RTL.
- **Database parity**: Spec `0002` already created the `user`, `session`, `account`, `verification`, `user_profiles`, `quota_balances`, and `knowledge_spaces` tables in PostgreSQL `17`. Any auth design must integrate cleanly with those exact tables and lock each new space to a valid `(embedding_provider, embedding_model)` pair.
- **Horizontal isolation**: Every downstream slice hangs off `knowledge_spaces` and `owner_user_id`. A weak or opt in authorization guard here would expose private libraries across accounts.

## Options considered

### Option 1: Self hosted Better Auth on encapsulated Fastify `/api/auth/*`, global NestJS `AuthGuard` with `404` non enumeration, and `@better-auth/expo` cookies

Host Better Auth inside `apps/api` using `plugins: [expo()]` and `better-auth/adapters/drizzle` directly over the Spec `0002` tables, mount it on an encapsulated raw Fastify `/api/auth/*` scope (outside `/v1`, with `removeAllContentTypeParsers()` and validated `request.ip` forwarding), back rate limiting and session lookups with Redis `secondaryStorage` while keeping `storeSessionInDatabase: true` and `cookieCache.enabled: false`, protect all `/v1/*` routes with a global `APP_GUARD` returning `404` on foreign space IDs, dispatch clickable HTTPS redirect password resets through a small `EmailSenderPort` (`ConsoleEmailSenderStub` + plain `fetch` Resend adapter), and use `@better-auth/expo` with `expo-secure-store` and in memory RTK Query `Cookie` headers on mobile.

**Pros**:
- Reuses Spec `0002` tables with zero new SQL migrations and works completely offline against local Docker PostgreSQL and Redis.
- Instant session revocation across single device sign out, Sign Out All Devices, and Slice 5 account deletion, with compact opaque cookies well under `2048` bytes.
- Fail closed global `AuthGuard` and `404` non enumeration eliminate opt in auth mistakes and cross tenant UUID probing.
- Clean vendor boundary on `EmailSenderPort` avoids locking into an email SDK.

**Cons**:
- Requires maintaining the encapsulated Fastify Web `Request`/`Response` bridge for `/api/auth/*` (including multi `set-cookie` header forwarding).
- Every `/v1/*` request performs a fast session check against Redis or PostgreSQL rather than stateless JWT verification.
- Local mobile testing of auth requires Docker Compose (`ADAPTER_MODE=live`) because `ADAPTER_MODE=stub` returns `503` instead of maintaining a parallel fake auth stack.

### Option 2: Better Auth with Bearer token plugin and stateless JWE cookie cache

Enable the Better Auth `bearer` plugin and short lived `cookieCache` (`strategy: 'jwe'`, `maxAge: 300`), store the opaque token in `expo-secure-store`, and send `Authorization: Bearer <token>` from RTK Query while skipping database checks for 5 minutes per session.

**Pros**:
- Avoids attaching a `Cookie` header manually inside React Native `fetch` / RTK Query.
- Reduces Redis and PostgreSQL session reads during bursts of API calls.

**Cons**:
- A revoked session (lost phone or account deletion) can continue making `/v1/*` requests for up to 5 minutes until `cookieCache` expires, violating strict GA revocation guarantees.
- Adds an extra Better Auth server plugin (`bearer`) and custom client token wiring compared to `@better-auth/expo`'s built in `getCookie()` helper.

### Option 3: Managed third party auth provider (Clerk or Neon Auth)

Offload signup, sign in, password reset emails, and session management to a hosted identity service and verify its JWTs inside NestJS `AuthGuard`.

**Pros**:
- Out of the box hosted email delivery, bot protection, and pre built mobile UI screens.
- Zero Fastify auth route plumbing inside `apps/api`.

**Cons**:
- Breaks local offline development on Docker Compose and requires syncing external user IDs into local PostgreSQL `user`, `user_profiles`, and `quota_balances` rows via webhooks.
- Conflicts with Spec `0001` and Spec `0002`, which already chose self hosted Better Auth and built its Drizzle tables.
- Adds a recurring per active user vendor cost and another external data processor outside the EU co located stack.

## Rationale

Option 1 fits every constraint from Context without fighting the foundation already built in Specs `0001` and `0002`. Self hosting Better Auth directly on the Drizzle schema keeps user creation, `user_profiles` initialization, `quota_balances` provisioning, and `knowledge_spaces` ownership inside one ACID PostgreSQL database with zero webhook sync lag and zero new migrations.

Choosing immediate session validation (`storeSessionInDatabase: true`, `cookieCache.enabled: false`) over Option 2's 5 minute `cookieCache` is a deliberate GA security call: when a user clicks Sign Out All Devices or deletes their account, private books and spaces become unreachable on the very next HTTP request, and Redis `secondaryStorage` keeps that lookup sub millisecond in production. Keeping `ADAPTER_MODE=stub` returning `503` on auth and spaces prevents maintaining a second fake auth implementation that could mask real Better Auth or `AuthGuard` bugs. Finally, returning `404 SPACE_NOT_FOUND` for both missing and foreign space IDs and locking `user_profiles` `FOR UPDATE` during space creation closes both UUID enumeration and concurrent quota race conditions at the database boundary.
