# Breachroom Production Architecture & Deployment Guide

This guide documents how to run **Breachroom** safely in Google AI Studio during development and how to deploy it to Google Cloud Run with Firebase Authentication, Cloud Firestore, Secret Manager, and Cloud Armor.

---

## 1. Architecture & Security Overview

### Application Modes
1. **Campaign Mode (Preserved)**: All 10 original cybersecurity escape rooms (`src/components/puzzles/Room01Phishing.tsx`–`Room10SupplyChain.tsx`), `RoomWorkspace.tsx`, hints, Threat Feed, and achievements are preserved unchanged.
2. **Dynamic Challenge Mode**: Separate interactive workspace (`src/components/DynamicChallengeWorkspace.tsx`) backed by Express (`/api/dynamic-challenges/*`) and `@google/genai`.

### Key Security Controls Implemented
- **Server-Only Secrets**: `GEMINI_API_KEY` never leaves Express. Dynamic `expectedAnswer`, `evaluationCriteria`, `explanation`, unrevealed `hints`, and authoritative Campaign solutions remain strictly on the server (`server/campaignSpecs.ts` + `dynamicSessions` / `campaignSessions`).
- **Server-Validated Campaign Integrity**:
  - Starting a ranked room opens a server-side `CampaignSession` (`POST /api/campaign/rooms/:roomId/session`) after verifying prerequisite progression (`roomId === 1` or prior room completed).
  - Elapsed duration, hints revealed (`POST /api/campaign/sessions/:sessionId/hints`), and mistakes (`POST /api/campaign/sessions/:sessionId/mistake`) are tracked on the server.
  - Completion (`POST /api/campaign/rooms/:roomId/complete`) validates the submitted room solution via `verifyCampaignRoomSolution` inside an atomic transaction/lock, refuses replayed `sessionId` submissions (`HTTP 409`), ignores client-sent scores/telemetry, and never publishes migrated unverified local progress (`verified: false`) to the competitive global leaderboard.
- **Per-Attempt AI Cost, Quota & Concurrency Protection**:
  - `server/gemini.ts` enforces application-wide daily/monthly request and token budgets (`GLOBAL_GEMINI_DAILY_REQUESTS=500`, `GLOBAL_GEMINI_MONTHLY_REQUESTS=10000`, `GLOBAL_GEMINI_DAILY_TOKENS=1000000`, `GLOBAL_GEMINI_MONTHLY_TOKENS=20000000`) via atomic reservation (`reserveGlobalGeminiAttemptBudget`) and reconciliation (`reconcileGlobalGeminiAttemptBudget`) on **every actual Gemini API attempt, including internal retries and fallbacks**.
  - Ask Gemini tutoring defaults independently to cost-efficient Flash-Lite models (`GEMINI_MODEL_TUTOR=gemini-3.5-flash-lite`, `GEMINI_FALLBACK_MODELS_TUTOR=gemini-3.1-flash-lite,gemini-4-hydrogen`) with deterministic relevant-evidence selection and bounded history/output budgets.
  - Lightweight concurrency & budget prioritization reserves a slot (`MAX_CONCURRENT_GEMINI=5`) and small budget headroom for active Dynamic challenge grading so optional tutor requests cannot starve grading.
  - Subscription quotas (`QUOTA_GUEST_DAILY=1`, `QUOTA_GUEST_MONTHLY=5`, `QUOTA_FREE_DAILY=3`, `QUOTA_FREE_MONTHLY=30`, `QUOTA_PRO_DAILY=20`, `QUOTA_PRO_MONTHLY=300`; shared Ask Gemini tutor `QUOTA_TUTOR_GUEST_DAILY=3`, `QUOTA_TUTOR_GUEST_MONTHLY=15`, `QUOTA_TUTOR_FREE_DAILY=10`, `QUOTA_TUTOR_FREE_MONTHLY=100`, `QUOTA_TUTOR_PRO_DAILY=100`, `QUOTA_TUTOR_PRO_MONTHLY=1000`) are enforced strictly on the server while keeping Campaign Mode and Training Academy 100% playable without AI.
  - Timed-out, failed, and malformed AI responses charge conservative token estimates (`GEMINI_FAILURE_TOKEN_FLOOR` / prompt estimate, plus any late `usageMetadata` overshoot) because aborting an HTTP client call does not eliminate upstream model billing.
  - Concurrency slots remain held until the upstream SDK promise settles even after request timeouts.
- **Atomic Dynamic Session State Machine**: Sessions transition atomically (`active -> grading -> completed | failed`) inside store transactions/mutex locks. Simultaneous duplicate submissions are rejected with HTTP `409`, completed sessions return cached results with `0` extra points (`alreadySubmitted: true`), expired sessions return `410`, stale locks recover safely via `gradingLockExpiresAt` and `gradingLockId` checks, and transient grading failures respect `MAX_GRADING_RETRIES`.
- **Prompt Injection Defense**: Requested domains are allowlisted (`ALLOWED_DYNAMIC_DOMAINS`), untrusted player answers are isolated into separate `<UNTRUSTED_PLAYER_ANSWER>` content parts with strict `systemInstruction`, and responses are scrubbed with `scrubPrivateCriteriaLeak`.
- **Production Persistence Safeguards & Local Persistence Limitations**:
  - `validateStartupConfig` in `server/config.ts` prevents accidental startup in `NODE_ENV=production` with `MULTI_INSTANCE=true` (`REQUIRE_DISTRIBUTED_STORE=true`) and `FIRESTORE_ADMIN_ENABLED=false` unless `ALLOW_LOCAL_PERSISTENCE_IN_PRODUCTION=true` is explicitly set. Single-instance Cloud Run deployments without `FIRESTORE_ADMIN_ENABLED=true` start cleanly with a warning using `local-atomic` persistence (`./data`).
  - **Local persistence limitation**: When `FIRESTORE_ADMIN_ENABLED=false` (Firebase Starter / single-instance mode), quota counters, rate limits, and global AI budgets are stored atomically in local JSON files under `DATA_DIR`. On stateless/ephemeral container restarts without a persistent volume, local quota counters reset; across multiple container instances, each instance tracks local counters independently. Enable `FIRESTORE_ADMIN_ENABLED=true` with `roles/datastore.user` before scaling beyond one instance or when durable cross-restart quota enforcement is required on ephemeral containers.
  - `cleanupExpiredRecords` runs periodically (`CLEANUP_INTERVAL_MS`, default 10 minutes) and deletes expired `dynamicSessions`, expired `campaignSessions`, expired `rateLimits`, and obsolete non-global `usageQuotas` (`QUOTA_RETENTION_DAYS`, default 35 days) alongside native Firestore TTL policies.
- **Operational Observability**: Public `GET /api/health` exposes only minimal database readiness (`{ ok, status }`). Detailed runtime metrics, per-stage and per-model AI usage, fallback frequency, provider quota errors, average tokens, quota refunds, and reconciliation counters live behind protected `GET /api/metrics` (`METRICS_TOKEN` or verified `ADMIN_EMAILS`). Server logs scrub emails, UIDs, and bearer/JWT tokens.

---

## 2. Google Cloud & Firebase Project Setup

### A. Firebase Authentication Providers
In the Firebase Console for your GCP project (default fallback configured in `firebase-applet-config.json`):
1. Go to **Authentication -> Sign-in method**.
2. Enable **Google** provider and add your Cloud Run / custom domain to **Authorized domains**.
3. Enable **Email/Password** provider so operators can sign in or register directly without Google OAuth.

### B. Cloud Firestore Security Rules & Indexes
- Database schema blueprint: `firebase-blueprint.json`
- Hardened rules: `firestore.rules` (default-deny global safety net, strict field allowlists, `email_verified == true` enforcement on writes, owner UID immutability, server-only access on `/leaderboard`, `/entitlements`, `/dynamicSessions`, `/campaignSessions`, `/privateCriteria`, `/usageQuotas`, `/rateLimits`, `/userCampaignProgress`, and `/systemHealth`).
- Composite index & TTL definitions: `firestore.indexes.json`
  - Composite index on `leaderboard`: `roomsCleared` (`DESCENDING`), `score` (`DESCENDING`), `totalTimeSeconds` (`ASCENDING`).
- Validate and deploy rules and indexes:
  ```bash
  npm run lint:rules
  firebase deploy --only firestore:rules,firestore:indexes
  ```

### C. Exact Cloud Run Service Account & Firebase Admin IAM Configuration

#### AI Studio Development Mode vs. Production Cloud Run
- **AI Studio Development (`NODE_ENV=development`)**: Firebase Admin token verification (`verifyIdToken`) works with zero extra environment variables, and `FIRESTORE_ADMIN_ENABLED=false` uses `LocalAtomicStore` so no `PERMISSION_DENIED` IAM errors occur.
- **Production Multi-Instance / Cloud Run (`NODE_ENV=production`)**: Set `FIRESTORE_ADMIN_ENABLED=true` so all sessions, campaign state, rate limits, quotas, and leaderboard updates share Cloud Firestore across container instances.

#### Dedicated Cloud Run Runtime Service Account & IAM Roles
Create a least-privilege runtime service account (do **not** use the default Compute Engine editor account, and do **not** embed JSON key files in the container—Cloud Run automatically supplies Application Default Credentials via the metadata server):

```bash
export PROJECT_ID="<your-gcp-project-id>"
export REGION="us-east1"
export SA_NAME="breachroom-run-sa"
export SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

# 1. Create dedicated Cloud Run runtime service account
gcloud iam service-accounts create "$SA_NAME" \
  --project="$PROJECT_ID" \
  --display-name="Breachroom Cloud Run Runtime"

# 2. Grant Cloud Firestore read/write access (required when FIRESTORE_ADMIN_ENABLED=true)
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/datastore.user"

# 3. Grant Secret Manager access for GEMINI_API_KEY, ELIGIBILITY_SIGNING_SECRET, and optional METRICS_TOKEN
gcloud secrets add-iam-policy-binding GEMINI_API_KEY \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding ELIGIBILITY_SIGNING_SECRET \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor"
```

Notes on Firebase ID Token Verification (`verifyIdToken`):
- `firebase-admin/auth`'s `verifyIdToken` verifies Google RS256 public JWKS certificates over HTTPS and validates `aud == projectId` (`FIREBASE_PROJECT_ID`). It requires no broad project Admin IAM role at runtime.
- Ensure the Firebase Admin SDK initializes against the same `FIREBASE_PROJECT_ID` (and named `FIREBASE_DATABASE_ID` if not `(default)`) where your Cloud Firestore database lives.

---

## 3. Secret Manager & Environment Configuration

Never bake secrets into Docker images or source files. Store `GEMINI_API_KEY`, `ELIGIBILITY_SIGNING_SECRET` (required in production — server fails closed with HTTP `503` if missing), and optional `METRICS_TOKEN` in Google Secret Manager, and configure the same `ELIGIBILITY_SIGNING_SECRET` across both AI Studio **Preview** (`Settings -> Secrets`) and **Published** Cloud Run environments (using comma-separated `ELIGIBILITY_SIGNING_PREVIOUS_SECRETS` for zero-downtime key rotation):
```bash
gcloud secrets create GEMINI_API_KEY --project="$PROJECT_ID" --replication-policy="automatic"
printf "%s" "$GEMINI_API_KEY" | gcloud secrets versions add GEMINI_API_KEY --project="$PROJECT_ID" --data-file=-

gcloud secrets create ELIGIBILITY_SIGNING_SECRET --project="$PROJECT_ID" --replication-policy="automatic"
openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add ELIGIBILITY_SIGNING_SECRET --project="$PROJECT_ID" --data-file=-

gcloud secrets create METRICS_TOKEN --project="$PROJECT_ID" --replication-policy="automatic"
openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add METRICS_TOKEN --project="$PROJECT_ID" --data-file=-
```

Required production environment variables on Cloud Run:
```bash
NODE_ENV=production
FIRESTORE_ADMIN_ENABLED=true
MULTI_INSTANCE=true
FIREBASE_PROJECT_ID=ringed-bus-f6t0w
FIREBASE_DATABASE_ID=ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920
ALLOW_LOCAL_PERSISTENCE_IN_PRODUCTION=false
ALLOWED_ORIGINS=https://your-custom-domain.example
```

### Feedback Email Server Configuration (Bug Reports & Feature Requests)
Breachroom supports direct server-side delivery to `breachroom2026@gmail.com` via any one of these providers (if omitted, the UI falls back cleanly to a pre-filled `mailto:` draft):
- **Gmail SMTP (App Password)**: Set `GMAIL_APP_PASSWORD` (and optionally `GMAIL_USER`, defaulting to `breachroom2026@gmail.com`). Uses `smtp.gmail.com:465` over TLS.
- **Custom SMTP Server**: Set `SMTP_HOST`, `SMTP_PORT` (`465` TLS or `587` STARTTLS), `SMTP_USER`, `SMTP_PASS`, and optional `FEEDBACK_FROM_EMAIL`.
- **Resend / SendGrid APIs**: Set `RESEND_API_KEY` or `SENDGRID_API_KEY` (plus optional verified `FEEDBACK_FROM_EMAIL`).
- **Global Daily Limit**: Optionally configure `FEEDBACK_GLOBAL_DAILY_LIMIT` (defaults to `50` combined Bug Reports and Feature Requests per UTC day across all users, enforced atomically before delivery and monitored via `/api/metrics`).

Keep all email credentials in **AI Studio Settings -> Secrets** (dev) or **Google Secret Manager** (Cloud Run); never expose them to client `VITE_*` variables.

---

## 4. Cloud Armor Edge Rate Limiting & Abuse Protection

Because per-instance memory/DB throttles cannot stop volumetric L7 floods at the network edge, place Cloud Run behind a Global External Application Load Balancer with a **Google Cloud Armor** security policy:

```bash
gcloud compute security-policies create breachroom-edge-policy \
  --description="Rate limit dynamic challenge generation & block OWASP scanners"

gcloud compute security-policies rules create 1000 \
  --security-policy=breachroom-edge-policy \
  --expression="request.path.matches('/api/dynamic-challenges/.*')" \
  --action=throttle \
  --rate-limit-threshold-count=15 \
  --rate-limit-threshold-interval-sec=60 \
  --conform-action=allow \
  --exceed-action=deny-429 \
  --enforce-on-key=IP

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

### Deploy to Cloud Run
```bash
gcloud run deploy breachroom \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --source=. \
  --service-account="$SA_EMAIL" \
  --set-env-vars="NODE_ENV=production,FIRESTORE_ADMIN_ENABLED=true,MULTI_INSTANCE=true,FIREBASE_PROJECT_ID=ringed-bus-f6t0w,FIREBASE_DATABASE_ID=ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920,ALLOW_LOCAL_PERSISTENCE_IN_PRODUCTION=false" \
  --set-secrets="GEMINI_API_KEY=GEMINI_API_KEY:latest,ELIGIBILITY_SIGNING_SECRET=ELIGIBILITY_SIGNING_SECRET:latest,METRICS_TOKEN=METRICS_TOKEN:latest" \
  --concurrency=80 \
  --cpu=1 \
  --memory=512Mi \
  --min-instances=1 \
  --max-instances=20 \
  --timeout=60 \
  --ingress=internal-and-cloud-load-balancing
```

---

## 6. Firestore TTL, Backups & Data Retention

Enable native Cloud Firestore TTL policies (in addition to `cleanupExpiredRecords` background sweeps) on the designated database:
```bash
export DB_ID="ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920"

gcloud firestore fields ttls update expiresAtTimestamp --collection-group=dynamicSessions --database="$DB_ID" --enable-ttl
gcloud firestore fields ttls update expiresAtTimestamp --collection-group=campaignSessions --database="$DB_ID" --enable-ttl
gcloud firestore fields ttls update expiresAt --collection-group=rateLimits --database="$DB_ID" --enable-ttl
gcloud firestore fields ttls update expiresAtTimestamp --collection-group=usageQuotas --database="$DB_ID" --enable-ttl
gcloud firestore fields ttls update expiresAtTimestamp --collection-group=revokedGuestSessions --database="$DB_ID" --enable-ttl
```
Note: `__global_gemini__` and `__global_feedback__` intentionally omit `expiresAt` / `expiresAtTimestamp` so global billing and feedback ceilings are never removed by TTL or cleanup sweeps.

- **Backups (PITR)**: Enable **Firestore Point-in-Time Recovery (PITR)** (7-day retention) plus scheduled daily exports to a versioned Cloud Storage bucket (`gs://<project>-firestore-backups`) for `/users`, `/userCampaignProgress`, `/entitlements`, and `/leaderboard`.

---

## 7. Future Subscription / Stripe Billing Integration Blueprint

Quota enforcement and tier gating already run through `server/entitlements.ts` (`guest`, `free`, `pro`) and `/entitlements/{uid}` (strictly read-only to clients in `firestore.rules`).

To activate paid subscriptions later:
1. Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in Secret Manager.
2. Add `POST /api/billing/checkout` (authenticated) to create a Stripe Checkout Session tied to `metadata.uid`.
3. Add `POST /api/billing/webhook` (mounted with `express.raw({ type: 'application/json' })` **before** `express.json()`) to verify `Stripe-Signature`, store processed `event.id` values idempotently in a server-only `/billingWebhookEvents/{eventId}` collection, and update `/entitlements/{uid}` (`tier: 'pro'`, `status: 'active' | 'past_due' | 'canceled'`, `currentPeriodEnd`, `stripeCustomerId`, `stripeSubscriptionId`) inside a Firestore transaction.
4. Never store Stripe keys or billing logic in `src/`.
