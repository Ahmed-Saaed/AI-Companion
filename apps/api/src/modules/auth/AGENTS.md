# apps/api/src/modules/auth

## Overview

Self hosted Better Auth integration (`better-auth` + `@better-auth/expo` + Drizzle adapter), atomic user initialization (`user_profiles` + `quota_balances`), global fail closed `AuthGuard`, and user aware `@nestjs/throttler` protection.

## Invariants

- `/api/auth/*` mounts outside the `/v1` prefix inside an encapsulated Fastify scope calling `removeAllContentTypeParsers()` with raw `Buffer` passthrough and overwriting `x-forwarded-for` with Fastify's validated `request.ip`.
- `storeSessionInDatabase: true` and `cookieCache.enabled: false` stay enabled so single device sign out, Sign Out All Devices, and account deletion take effect on the very next request.
- `AuthGuard` runs globally before `UserAwareThrottlerGuard` (`APP_GUARD` order in `AppModule`). Only routes decorated with `@Public()` bypass authentication.
- `AuthGuard` checks `user_profiles.deleting_at` directly in PostgreSQL (never cached in Redis) and rejects deleting accounts with HTTP `403 ACCOUNT_DELETING`.
- Structured audit logs (`session.created`, `session.revoked`, `session.revoked_all`, `password.reset_requested`) never log raw email addresses, passwords, session tokens, cookies, or reset URLs.
- In `ADAPTER_MODE=stub`, `/api/auth/*` and all non public `/v1/*` routes return HTTP `503 SERVICE_UNAVAILABLE`.

## Agent skills

- [better-auth-best-practices](../../../../../.agents/skills/better-auth-best-practices/)
- [better-auth-security-best-practices](../../../../../.agents/skills/better-auth-security-best-practices/)
- [nestjs-auth](../../../../../.agents/skills/nestjs-auth/) (guard ordering reference only; do not install `@nestjs/authentication`)
