# Breachroom Production Architecture & Deployment Guide

This guide documents how to run **Breachroom** safely in Google AI Studio during development and how to deploy it to Google Cloud Run with Firebase Authentication, Cloud Firestore, Secret Manager, and Cloud Armor.

---

## 1. Architecture & Security Overview

### Application Modes
1. **Campaign Mode (Preserved)**: All 10 original cybersecurity escape rooms (`src/components/puzzles/Room01Phishing.tsx`–`Room10SupplyChain.tsx`), `RoomWorkspace.tsx`, hints, Threat Feed, and achievements are preserved unchanged.
2. **Dynamic Challenge Mode**: Separate interactive workspace (`src/components/DynamicChallengeWorkspace.tsx`) backed by Express (`/api/dynamic-challenges/*`) and `@google/genai`.

### Key Security Controls Implemented
- **Server-Only Secrets**: `GEMINI_API_KEY` never leaves Express. `expectedAnswer`, `evaluationCriteria`, `explanation`, and unrevealed `hints` remain strictly server-side (`dynamicSessions`).
- **Atomic Dynamic Session State Machine**: Sessions transition atomically (`active -> grading -> completed | failed`) inside store transactions/mutex locks. Simultaneous duplicate submissions are rejected with HTTP `409`, completed sessions return cached results with `0` extra points (`alreadySubmitted: true`), expired sessions return `410`, and transient grading failures respect `MAX_GRADING_RETRIES`.
- **Server-Authoritative Hint & Score Calculation**: Dynamic hints unlock sequentially via `POST /api/dynamic-challenges/:sessionId/hints`, and the server calculates final dynamic scores (`grossScore - hintsRevealed * 75`), ignoring any client-supplied `hintsUsed` or `score`.
- **Prompt Injection Defense**: Requested domains are allowlisted (`ALLOWED_DYNAMIC_DOMAINS`), untrusted player answers are isolated into separate `<UNTRUSTED_PLAYER_ANSWER>` content parts with strict `systemInstruction`, and responses are scrubbed with `scrubPrivateCriteriaLeak`.
- **Verified Leaderboard & Server Achievements**: `POST /api/campaign/rooms/:roomId/complete` and `POST /api/leaderboard` ignore client-submitted scores/achievements/ranks; the server calculates all room scores and achievements from room specs (`server/campaignSpecs.ts`).
- **Campaign Puzzle Limitation (Transparent Design Note)**: To preserve the original 10 puzzle React components without refactoring their client logic, puzzle-solve verification happens in those preserved components before telemetry (`elapsedSeconds`, `hintsUsed`, `mistakes`) is posted to the server. Full zero-trust campaign anti-cheat can be added in a future phase by moving per-room answer verification validators onto the backend without changing the visual puzzle layout.
- **Structured Logging & Telemetry**: JSON logs (`server/logger.ts`) include `requestId` correlation (`X-Request-Id`), redact credentials/PII (`apiKey`, `authorization`, `expectedAnswer`, `evaluationCriteria`, `email`), and expose live counters via `GET /api/health`.

---

## 2. Google Cloud & Firebase Project Setup

### A. Firebase Authentication Providers
In the Firebase Console for project `ringed-bus-f6t0w` (or your production GCP project):
1. Go to **Authentication -> Sign-in method**.
2. Enable **Google** provider and add your Cloud Run / custom domain to **Authorized domains**.
3. Enable **Email/Password** provider so operators can sign in or register directly without Google OAuth.

### B. Cloud Firestore & Security Rules
- Database schema blueprint: `firebase-blueprint.json`
- Hardened rules: `firestore.rules` (default-deny global safety net, strict field allowlists, `email_verified == true` enforcement on writes, owner UID immutability, server-only writes on `/leaderboard`, `/entitlements`, `/dynamicSessions`, `/privateCriteria`, `/usageQuotas`, `/rateLimits`, `/userCampaignProgress`).
- Validate and deploy rules locally or in CI:
  ```bash
  npm run lint:rules
  firebase deploy --only firestore:rules
  ```
- **Recommended Composite Index** (for `/leaderboard` multi-column sorting if querying directly via Firestore):
  - Collection: `leaderboard`
  - Fields: `roomsCleared` (`DESCENDING`), `score` (`DESCENDING`), `totalTimeSeconds` (`ASCENDING`)

### C. AI Studio Starter Tier vs. Production Cloud Run (`FIRESTORE_ADMIN_ENABLED`)
- On AI Studio Starter Tier previews, server-side Firebase Admin token verification (`verifyIdToken`) works with zero IAM setup, while `LocalAtomicStore` (`FIRESTORE_ADMIN_ENABLED=false`) handles transactional persistence cleanly without `PERMISSION_DENIED` IAM errors.
- On your own GCP / Cloud Run project, upgrade from Starter Tier (or bind your own Firebase project), grant the Cloud Run runtime service account **`roles/datastore.user`** (`Cloud Datastore User`), and set:
  ```bash
  FIRESTORE_ADMIN_ENABLED=true
  FIREBASE_PROJECT_ID="<your-gcp-project-id>"
  FIREBASE_DATABASE_ID="(default)" # or your named database ID
  ```
  When `FIRESTORE_ADMIN_ENABLED=true`, all rate limits, daily/monthly usage quotas, dynamic sessions, progress, and leaderboard updates execute atomically via Firestore transactions across all Cloud Run instances.

---

## 3. Secret Manager & Environment Configuration

Never bake secrets into Docker images or source files. Store `GEMINI_API_KEY` in Google Secret Manager:
```bash
gcloud secrets create GEMINI_API_KEY --replication-policy="automatic"
printf "%s" "$GEMINI_API_KEY" | gcloud secrets versions add GEMINI_API_KEY --data-file=-

gcloud secrets add-iam-policy-binding GEMINI_API_KEY \
  --member="serviceAccount:<cloud-run-sa>@<project-id>.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

---

## 4. Cloud Armor Edge Rate Limiting & Abuse Protection

Because in-memory/per-instance IP throttles do not stop volumetric L7 floods at the network edge, place Cloud Run behind a Global External Application Load Balancer with a **Google Cloud Armor** security policy:

```bash
# Create security policy
gcloud compute security-policies create breachroom-edge-policy \
  --description="Rate limit dynamic challenge generation & block OWASP scanners"

# Throttle unauthenticated bursts against /api/dynamic-challenges/generate (e.g., 15 req/min per IP)
gcloud compute security-policies rules create 1000 \
  --security-policy=breachroom-edge-policy \
  --expression="request.path.matches('/api/dynamic-challenges/.*')" \
  --action=throttle \
  --rate-limit-threshold-count=15 \
  --rate-limit-threshold-interval-sec=60 \
  --conform-action=allow \
  --exceed-action=deny-429 \
  --enforce-on-key=IP

# Enable preconfigured WAF rules (SQLi & XSS)
gcloud compute security-policies rules create 2000 \
  --security-policy=breachroom-edge-policy \
  --expression="evaluatePreconfiguredWaf('sqli-v33-stable') || evaluatePreconfiguredWaf('xss-v33-stable')" \
  --action=deny-403
```

---

## 5. Build, Production Startup & Cloud Run Deployment

### Build & Startup Verification
```bash
npm install
npm run build   # Builds Vite client into dist/ AND compiles server.ts -> dist-server/server.js
npm start       # Runs NODE_ENV=production node dist-server/server.js (binds 0.0.0.0:$PORT)
```

### Cloud Run Settings
- **Container Startup**: `npm start` (`NODE_ENV=production node dist-server/server.js`)
- **Port**: Express honors `process.env.PORT` (Cloud Run injects `8080`) and binds `0.0.0.0`.
- **Recommended Scaling & Limits**:
  - `--concurrency=80`
  - `--cpu=1 --memory=512Mi`
  - `--min-instances=1` (eliminates cold-start latency for dynamic labs)
  - `--max-instances=20`
  - `--timeout=60s` (must exceed `GEMINI_TIMEOUT_MS=45000`)
  - `--ingress=internal-and-cloud-load-balancing` (when fronted by Cloud Armor)

---

## 6. Firestore TTL, Backups & Data Retention

- **Dynamic Session TTL**: `createDynamicSession` stores `expiresAtTimestamp` on `/dynamicSessions/{sessionId}`. Enable a Firestore TTL policy on field `expiresAtTimestamp` so expired sessions and private rubrics are purged automatically without extra read costs.
- **Rate-Limit Bucket TTL**: Enable a Firestore TTL policy on field `expiresAt` in `/rateLimits`.
- **Backups (PITR)**: Enable **Firestore Point-in-Time Recovery (PITR)** (7-day retention) plus scheduled daily exports to a versioned Cloud Storage bucket (`gs://<project>-firestore-backups`) for `/users`, `/entitlements`, and `/leaderboard`.

---

## 7. Future Subscription / Stripe Billing Integration Blueprint

Quota enforcement and tier gating already run through `server/entitlements.ts` (`guest`, `free`, `pro`) and `/entitlements/{uid}` (strictly read-only to clients in `firestore.rules`).

To activate paid subscriptions later:
1. Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in Secret Manager.
2. Add `POST /api/billing/checkout` (authenticated) to create a Stripe Checkout Session tied to `metadata.uid`.
3. Add `POST /api/billing/webhook` (mounted with `express.raw({ type: 'application/json' })` **before** `express.json()`) to verify `Stripe-Signature`, store processed `event.id` values idempotently in a server-only `/billingWebhookEvents/{eventId}` collection, and update `/entitlements/{uid}` (`tier: 'pro'`, `status: 'active' | 'past_due' | 'canceled'`, `currentPeriodEnd`, `stripeCustomerId`, `stripeSubscriptionId`) inside a Firestore transaction.
4. No UI billing code or Stripe SDK keys should ever live in `src/`.
