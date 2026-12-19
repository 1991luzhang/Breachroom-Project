import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig, type ServerConfig } from '../server/config';
import {
  poolScenarioToGeneratedData,
  SEED_FALLBACK_POOL_SCENARIOS,
  selectBestFallbackScenario,
  type ValidatedPoolScenario,
} from '../server/fallbackPool';
import {
  createGeminiGateway,
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  type GeneratedScenarioData,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  buildScenarioSignature,
  compareScenarioSignatures,
  DEFAULT_CLIENT_ENCOUNTER_PAYLOAD_MAX_BYTES,
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  prepareEncounterSignaturesForRequest,
  type EncounterScenarioSignature,
} from '../shared/scenarioFingerprint';
import {
  classifyDynamicGenerationError,
  CUSTOMER_DUPLICATE_DETECTED_MESSAGE,
  CUSTOMER_PAYLOAD_TOO_LARGE_MESSAGE,
  CUSTOMER_POOL_EXHAUSTED_MESSAGE,
  CUSTOMER_PROVIDER_LIMITATION_MESSAGE,
  GenerateChallengeError,
} from '../src/utils/dynamicChallenges';
import { withRawSelectionTasks } from './helpers/dynamicSelectionFixture';

const EXTENSIVE_USERS: Record<
  string,
  { uid: string; email: string; name: string; emailVerified: boolean }
> = {
  'tok-dev-verified': {
    uid: 'uid-dev-breachroom',
    email: 'breachroom2026@gmail.com',
    name: 'Developer Lead',
    emailVerified: true,
  },
  'tok-regular-verified': {
    uid: 'uid-regular-analyst',
    email: 'analyst@example.com',
    name: 'SOC Analyst',
    emailVerified: true,
  },
};

const fakeVerifier: TokenVerifier = async (token: string) => {
  const user = EXTENSIVE_USERS[token];
  if (!user) throw new Error('Invalid test token');
  return user;
};

const ALL_DIFFICULTIES: Array<'Easy' | 'Medium' | 'Hard' | 'Expert'> = [
  'Easy',
  'Medium',
  'Hard',
  'Expert',
];

const CROSS_DOMAINS = [
  'SQL Injection & AppSec',
  'Cloud Networking and IAM',
  'Kubernetes and Container Network Security',
  'Identity & JWT',
  'PKI and Certificate Management',
  'Packet Forensics',
  'Incident Response and Digital Forensics',
  'Supply Chain Security',
];

const WORD_SYLLABLES = [
  'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel',
  'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar', 'papa',
  'quebec', 'romeo', 'sierra', 'tango', 'uniform', 'victor', 'whiskey', 'xray',
  'yankee', 'zulu',
];

function uniqueTagForIndex(index: number): string {
  const a = WORD_SYLLABLES[index % WORD_SYLLABLES.length];
  const b = WORD_SYLLABLES[Math.floor(index / WORD_SYLLABLES.length) % WORD_SYLLABLES.length];
  const c =
    WORD_SYLLABLES[
      Math.floor(index / (WORD_SYLLABLES.length * WORD_SYLLABLES.length)) % WORD_SYLLABLES.length
    ];
  // Concatenated unique compound word guarantees distinct token & canonical hash per index
  return `vec${c}${b}${a}`;
}

function makeEncounterSignature(
  index: number,
  options: {
    domain?: string;
    difficulty?: 'Easy' | 'Medium' | 'Hard' | 'Expert';
    verbose?: boolean;
  } = {}
): EncounterScenarioSignature {
  const domain = options.domain ?? CROSS_DOMAINS[index % CROSS_DOMAINS.length];
  const difficulty = options.difficulty ?? ALL_DIFFICULTIES[index % ALL_DIFFICULTIES.length];
  const tag = uniqueTagForIndex(index);
  const altTag = `${tag}ops`;
  const sigWords = Array.from({ length: 18 }, (_, k) => `${tag}tok${WORD_SYLLABLES[k]}`).join(' ');
  const verboseSummary = options.verbose
    ? `Investigate historical incident ${tag} (${altTag}) involving ${domain} edge gateway telemetry, compromised workload tokens, lateral privilege escalation, and rotation verification across production clusters.`.repeat(
        2
      )
    : `Investigate historical incident ${tag} involving ${domain}`;

  const built = buildScenarioSignature({
    id: `hist-${index}-${tag}`,
    title: `Historical Scenario ${tag}: ${domain} Anomaly`,
    domain,
    difficulty,
    briefing: `Incident ${tag} (${altTag}) affected ${domain} cluster node. ${sigWords}`,
    objective: `Identify the root cause vector ${tag} in ${domain}. ${sigWords}`,
    evidence: [
      {
        category: 'Log',
        content: `log artifact ${tag} ${sigWords} domain=${domain} src=192.0.2.${(index % 250) + 1}`,
      },
      {
        category: 'Config',
        content: `audit trail ${altTag} ${sigWords}`,
      },
    ],
    expectedAnswer: `Contain ${tag} service and rotate credential ${altTag} ${sigWords}`,
    seenAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
  });
  return {
    ...built,
    summary: verboseSummary.slice(0, 420),
  };
}

function makeFreshScenario(domain: string, title: string): GeneratedScenarioData {
  const baseSeed =
    SEED_FALLBACK_POOL_SCENARIOS.find((s) => s.difficulty === 'Medium' && s.domain === domain) ??
    SEED_FALLBACK_POOL_SCENARIOS.find((s) => s.difficulty === 'Medium')!;
  const cloned = poolScenarioToGeneratedData(baseSeed);
  return {
    ...cloned,
    incidentId: `INC-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    title,
    domain,
    tokensUsed: 420,
  };
}

describe('Extensive Encounter History (0 / 90 / 300), Size Bounds, Developer Parity & Error UX', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createEnv(overrides: Partial<ServerConfig> = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-history-'));
    tempDirs.push(dir);
    const config = loadServerConfig({
      dataDir: dir,
      geminiApiKey: 'test-key-present',
      fallbackChallengePoolEnabled: true,
      validatedPoolInstantServe: true,
      poolAutoReplenishEnabled: false,
      rateLimitGenPerMin: 60,
      ...overrides,
    });
    const logger = new StructuredLogger(false);
    const metrics = new MetricsRegistry();
    const store = new LocalAtomicStore(config);
    return { config, logger, metrics, store };
  }

  describe('Client encounter history optimization without data loss', () => {
    it.each([0, 90, 300])(
      'keeps full priority coverage and bounded serialized size for %i encountered challenges',
      (historyCount) => {
        const allEntries = Array.from({ length: historyCount }, (_, idx) =>
          makeEncounterSignature(idx, {
            domain:
              idx < 10 && historyCount > 0
                ? 'Kubernetes and Container Network Security'
                : CROSS_DOMAINS[idx % CROSS_DOMAINS.length],
            difficulty: 'Medium',
            verbose: true,
          })
        );

        const prepared = prepareEncounterSignaturesForRequest(allEntries, {
          targetDomain: 'Kubernetes and Container Network Security',
          targetDifficulty: 'Medium',
        });

        expect(prepared.length).toBe(Math.min(historyCount, MAX_ENCOUNTER_HISTORY_ENTRIES));
        const serializedBytes = new TextEncoder().encode(JSON.stringify(prepared)).length;
        expect(serializedBytes).toBeLessThanOrEqual(DEFAULT_CLIENT_ENCOUNTER_PAYLOAD_MAX_BYTES);

        if (historyCount > 0) {
          // Target-domain entries appear first and retain full token signatures + summary context
          expect(prepared[0].domain).toBe('Kubernetes and Container Network Security');
          expect(prepared[0].objSig.length).toBeGreaterThan(0);
          expect(prepared[0].evSig.length).toBeGreaterThan(0);
          expect(prepared[0].summary.length).toBeGreaterThan(0);
          expect(prepared[0].summary.length).toBeLessThanOrEqual(180);
        }

        // Source history array remains completely intact (no deletion/mutation)
        expect(allEntries).toHaveLength(historyCount);
      }
    );
  });

  describe('Backend bounded request size allowance & 0 / 90 / 300 history generation', () => {
    it.each([0, 90, 300])(
      'accepts %i full-sized encounteredSignatures on /generate and /generate-stream without HTTP 413',
      async (historyCount) => {
        const env = createEnv({
          aiReviewMode: 'off',
          generationPipelineMode: 'single_pass',
          quotaFreeDaily: 10,
          quotaFreeMonthly: 50,
          rateLimitGenPerMin: 30,
        });

        let seq = 0;
        const targetDomain = 'Supply Chain Security';
        const gemini = createGeminiGateway(env.config, env.logger, env.metrics, async () => {
          seq += 1;
          const scenario = makeFreshScenario(
            targetDomain,
            `Fresh Live Scenario ${uniqueTagForIndex(seq + 1000)} (history=${historyCount})`
          );
          return {
            text: JSON.stringify(withRawSelectionTasks(scenario, 'Medium')),
            usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 500 },
          } as never;
        });

        const { app } = await createApp({
          ...env,
          gemini,
          tokenVerifier: fakeVerifier,
          enableFrontendMiddleware: false,
        });

        // Raw verbose signatures > 64KB for 90 and 300 entries to prove endpoint-specific 512kb cap works
        const rawEncountered = Array.from({ length: historyCount }, (_, idx) =>
          makeEncounterSignature(idx, {
            domain: 'SQL Injection & AppSec',
            difficulty: 'Hard',
            verbose: true,
          })
        );
        if (historyCount >= 90) {
          const rawBytes = Buffer.byteLength(JSON.stringify({ encounteredSignatures: rawEncountered }));
          expect(rawBytes).toBeGreaterThan(64 * 1024);
        }

        // Also seed server store with those same histories (ensuring saved store integrity)
        if (rawEncountered.length > 0) {
          await env.store.recordEncounterScenarioSignatures('user:uid-dev-breachroom', rawEncountered);
        }

        const genRes = await request(app)
          .post('/api/dynamic-challenges/generate')
          .set('Authorization', 'Bearer tok-dev-verified')
          .send({
            difficulty: 'Medium',
            domain: targetDomain,
            forceFresh: true,
            encounteredSignatures: rawEncountered,
          });

        expect(genRes.status).toBe(200);
        expect(genRes.body.domain).toBe(targetDomain);

        const devEntRes = await request(app)
          .get('/api/account/entitlements')
          .set('Authorization', 'Bearer tok-dev-verified');
        expect(devEntRes.status).toBe(200);
        expect(devEntRes.body.isDeveloper).toBe(true);

        // Stream endpoint also succeeds cleanly with prepared 0/90/300 history
        const prepared = prepareEncounterSignaturesForRequest(rawEncountered, {
          targetDomain,
          targetDifficulty: 'Medium',
        });
        const streamRes = await request(app)
          .post('/api/dynamic-challenges/generate-stream')
          .set('Authorization', 'Bearer tok-regular-verified')
          .set('Accept', 'text/event-stream, application/json')
          .send({
            difficulty: 'Medium',
            domain: targetDomain,
            forceFresh: true,
            encounteredSignatures: prepared,
          });

        expect(streamRes.status).toBe(200);
        expect(streamRes.text).toContain('event: complete');
        const completeMatch = streamRes.text.match(/event: complete\s+data: (.+)/);
        expect(completeMatch).not.toBeNull();
        const completedSession = JSON.parse(completeMatch![1]) as { sessionId?: string };
        expect(completedSession.sessionId).toBeDefined();

        // Confirm saved encounter ledger retained all seeded history + new scenario
        const storedHistory = await env.store.getEncounterScenarioSignatures(
          'user:uid-dev-breachroom'
        );
        expect(storedHistory.length).toBeGreaterThanOrEqual(historyCount);
      }
    );

    it('rejects oversized payloads >512kb on /generate with HTTP 413 payload_too_large while enforcing 64kb elsewhere', async () => {
      const env = createEnv({ aiReviewMode: 'off', generationPipelineMode: 'single_pass' });
      const { app } = await createApp({
        ...env,
        tokenVerifier: fakeVerifier,
        enableFrontendMiddleware: false,
      });

      const overGeneralCap = await request(app)
        .post('/api/dynamic-challenges/00000000-0000-4000-8000-000000000000/hints')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ pad: 'a'.repeat(80_000) }));
      expect(overGeneralCap.status).toBe(413);
      expect(overGeneralCap.body.errorCode).toBe('payload_too_large');

      const overDynamicCap = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-dev-verified')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ difficulty: 'Medium', pad: 'a'.repeat(600_000) }));
      expect(overDynamicCap.status).toBe(413);
      expect(overDynamicCap.body.errorCode).toBe('payload_too_large');
    });
  });

  describe('Duplicate detection & fallback pool fairness with 300 cross-domain entries', () => {
    it('prevents cross-domain false-positive duplicates across 300 entries while blocking same-domain clones', () => {
      const crossDomain300 = Array.from({ length: 300 }, (_, idx) =>
        buildScenarioSignature({
          id: `cross-${idx}`,
          title: `Unrelated Security Investigation ${uniqueTagForIndex(idx)}`,
          domain: 'SQL Injection & AppSec',
          difficulty: 'Medium',
          briefing:
            'Unauthorized API token privilege escalation kubernetes RBAC cluster secret lateral movement containment',
          objective:
            'Identify compromised service account permission escalation and rotate credentials immediately',
          evidence: [
            {
              category: 'Log',
              content: 'spiffe workload identity ingress cluster role binding secret reader',
            },
          ],
          expectedAnswer: 'Revoke service account role binding and enforce admission policy',
        })
      );

      const distinctTargetCandidate = makeFreshScenario(
        'Kubernetes and Container Network Security',
        'Rogue Sidecar Egress and RBAC Escalation'
      );
      const candidateSig = buildScenarioSignature({
        id: 'candidate-k8s',
        title: distinctTargetCandidate.title,
        domain: distinctTargetCandidate.domain,
        difficulty: 'Medium',
        briefing: distinctTargetCandidate.briefing,
        objective: distinctTargetCandidate.objective,
        evidence: distinctTargetCandidate.evidence,
        expectedAnswer: distinctTargetCandidate.expectedAnswer,
      });

      // Cross-domain entries sharing generic security keywords must NOT trigger fuzzy overlap match
      for (const hist of crossDomain300) {
        const cmp = compareScenarioSignatures(candidateSig, hist);
        expect(cmp.duplicate).toBe(false);
      }

      // Same-domain clone with identical identifiers/content MUST still trigger duplicate match
      const sameDomainClone = buildScenarioSignature({
        id: 'clone-k8s',
        title: 'Completely Renamed K8s Incident',
        domain: 'Kubernetes and Container Network Security',
        difficulty: 'Medium',
        briefing: distinctTargetCandidate.briefing,
        objective: distinctTargetCandidate.objective,
        evidence: distinctTargetCandidate.evidence,
        expectedAnswer: distinctTargetCandidate.expectedAnswer,
      });
      const sameDomainCmp = compareScenarioSignatures(candidateSig, sameDomainClone);
      expect(sameDomainCmp.duplicate).toBe(true);
    });
  });

  describe('Developer vs regular account model fallback parity', () => {
    it('routes breachroom2026@gmail.com through the exact same model failover chain and pool fallback as regular accounts', async () => {
      const targetDomain = 'Routing Security and BGP';
      const matchingPool = SEED_FALLBACK_POOL_SCENARIOS.find(
        (s) => s.difficulty === 'Hard' && s.domain === targetDomain
      );
      expect(matchingPool).toBeDefined();

      const runWithFreshEnv = async (userKey: 'dev' | 'regular', bearerToken: string) => {
        const modelsAttempted: string[] = [];
        const env = createEnv({
          geminiModel: 'gemini-3.5-flash-lite',
          geminiFallbackModels: ['gemini-2.5-flash'],
          aiReviewMode: 'off',
          generationPipelineMode: 'single_pass',
          quotaFreeDaily: 5,
          quotaFreeMonthly: 20,
        });

        const failoverGemini = createGeminiGateway(
          env.config,
          env.logger,
          env.metrics,
          async (params: { model: string }) => {
            modelsAttempted.push(params.model);
            if (params.model === 'gemini-3.5-flash-lite') {
              const busy = new Error('503 Service Unavailable') as Error & { status: number };
              busy.status = 503;
              throw busy;
            }
            const scenario = poolScenarioToGeneratedData(matchingPool!);
            scenario.title = `Failover Parity Incident (${userKey})`;
            scenario.incidentId = `INC-PARITY-${userKey}`;
            return {
              text: JSON.stringify(withRawSelectionTasks(scenario, 'Hard')),
              usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 400 },
            } as never;
          }
        );

        const { app } = await createApp({
          ...env,
          gemini: failoverGemini,
          tokenVerifier: fakeVerifier,
          enableFrontendMiddleware: false,
        });

        const res = await request(app)
          .post('/api/dynamic-challenges/generate')
          .set('Authorization', `Bearer ${bearerToken}`)
          .send({ difficulty: 'Hard', domain: targetDomain, forceFresh: true });

        const entRes = await request(app)
          .get('/api/account/entitlements')
          .set('Authorization', `Bearer ${bearerToken}`);

        return { res, entRes, modelsAttempted };
      };

      const devRun = await runWithFreshEnv('dev', 'tok-dev-verified');
      const regRun = await runWithFreshEnv('regular', 'tok-regular-verified');

      expect(devRun.res.status).toBe(200);
      expect(regRun.res.status).toBe(200);
      // Exact same failover model progression for verified developer & regular user
      expect(devRun.modelsAttempted).toEqual(['gemini-3.5-flash-lite', 'gemini-2.5-flash']);
      expect(regRun.modelsAttempted).toEqual(['gemini-3.5-flash-lite', 'gemini-2.5-flash']);
      expect(devRun.entRes.body.isDeveloper).toBe(true);
      expect(regRun.entRes.body.isDeveloper).toBe(false);
    });
  });

  describe('Accurate frontend error classification', () => {
    it('distinguishes HTTP 413, AI capacity failure, duplicate detection, and cached pool exhaustion', () => {
      // 1. JSON 413 payload_too_large
      const err413Json = classifyDynamicGenerationError(
        new GenerateChallengeError('Request payload exceeds maximum allowed size.', {
          status: 413,
          errorCode: 'payload_too_large',
          retryable: false,
        })
      );
      expect(err413Json.category).toBe('payload_too_large');
      expect(err413Json.title).toBe('Request Payload Limit Exceeded');
      expect(err413Json.message).toBe(CUSTOMER_PAYLOAD_TOO_LARGE_MESSAGE);
      expect(err413Json.canRetry).toBe(false);

      // 1b. Proxy HTML 413 without JSON errorCode still maps accurately (not AI Service Busy)
      const err413Proxy = classifyDynamicGenerationError(
        new GenerateChallengeError(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE, {
          status: 413,
          retryable: false,
        })
      );
      expect(err413Proxy.category).toBe('payload_too_large');
      expect(err413Proxy.title).toBe('Request Payload Limit Exceeded');

      // 2. AI capacity failure
      const errCapacity = classifyDynamicGenerationError(
        new GenerateChallengeError(CUSTOMER_PROVIDER_LIMITATION_MESSAGE, {
          status: 503,
          errorCode: 'service_outage',
          retryable: true,
        })
      );
      expect(errCapacity.category).toBe('provider_limitation');
      expect(errCapacity.title).toBe('AI Service Temporarily Busy');
      expect(errCapacity.message).toBe(CUSTOMER_PROVIDER_LIMITATION_MESSAGE);

      // 3. Duplicate detection exhaustion
      const errDuplicate = classifyDynamicGenerationError(
        new GenerateChallengeError(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE, {
          status: 503,
          errorCode: 'no_new_challenges_available',
          detailCode: 'duplicate_scenario',
          retryable: true,
        })
      );
      expect(errDuplicate.category).toBe('duplicate_detected');
      expect(errDuplicate.title).toBe('Duplicate Challenge Filtered');
      expect(errDuplicate.message).toBe(CUSTOMER_DUPLICATE_DETECTED_MESSAGE);
      expect(errDuplicate.suggestChangeSelection).toBe(true);

      // 4. Cached challenge pool exhaustion
      const errPool = classifyDynamicGenerationError(
        new GenerateChallengeError(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE, {
          status: 503,
          errorCode: 'no_new_challenges_available',
          detailCode: 'pool_exhausted',
          retryable: true,
        })
      );
      expect(errPool.category).toBe('no_unseen_challenge');
      expect(errPool.title).toBe('Cached Challenges Exhausted');
      expect(errPool.message).toBe(CUSTOMER_POOL_EXHAUSTED_MESSAGE);
      expect(errPool.suggestChangeSelection).toBe(true);
    });
  });

  describe('Legacy Firestore record resilience against undefined sort fields', () => {
    it('selectBestFallbackScenario and prepareEncounterSignaturesForRequest never throw when validatedAt or seenAt is missing', () => {
      const basePool = SEED_FALLBACK_POOL_SCENARIOS.find((s) => s.difficulty === 'Easy')!;
      const missingFieldPool: ValidatedPoolScenario[] = [
        {
          ...basePool,
          id: 'legacy-no-ts-1',
          title: 'Legacy Scenario Without Timestamp One',
          source: 'live_validated',
          validatedAt: undefined as unknown as string,
        },
        {
          ...basePool,
          id: 'legacy-no-ts-2',
          title: 'Legacy Scenario Without Timestamp Two',
          source: 'live_validated',
          validatedAt: undefined as unknown as string,
        },
      ];

      const chosen = selectBestFallbackScenario({
        pool: missingFieldPool,
        difficulty: 'Easy',
        completedKeys: new Set(),
        encounteredKeys: new Set(),
        requireUnseen: true,
      });
      expect(chosen).not.toBeNull();

      const legacySigs = [
        {
          ...makeEncounterSignature(0, { difficulty: 'Easy' }),
          seenAt: undefined as unknown as string,
          domain: undefined as unknown as string,
        },
        {
          ...makeEncounterSignature(1, { difficulty: 'Easy' }),
          seenAt: undefined as unknown as string,
        },
      ];
      const prepared = prepareEncounterSignaturesForRequest(legacySigs, {
        targetDifficulty: 'Easy',
      });
      expect(prepared).toHaveLength(2);
    });
  });
});
