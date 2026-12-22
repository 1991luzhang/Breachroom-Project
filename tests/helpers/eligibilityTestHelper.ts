import { fireEvent, screen, waitFor } from '@testing-library/react';
import express from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { createApp as createRealApp, type AppDependencies } from '../../server/app';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  MINIMUM_AGE_REQUIREMENT,
} from '../../shared/eligibility';

export interface MockEligibilityFetchState {
  guestAccepted: boolean;
  guestToken: string;
  acceptedUids: Set<string>;
  requiredTermsVersion: string;
  requiredPrivacyVersion: string;
  failStatus: boolean;
  failAccept: boolean;
  acceptPayloads: Array<Record<string, unknown>>;
}

export function createMockEligibilityFetchState(overrides?: {
  guestAccepted?: boolean;
  guestToken?: string;
  acceptedUids?: Iterable<string>;
  requiredTermsVersion?: string;
  requiredPrivacyVersion?: string;
  failStatus?: boolean;
  failAccept?: boolean;
}): MockEligibilityFetchState {
  return {
    guestAccepted: overrides?.guestAccepted ?? false,
    guestToken: overrides?.guestToken ?? 'mock-guest-opaque-token-1234567890abcdef',
    acceptedUids: new Set<string>(overrides?.acceptedUids ?? []),
    requiredTermsVersion: overrides?.requiredTermsVersion ?? CURRENT_TERMS_VERSION,
    requiredPrivacyVersion: overrides?.requiredPrivacyVersion ?? CURRENT_PRIVACY_VERSION,
    failStatus: overrides?.failStatus ?? false,
    failAccept: overrides?.failAccept ?? false,
    acceptPayloads: [],
  };
}

function getHeaderCaseInsensitive(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  if (headers instanceof Headers) {
    return headers.get(name);
  }
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      if (k.toLowerCase() === target) return v;
    }
    return null;
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v);
  }
  return null;
}

/**
 * Handles `/api/eligibility/status` and `/api/eligibility/accept` inside jsdom UI test fetch mocks.
 * Returns null for non-eligibility URLs so callers fall through to their normal mocks.
 */
export function tryHandleEligibilityMockFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  state: MockEligibilityFetchState,
  resolveUid?: (authHeader: string | null) => string | null
): Response | null {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  if (!url.includes('/api/eligibility/')) return null;

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const authHeader = getHeaderCaseInsensitive(init?.headers, 'authorization');
  const guestHeader = getHeaderCaseInsensitive(init?.headers, ELIGIBILITY_TOKEN_HEADER);
  const uid = resolveUid
    ? resolveUid(authHeader)
    : authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim() || 'mock-auth-user'
      : null;

  if (url.includes('/api/eligibility/status')) {
    if (state.failStatus) {
      return json(
        {
          error: 'Unable to verify eligibility status right now. Please try again.',
          errorCode: 'eligibility_verification_unavailable',
          retryable: true,
        },
        503
      );
    }

    if (uid) {
      const eligible = state.acceptedUids.has(uid);
      return json({
        eligible,
        scope: 'user',
        requiredTermsVersion: state.requiredTermsVersion,
        requiredPrivacyVersion: state.requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedTermsVersion: eligible ? state.requiredTermsVersion : null,
        acceptedPrivacyVersion: eligible ? state.requiredPrivacyVersion : null,
        acceptedAt: eligible ? '2026-12-21T12:00:00.000Z' : null,
        expiresAt: null,
        requiresReacceptance: false,
        ...(eligible ? {} : { reason: 'missing' }),
      });
    }

    const eligible = state.guestAccepted || guestHeader === state.guestToken;
    return json({
      eligible,
      scope: 'guest',
      requiredTermsVersion: state.requiredTermsVersion,
      requiredPrivacyVersion: state.requiredPrivacyVersion,
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      acceptedTermsVersion: eligible ? state.requiredTermsVersion : null,
      acceptedPrivacyVersion: eligible ? state.requiredPrivacyVersion : null,
      acceptedAt: eligible ? '2026-12-21T12:00:00.000Z' : null,
      expiresAt: eligible ? '2026-12-22T12:00:00.000Z' : null,
      requiresReacceptance: false,
      ...(eligible ? {} : { reason: 'missing' }),
    });
  }

  if (url.includes('/api/eligibility/accept')) {
    let body: Record<string, unknown> = {};
    if (typeof init?.body === 'string' && init.body.trim()) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    state.acceptPayloads.push(body);

    if (state.failAccept) {
      return json(
        {
          error: 'Unable to save your eligibility confirmation right now. Please try again.',
          errorCode: 'eligibility_persistence_unavailable',
          retryable: true,
        },
        503
      );
    }

    if (body.ageConfirmed !== true || body.termsAccepted !== true) {
      return json(
        {
          error: 'Both confirmations are required.',
          errorCode: 'eligibility_confirmation_required',
        },
        400
      );
    }

    if (typeof body.termsVersion !== 'string' || typeof body.privacyVersion !== 'string') {
      return json(
        {
          error: 'Both termsVersion and privacyVersion must be explicitly provided.',
          errorCode: 'eligibility_version_required',
          requiredTermsVersion: state.requiredTermsVersion,
          requiredPrivacyVersion: state.requiredPrivacyVersion,
        },
        400
      );
    }

    if (
      body.termsVersion !== state.requiredTermsVersion ||
      body.privacyVersion !== state.requiredPrivacyVersion
    ) {
      return json(
        {
          error:
            'The Terms of Use or Privacy Policy version has changed. Please review and accept the latest version.',
          errorCode: 'eligibility_version_mismatch',
          requiredTermsVersion: state.requiredTermsVersion,
          requiredPrivacyVersion: state.requiredPrivacyVersion,
        },
        409
      );
    }

    const nowIso = '2026-12-21T12:00:00.000Z';
    if (uid) {
      state.acceptedUids.add(uid);
      return json({
        eligible: true,
        scope: 'user',
        termsVersion: state.requiredTermsVersion,
        privacyVersion: state.requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedAt: nowIso,
        expiresAt: null,
      });
    }

    state.guestAccepted = true;
    return json({
      eligible: true,
      scope: 'guest',
      termsVersion: state.requiredTermsVersion,
      privacyVersion: state.requiredPrivacyVersion,
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      acceptedAt: nowIso,
      expiresAt: '2026-12-22T12:00:00.000Z',
      guestToken: state.guestToken,
    });
  }

  return null;
}

/**
 * Completes the Terms & Age Eligibility screen via real UI clicks (async for Phase 1.6 server verification)
 * so full-App regression tests can proceed into Home and gameplay workflows.
 */
export async function completeEligibilityInTest(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByTestId('eligibility-checking-screen')).toBeNull();
  });

  const ageCheckbox = screen.queryByTestId('eligibility-age-checkbox');
  const termsCheckbox = screen.queryByTestId('eligibility-terms-checkbox');
  const continueBtn = screen.queryByTestId('eligibility-continue-btn');
  if (ageCheckbox && termsCheckbox && continueBtn) {
    fireEvent.click(ageCheckbox);
    fireEvent.click(termsCheckbox);
    fireEvent.click(continueBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('eligibility-gate-screen')).toBeNull();
    });
  }
}

/**
 * Test-only helper for pre-Phase-1.6 backend regression suites.
 * Calls the REAL `createApp`, acquires a real server-issued guest token via
 * `POST /api/eligibility/accept`, and seeds real `store.saveUserLegalAcceptance`
 * records for verified mock users — zero production bypasses.
 */
export async function createEligibleTestApp(deps: AppDependencies = {}) {
  const realBundle = await createRealApp(deps);
  const { app: realApp, store } = realBundle;

  let cachedGuestToken: string | null = null;
  const seededUids = new Set<string>();

  const wrapper = express();
  wrapper.use(async (req, _res, next) => {
    try {
      const authHeader = req.header('authorization') || '';
      if (authHeader.toLowerCase().startsWith('bearer ')) {
        if (deps.tokenVerifier) {
          const rawToken = authHeader.slice(7).trim();
          if (rawToken) {
            try {
              const user = await deps.tokenVerifier(rawToken);
              if (user?.uid && !seededUids.has(user.uid)) {
                seededUids.add(user.uid);
                const existing = await store.getUserLegalAcceptance(user.uid);
                if (!existing) {
                  const nowIso = new Date().toISOString();
                  await store.saveUserLegalAcceptance({
                    uid: user.uid,
                    minimumAge: MINIMUM_AGE_REQUIREMENT,
                    ageConfirmed: true,
                    termsAccepted: true,
                    privacyAcknowledged: true,
                    termsVersion: CURRENT_TERMS_VERSION,
                    privacyVersion: CURRENT_PRIVACY_VERSION,
                    acceptedAt: nowIso,
                    updatedAt: nowIso,
                  });
                }
              }
            } catch {
              // Let real app return 401 for invalid tokens
            }
          }
        }
      } else if (!req.header(ELIGIBILITY_TOKEN_HEADER)) {
        if (!cachedGuestToken) {
          const res = await request(realApp).post('/api/eligibility/accept').send({
            ageConfirmed: true,
            termsAccepted: true,
            termsVersion: CURRENT_TERMS_VERSION,
            privacyVersion: CURRENT_PRIVACY_VERSION,
          });
          if (res.status === 200 && typeof res.body?.guestToken === 'string') {
            cachedGuestToken = res.body.guestToken;
          }
        }
        if (cachedGuestToken) {
          req.headers[ELIGIBILITY_TOKEN_HEADER] = cachedGuestToken;
        }
      }
    } catch {
      // Never swallow errors from real app
    }
    next();
  });
  wrapper.use(realApp);

  return {
    ...realBundle,
    app: wrapper,
    rawApp: realApp,
  };
}
