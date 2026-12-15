# Breachroom Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unspecified paths under `/databases/{database}/documents` are rejected (`allow read, write: if false`).
2. **Identity Integrity**: Every document under `/users/{userId}` and its subcollections (`/private`, `/progress`, `/rooms`, `/tutorThreads`, `/tutorThreads/{threadId}/messages`) requires `request.auth.uid == userId`, `request.auth.token.email_verified == true`, and `incoming().uid == request.auth.uid`.
3. **PII & Private Ledger Isolation**: User email addresses and private ledgers (`docId in ['info', 'deletedChallenges', 'encounterHistory']`) are stored exclusively in `/users/{userId}/private/{docId}` (`allow delete: if false;`), require `isOwner(userId)` (plus `email_verified == true` for `deletedChallenges` and `encounterHistory`), and are never readable by other signed-in users or anonymous callers.
4. **Server-Authoritative Competitive Campaign & Private Grading Data**:
   - `/leaderboard/{userId}` is publicly readable and **never** client-writable (`allow create, update, delete: if false`).
   - `/userCampaignProgress/{userId}`, `/campaignSessions/{sessionId}`, `/dynamicSessions/{sessionId}`, `/dynamicStats/{subjectId}`, `/savedScenarios/{challengeId}`, `/userSavedChallenges/{entryId}`, `/dynamicChallengeAttempts/{attemptId}`, `/privateCriteria/{sessionId}`, `/usageQuotas/{quotaId}`, `/rateLimits/{bucketId}`, and `/systemHealth/{docId}` are **never** readable or writable from client SDKs (`allow read, write: if false`).
   - `/entitlements/{userId}` is readable only by the owning user (`request.auth.uid == userId`) and **never** client-writable (`allow create, update, delete: if false`).
   - `/users/{userId}/tutorThreads/{threadId}`, `/users/{userId}/tutorThreads/{threadId}/messages/{messageId}`, and `/users/{userId}/savedChallenges/{challengeId}` require `isOwner(userId)` + `isVerifiedUser()` + strict keys + size bounds.
    - `/users/{userId}/savedChallenges/{challengeId}` enforces terminal status locking on `completed` (allowing only `favorite`, `replayCount`, `lastPlayedAt`, `updatedAt`, and write-once backfill of previously null/absent `sealedScenario` and `completionProof` after completion) and blocks `solutionBreakdown` unless `status == 'completed' && solutionUnlocked == true`.
5. **Terminal State Locking on Finalized Room Outcomes**:
   - `/users/{userId}/rooms/{roomId}` enforces write-once immutability (`allow update: if false; allow delete: if false;`) so finalized competitive room outcomes (`solved` with `250..3500` pts or `unsuccessful` with `0` pts) cannot be overwritten or farmed after finalization.
   - Cross-field validation enforces `outcome == 'unsuccessful' => bestScore == 0 && firstAttemptSuccess != true`, and `outcome == 'solved' (or legacy omitted) => bestScore >= 250 && forfeited != true`.
6. **Bounded Arrays & Strict Keys**: Arrays (`readIntelIds <= 10`, `unlockedAchievements <= 12`, `evidence <= 12`, `recommendedReportSections <= 10`, `revealedHints <= 3`, `attemptHistory <= 20`, `deletedIds <= 250`, `encounterHistory.entries <= 300`) and all strings (`callsign <= 24`, `uid <= 128`, `tutorMessages.text <= 12000`, `briefing <= 16000`, `objective <= 4000`, `lastSubmittedAnswer <= 12000`) are strictly size-bounded and checked with `keys().hasAll(...)` / `keys().hasOnly(...)`.
7. **Immutable Ownership & Server Timestamps**: `uid`, `challengeId`, and `createdAt` cannot change on update, `createdAt` / `updatedAt` / `completedAt` must equal `request.time`, and `/tutorThreads/{threadId}/messages/{messageId}` messages are immutable after creation.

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
10. **Room Score Value Poisoning / Replay Overwrite**: User A creates `/users/userA/rooms/1` with `outcome: 'unsuccessful', bestScore: 1000` or attempts `updateDoc` on an already-finalized `/users/userA/rooms/1` -> **PERMISSION_DENIED**.
11. **ID Poisoning**: User A writes `/users/userA/rooms/..%2Fadmin` or 200-char ID -> **PERMISSION_DENIED** (`isValidId` + `string(data.roomId) == roomId`).
12. **Client Timestamp Manipulation**: User A creates `/users/userA` with backdated `createdAt` not equal to `request.time` -> **PERMISSION_DENIED**.
13. **Cross-User Saved Challenge Read/List**: User B attempts `get` or `list` on `/users/userA/savedChallenges` -> **PERMISSION_DENIED**.
14. **Completed Saved Challenge Tampering**: User A attempts to alter `status`, `bestScore`, or `solved` on a completed `/users/userA/savedChallenges/{challengeId}` -> **PERMISSION_DENIED**.
15. **Academy Progress Tampering & Cross-User Access**: User B reads/lists `/users/userA/academyProgress` OR User A attempts to overwrite `firstAttempt`, lower `bestScorePercent`, or revert a `'completed'` challenge back to `'in_progress'`/`'not_started'` -> **PERMISSION_DENIED**.
16. **Encounter History Wiping, Deletion, or Cross-User Access**: User B reads `/users/userA/private/encounterHistory` OR User A attempts `delete` or shrinking `entries` below existing count (unless at the 300-entry sliding cap) -> **PERMISSION_DENIED**.


