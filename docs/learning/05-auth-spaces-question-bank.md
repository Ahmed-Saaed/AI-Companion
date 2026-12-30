# 05 · Account Sign In and Private Spaces — Self Quiz Question Bank

Review these questions to solidify the security boundaries, concurrency locks, and mobile session hygiene introduced in Feature 5 (`Spec 0004`).

---

### 1. Why does `/api/auth/*` mount inside an encapsulated Fastify scope calling `removeAllContentTypeParsers()` with a raw `Buffer` passthrough?

<details>
<summary>Show answer</summary>

Fastify's default JSON body parser consumes the HTTP request stream before Better Auth's Fetch handler can read it. Registering an encapsulated Fastify plugin scope that calls `removeAllContentTypeParsers()` and passes raw `Buffer` bodies hands Better Auth untouched payloads while keeping NestJS's normal JSON parsing and `StandardSchemaValidationPipe` intact for all `/v1/*` routes.

</details>

---

### 2. Why does the Fastify Better Auth bridge overwrite `x-forwarded-for` with `request.ip` before calling `auth.handler(webRequest)`?

<details>
<summary>Show answer</summary>

Because an attacker can send a forged `X-Forwarded-For: 1.2.3.4` header on every brute-force login request. Fastify's `trustProxy: true` computes the hop-validated `request.ip`. Overwriting `x-forwarded-for` with `request.ip` guarantees Better Auth's rate limiter keys on the real client IP instead of a spoofed header.

</details>

---

### 3. Why did we set `storeSessionInDatabase: true` and `cookieCache: { enabled: false }` on Better Auth?

<details>
<summary>Show answer</summary>

Two reasons:
1. **Immediate revocation**: Sign Out All Devices (`/api/auth/revoke-sessions`) and Slice 5 account deletion must invalidate access on the very next request rather than waiting for a cached cookie TTL to expire.
2. **iOS SecureStore ceiling**: Keeping the cookie as a compact opaque token keeps it well below the `2048`-byte iOS `expo-secure-store` value limit.

</details>

---

### 4. Why must global `AuthGuard` register before `UserAwareThrottlerGuard` in `AppModule`'s `APP_GUARD` providers?

<details>
<summary>Show answer</summary>

`AuthGuard` validates the session and attaches `request.currentUser` (`{ userId, email, name, sessionId }`). Running `AuthGuard` first lets `UserAwareThrottlerGuard` key `/v1/*` rate limits by verified `userId` instead of only IP address, preventing one heavy user from throttling unrelated readers sharing a mobile carrier NAT IP.

</details>

---

### 5. Why do `/v1/spaces/:spaceId` endpoints return HTTP `404 SPACE_NOT_FOUND` instead of `403 FORBIDDEN` when User B requests User A's space ID?

<details>
<summary>Show answer</summary>

Returning `403` for another user's UUID and `404` for a non-existent UUID acts as an existence oracle that lets an attacker enumerate valid space IDs. Filtering every SQL query by `owner_user_id = currentUser.userId AND deleting_at IS NULL` and returning `404 SPACE_NOT_FOUND` for both missing and foreign spaces prevents enumeration completely.

</details>

---

### 6. How does `SpacesService` prevent two parallel `POST /v1/spaces` requests from racing past the `20` active space limit?

<details>
<summary>Show answer</summary>

Inside `DatabaseService.withTransaction`, `SpacesService` acquires a row-level lock on the user's `1:1` `user_profiles` row via `SELECT user_id FROM user_profiles WHERE user_id = $1 FOR UPDATE` before counting active spaces (`archived_at IS NULL AND deleting_at IS NULL`). Concurrent requests from the same user serialize cleanly at the lock, so the 20th succeeds (`201`) and the 21st deterministically fails with `409 SPACE_LIMIT_REACHED`.

</details>

---

### 7. Why does `POST /v1/spaces/:spaceId/restore` check `archived_at IS NULL` before checking the `20` active space cap?

<details>
<summary>Show answer</summary>

To keep retries idempotent. If a user restores their 20th space and the mobile client retries the request due to a network drop, the space is already active (`archived_at IS NULL`) and the user now has `20/20` active spaces. Checking `archived_at IS NULL` first returns `200 OK` instead of falsely failing with `409 SPACE_LIMIT_REACHED`.

</details>

---

### 8. Why does cursor pagination on `GET /v1/spaces` encode PostgreSQL microsecond timestamps (`YYYY-MM-DD"T"HH24:MI:SS.US"Z"`) instead of JavaScript `Date.toISOString()`?

<details>
<summary>Show answer</summary>

JavaScript `Date` truncates timestamps to millisecond precision (`3` decimal digits), whereas PostgreSQL `timestamptz` stores microsecond precision (`6` decimal digits). Truncating to milliseconds can cause rows created within the same millisecond to be skipped or duplicated across pages.

</details>

---

### 9. Why does mobile auth track a transient `pendingUnauthenticatedLanguageSync` flag instead of always syncing local language to `PATCH /v1/me` after sign in?

<details>
<summary>Show answer</summary>

To protect shared-device users. If User A uses the phone in Arabic and signs out, the device stays in Arabic. When User B signs in without touching the language toggle on `(auth)`, the app adopts User B's server `preferredLanguage` rather than silently overwriting it. Only an explicit toggle on `(auth)` sets `pendingUnauthenticatedLanguageSync = true` so that choice pushes to `PATCH /v1/me` and clears immediately afterward.

</details>

---

### 10. What is the difference between single-device Sign Out and Sign Out All Devices when the phone is offline?

<details>
<summary>Show answer</summary>

Single-device Sign Out runs `performLocalSessionWipe()` inside a `finally` block so the user can always clear `expo-secure-store`, RTK Query's in-memory cache, and `activeSpaceId` on this device even without network access. Sign Out All Devices calls `POST /api/auth/revoke-sessions` and fails visibly if offline so the user is never misled into believing remote sessions were revoked.

</details>
