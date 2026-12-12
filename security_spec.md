# Breachroom Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unspecified paths under `/databases/{database}/documents` are rejected (`allow read, write: if false`).
2. **Identity Integrity**: Every document under `/users/{userId}` and its subcollections (`/private`, `/progress`, `/rooms`, `/tutorThreads`, `/tutorThreads/{threadId}/messages`) requires `request.auth.uid == userId`, `request.auth.token.email_verified == true` (when email is present), and `incoming().uid == request.auth.uid`.
3. **PII Isolation**: User email addresses are stored exclusively in `/users/{userId}/private/{docId}` and are never readable by other signed-in users or anonymous callers.
4. **Server-Authoritative Leaderboard & Private Grading Data**:
   - `/leaderboard/{userId}` is publicly readable (`allow get, list: if true`) and **never** client-writable (`allow create, update, delete: if false`).
   - `/dynamicSessions/{sessionId}`, `/privateCriteria/{sessionId}`, `/usageQuotas/{quotaId}`, and `/rateLimits/{id}` are **never** readable or writable from client SDKs (`allow read, write: if false`).
   - `/entitlements/{userId}` is readable only by the owning user (`request.auth.uid == userId`) and **never** client-writable (`allow write: if false`).
5. **Bounded Arrays & Strict Keys**: Arrays (`readIntelIds <= 10`, `unlockedAchievements <= 12`) and all strings (`callsign <= 24`, `uid <= 128`, `tutorMessages.content <= 24000`, `tutorThreads.messageCount <= 200`) are strictly size-bounded and checked with `keys().hasAll(...)` / `keys().hasOnly(...)`.
6. **Immutable Ownership & Server Timestamps**: `uid` and `createdAt` cannot change on update, `createdAt` / `updatedAt` must equal `request.time`, and `/tutorThreads/{threadId}/messages/{messageId}` messages are immutable after creation (can only be deleted with user ownership).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Profile Create**: User A tries to create `/users/userB` with `{ uid: "userA", ... }` -> **PERMISSION_DENIED**.
2. **Owner UID Mutation**: User A updates `/users/userA` changing `uid` to `"userB"` -> **PERMISSION_DENIED**.
3. **Shadow Field Injection (Profile)**: User A writes `{ uid: "userA", callsign: "Ops", isAdmin: true, ... }` -> **PERMISSION_DENIED** (`keys().hasOnly(...)` blocks `isAdmin`).
4. **PII Blanket Read**: User B executes `get('/users/userA/private/info')` -> **PERMISSION_DENIED**.
5. **Unverified Email Write**: Authenticated token with `email_verified: false` tries to write `/users/userA/rooms/1` -> **PERMISSION_DENIED**.
6. **Leaderboard Forgery**: User A writes `{ uid: "userA", score: 999999, roomsCleared: 10, verified: true }` to `/leaderboard/userA` -> **PERMISSION_DENIED**.
7. **Subscription Tier Escalation**: User A writes `{ uid: "userA", tier: "pro", status: "active" }` to `/entitlements/userA` -> **PERMISSION_DENIED**.
8. **Private Criteria Exfiltration**: User A reads `/privateCriteria/sess-1` or `/dynamicSessions/sess-1` -> **PERMISSION_DENIED**.
9. **Quota Reset Tampering**: User A deletes or resets `/usageQuotas/userA` -> **PERMISSION_DENIED**.
10. **Room Score Value Poisoning**: User A writes `/users/userA/rooms/1` with `bestScore: 9999999` or `roomId: 99` -> **PERMISSION_DENIED** (bounded `roomId >= 1 && roomId <= 10`, `bestScore <= 3500`).
11. **ID Poisoning**: User A writes `/users/userA/rooms/..%2Fadmin` or 200-char ID -> **PERMISSION_DENIED** (`isValidRoomDocId` / `isValidId`).
12. **Client Timestamp Manipulation**: User A creates `/users/userA` with backdated `createdAt` not equal to `request.time` -> **PERMISSION_DENIED**.
