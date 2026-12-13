# Security Summary

## Root Causes Identified
1. **Shared browser storage keys (`src/utils/storage.ts`, `src/utils/dynamicChallenges.ts`)**: Campaign progress, active room hints/attempts, and dynamic practice stats were persisted under shared unscoped keys (`breachroom_progress_v1`, `breachroom_active_campaign_rooms_v1`, `breachroom_dynamic_ledger_v1`). Signing into multiple Firebase accounts in the same browser caused Account B and Account C to read Account A's cached browser state.
2. **Automatic multi-source merge on sign-in (`src/App.tsx`)**: Signing in automatically merged browser `localStorage`, client Firestore progress, in-memory React state, and server progress, then called `POST /api/account/migrate-progress` when `migratedLocalAt` was unset. That persisted cached browser rooms into newly authenticated accounts with `verified: false`.
3. **Unchecked authentication transitions (`src/contexts/AuthContext.tsx`, `src/App.tsx`, `src/components/RoomWorkspace.tsx`, `src/components/DynamicChallengeWorkspace.tsx`, `src/components/LeaderboardView.tsx`, `src/components/AskGeminiPanel.tsx`)**: Previous account React state and workspace drafts could linger across sign-out or account switches, and late-resolving asynchronous token/API promises had no epoch or `AbortController` cancellation guards.
4. **Unclaimed guest snapshot reuse & lack of safe cleanup (`server/store.ts`, `server/app.ts`)**: Guest local snapshots had no single-claim ownership check across accounts, and operators lacked an audit/remediation path to strip pre-fix unverified cross-contaminated migrations while keeping `verified: true` competitive results intact.

## Fixes Implemented
- **UID-Scoped Browser Storage (`src/utils/storage.ts`, `src/utils/dynamicChallenges.ts`)**:
  - Replaced shared progress, active room, and dynamic ledger keys with strict `user:${uid}` vs `guest` namespaces (`breachroom_progress_v2:user:${uid}`, `breachroom_active_campaign_rooms_v2:user:${uid}`, `breachroom_dynamic_ledger_v2:user:${uid}`).
  - Legacy `v1` keys are bootstrapped at most once into the `guest` namespace when unauthenticated and are never inherited by authenticated Firebase accounts.
  - Added `getStorageScope`, `createEmptyProgress`, `clearUserProgressCache`, `clearGuestCampaignProgress`, and `clearAllLocalActiveCampaignRoomStates`.
- **Fail-Closed Auth Transitions & Server-Authoritative Hydration (`src/contexts/AuthContext.tsx`, `src/App.tsx`, Workspace & Panel Components)**:
  - Added shared `authEpochRef` tracking in `AuthContext` so stale `getIdToken()` promises cannot overwrite a newer account session.
  - Added `ScopedProgressState` (`{ scope, data }`) in `App.tsx` so render frames during a transition cannot write User A's state into User B's storage key.
  - On `user?.uid` change or sign-out, previous requests are aborted (`AbortController`), epoch counters increment, `activeRoomId`, `dynamicDraft`, `globalRank`, and workspace caches clear immediately, and a dedicated `"Initializing account workspace..."` state renders until `/api/account/progress` resolves.
  - Keyed `RoomWorkspace`, `CampaignModeView`, `DynamicChallengeWorkspace`, and `AskGeminiPanel` by `user?.uid ?? 'guest'` so React unmounts/remounts isolated component trees cleanly on account switches.
  - Server progress from `/api/account/progress` is the sole authoritative source for authenticated accounts.
- **Explicit Opt-In Guest Migration & One-Time `guestSnapshotId` Claiming (`src/App.tsx`, `server/app.ts`, `server/store.ts`, `firestore.rules`, `firebase-blueprint.json`)**:
  - Removed automatic browser-to-account merging and replaced it with an explicit opt-in banner (`Import Guest Progress` / `Start Fresh`).
  - Added server-side `claimedGuestSnapshots` persistence (atomic transaction in `FirestoreStore` and locked file persistence in `LocalAtomicStore`) enforcing `409 Conflict` (`guest_snapshot_already_claimed`) if another UID attempts to claim an already-imported `guestSnapshotId`. Imported rooms remain `verified: false` (unranked).
  - Locked `claimedGuestSnapshots/{snapshotId}` to server-only access (`allow read, write: if false;`) in `firestore.rules` and synchronized `firebase-blueprint.json`.
- **Operator Isolation Audit & Safe Remediation (`server/app.ts`, `server/store.ts`)**:
  - Added `GET /api/admin/isolation/audit` and `POST /api/admin/isolation/remediate` behind `authorizeOperator` (requires `x-metrics-token` / operator Bearer token or verified admin email).
  - Remediation strips contaminated `verified: false` migrated rooms, clears stale `migratedLocalAt` markers, removes unverified leaderboard entries only when `verifiedRoomsCount === 0`, recomputes achievements from surviving verified rooms, and **never modifies or deletes** `verified: true` room completions or verified leaderboard entries.

## PoC Verification
- **Firestore Rules Linting**: `npm run lint:rules` (`eslint firestore.rules`) passes with 0 errors.
- **Backend Isolation, Guest Claim & Remediation Tests (`tests/accountIsolation.backend.test.ts`)**:
  - Verified 3 distinct UIDs (`uid-account-a`, `uid-account-b`, `uid-account-c`) maintain isolated Campaign completions, active sessions, callsigns, leaderboard ranks, dynamic challenge libraries, and drafts (with `403` on cross-account draft/resume requests).
  - Verified `guestSnapshotId` can be claimed once (`verified: false`, excluded from competitive leaderboard) and returns HTTP `409` on any second account.
  - Verified `/api/admin/isolation/audit` and `/api/admin/isolation/remediate` (dry-run and live) strip contaminated `verified: false` migrated records while preserving `verified: true` rooms and verified leaderboard entries (`RUMGuukWR8S42qhHscWalbX6Po42`-style records).
- **UI Multi-Account & Async Race Tests (`tests/accountIsolation.ui.test.tsx`)**:
  - Simulated 3 Firebase accounts + sign-out in one browser session, confirming zero cross-account UI/storage leakage, stale in-flight response rejection on rapid account switches, and explicit opt-in one-time guest migration.
- **Browser End-to-End Storage Isolation (`e2e/account-isolation.spec.ts`)**:
  - Confirmed pre-seeded `breachroom_progress_v2:user:*` data is never loaded into guest sessions and guest state remains confined to `:guest` storage keys.
