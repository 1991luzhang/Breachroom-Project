import type { Express } from 'express';
import supertest from 'supertest';
import {
  ELIGIBILITY_POLICY_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  type EligibilityStatusResponse,
} from '../../shared/eligibility';

const appTokenCache = new WeakMap<Express, Map<string, string | null>>();

function getTokenCache(app: Express): Map<string, string | null> {
  let cache = appTokenCache.get(app);
  if (!cache) {
    cache = new Map<string, string | null>();
    appTokenCache.set(app, cache);
  }
  return cache;
}

/**
 * Confirms 18+ eligibility for a guest session through the real
 * POST /api/eligibility/confirm endpoint and returns the signed token.
 */
export async function confirmGuestEligibility(app: Express): Promise<string> {
  const res = await supertest(app)
    .post('/api/eligibility/confirm')
    .send({ confirmed: true, policyVersion: ELIGIBILITY_POLICY_VERSION });
  if (res.status !== 200 || typeof res.body?.token !== 'string') {
    throw new Error(
      `Failed to confirm guest eligibility in test helper (status=${res.status}): ${JSON.stringify(res.body)}`
    );
  }
  return res.body.token as string;
}

/**
 * Confirms 18+ eligibility for an authenticated user through the real
 * POST /api/eligibility/confirm endpoint and returns the signed token (or null if auth failed).
 */
export async function confirmUserEligibility(
  app: Express,
  authorizationHeader: string
): Promise<string | null> {
  const res = await supertest(app)
    .post('/api/eligibility/confirm')
    .set('Authorization', authorizationHeader)
    .send({ confirmed: true, policyVersion: ELIGIBILITY_POLICY_VERSION });
  if (res.status !== 200 || typeof res.body?.token !== 'string') {
    return null;
  }
  return res.body.token as string;
}

async function resolveCachedToken(app: Express, authHeader?: string): Promise<string | null> {
  const cache = getTokenCache(app);
  const key = authHeader ? `auth:${authHeader}` : 'guest';
  if (cache.has(key)) {
    return cache.get(key) ?? null;
  }
  const token = authHeader
    ? await confirmUserEligibility(app, authHeader)
    : await confirmGuestEligibility(app);
  cache.set(key, token);
  return token;
}

function getHeaderCaseInsensitive(
  req: supertest.Test,
  headerName: string
): string | undefined {
  const direct = req.get(headerName);
  if (typeof direct === 'string' && direct.length > 0) return direct;
  const lower = req.get(headerName.toLowerCase());
  if (typeof lower === 'string' && lower.length > 0) return lower;
  return undefined;
}

/**
 * Drop-in test-only supertest wrapper for pre-existing feature tests that are not testing
 * the 18+ eligibility gate itself. Before dispatching a request, it confirms eligibility
 * via the real POST /api/eligibility/confirm endpoint for that actor (guest or Bearer user)
 * and attaches the real signed X-Eligibility-Token header.
 *
 * Invalid Bearer tokens do not receive a token so auth-failure assertions (401) behave identically.
 * Never used in production code.
 */
export function eligibleRequest(app: Express): ReturnType<typeof supertest> {
  const agent = supertest(app);
  const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

  const wrapped: Record<string, unknown> = {};
  for (const method of methods) {
    wrapped[method] = (url: string) => {
      const testReq = agent[method](url);
      const originalEnd = testReq.end.bind(testReq);
      let patched = false;

      testReq.end = ((cb?: (err: unknown, res: supertest.Response) => void) => {
        if (patched) {
          return originalEnd(cb);
        }
        patched = true;

        const existingEligibilityHeader = getHeaderCaseInsensitive(
          testReq,
          ELIGIBILITY_TOKEN_HEADER
        );
        const existingCookie = getHeaderCaseInsensitive(testReq, 'Cookie');
        if (
          existingEligibilityHeader ||
          (existingCookie && existingCookie.includes('breachroom_eligibility=')) ||
          url.startsWith('/api/eligibility/')
        ) {
          return originalEnd(cb);
        }

        const authHeader = getHeaderCaseInsensitive(testReq, 'Authorization');
        resolveCachedToken(app, authHeader)
          .then((token) => {
            if (token) {
              testReq.set(ELIGIBILITY_TOKEN_HEADER, token);
            }
            originalEnd(cb);
          })
          .catch((err) => {
            if (cb) cb(err, undefined as unknown as supertest.Response);
          });
        return testReq;
      }) as typeof testReq.end;

      return testReq;
    };
  }

  return wrapped as unknown as ReturnType<typeof supertest>;
}

/**
 * Helper for UI tests that mock window.fetch and test post-gate App features.
 * Returns a standard 200 Response for /api/eligibility/status and /api/eligibility/confirm,
 * or null if the URL is not an eligibility endpoint.
 */
export function maybeMockEligibilityFetchResponse(
  url: string,
  options?: { scope?: 'guest' | 'user' }
): Response | null {
  if (!url.includes('/api/eligibility/status') && !url.includes('/api/eligibility/confirm')) {
    return null;
  }
  const payload: EligibilityStatusResponse = {
    eligible: true,
    confirmedAt: '2026-12-20T00:00:00.000Z',
    policyVersion: ELIGIBILITY_POLICY_VERSION,
    requiredPolicyVersion: ELIGIBILITY_POLICY_VERSION,
    scope: options?.scope ?? 'guest',
    token: 'bre1.test-ui-mock-eligibility-token',
  };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
