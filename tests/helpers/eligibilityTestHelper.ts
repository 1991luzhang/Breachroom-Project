import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  MINIMUM_AGE_REQUIREMENT,
} from '../../shared/eligibility';

export function makeEligibilityStatusJson(params: {
  eligible: boolean;
  scope?: 'guest' | 'user';
}) {
  return {
    eligible: params.eligible,
    scope: params.scope ?? 'guest',
    requiredTermsVersion: CURRENT_TERMS_VERSION,
    requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
    minimumAge: MINIMUM_AGE_REQUIREMENT,
    acceptedTermsVersion: params.eligible ? CURRENT_TERMS_VERSION : null,
    acceptedPrivacyVersion: params.eligible ? CURRENT_PRIVACY_VERSION : null,
    acceptedAt: params.eligible ? new Date().toISOString() : null,
  };
}

export function makeEligibilityAcceptJson(scope: 'guest' | 'user' = 'guest') {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  return {
    eligible: true,
    scope,
    requiredTermsVersion: CURRENT_TERMS_VERSION,
    requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
    minimumAge: MINIMUM_AGE_REQUIREMENT,
    acceptedTermsVersion: CURRENT_TERMS_VERSION,
    acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
    acceptedAt: now,
    ...(scope === 'guest' ? { guestToken: 'bre1.test.token', expiresAt } : {}),
  };
}

export function tryHandleEligibilityMockFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Response | null {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof Request
        ? input.url
        : String(input);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const scope: 'guest' | 'user' = headers.get('Authorization') ? 'user' : 'guest';

  if (url.includes('/api/eligibility/status')) {
    const hasGuestToken = Boolean(headers.get('x-eligibility-token'));
    return new Response(
      JSON.stringify(makeEligibilityStatusJson({ eligible: scope === 'guest' && hasGuestToken, scope })),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
  if (url.includes('/api/eligibility/accept')) {
    return new Response(JSON.stringify(makeEligibilityAcceptJson(scope)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return null;
}

/**
 * Completes the Terms & Age Eligibility screen via real UI clicks
 * so full-App regression tests can proceed into Home and gameplay workflows.
 */
export async function completeEligibilityInTest(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByText('Verifying session...')).toBeNull();
  });

  const ageCheckbox = screen.queryByTestId('eligibility-age-checkbox');
  const termsCheckbox = screen.queryByTestId('eligibility-terms-checkbox');
  const continueBtn = screen.queryByTestId('eligibility-continue-btn');
  if (!ageCheckbox || !termsCheckbox || !continueBtn) {
    return;
  }

  const origFetch = globalThis.fetch;
  const wrappedFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof Request
          ? input.url
          : String(input);
    if (url.includes('/api/eligibility/accept')) {
      try {
        const res = await origFetch(input, init);
        if (res && typeof res.clone === 'function') {
          const data = await res.clone().json().catch(() => null);
          if (res.ok && data?.eligible === true) {
            return res;
          }
        }
      } catch {
        // Default jsdom fetch rejects relative URLs when a test does not stub fetch.
      }
      const headers = new Headers(init?.headers);
      const scope = headers.get('Authorization') ? 'user' : 'guest';
      return new Response(JSON.stringify(makeEligibilityAcceptJson(scope)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input, init);
  };

  globalThis.fetch = wrappedFetch;
  try {
    fireEvent.click(ageCheckbox);
    fireEvent.click(termsCheckbox);
    fireEvent.click(continueBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('eligibility-gate-screen')).toBeNull();
    });
  } finally {
    if (globalThis.fetch === wrappedFetch) {
      globalThis.fetch = origFetch;
    }
  }
}
