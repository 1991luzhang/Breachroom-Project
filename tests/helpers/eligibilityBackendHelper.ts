import type { Express } from 'express';
import request from 'supertest';
import type { TokenVerifier } from '../../server/auth';
import type { PersistenceStore } from '../../server/store';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  MINIMUM_AGE_REQUIREMENT,
} from '../../shared/eligibility';

export async function seedTestUsersEligibility(
  store: Pick<PersistenceStore, 'saveUserLegalAcceptance'>,
  uids: string | string[]
): Promise<void> {
  const list = Array.isArray(uids) ? uids : [uids];
  const now = new Date().toISOString();
  for (const uid of list) {
    await store.saveUserLegalAcceptance({
      uid,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      acceptedAt: now,
      updatedAt: now,
    });
  }
}

export async function acceptGuestEligibilityInTest(
  app: Express
): Promise<Record<string, string>> {
  const res = await request(app)
    .post('/api/eligibility/accept')
    .send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
  if (res.status !== 200 || !res.body?.guestToken) {
    throw new Error(`Failed to mint guest eligibility token in test (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return { [ELIGIBILITY_TOKEN_HEADER]: String(res.body.guestToken) };
}

export function wrapTokenVerifierWithTestEligibility(
  tokenVerifier: TokenVerifier,
  store: Pick<PersistenceStore, 'saveUserLegalAcceptance'>
): TokenVerifier {
  return async (token: string) => {
    const user = await tokenVerifier(token);
    await seedTestUsersEligibility(store, user.uid);
    return user;
  };
}

export function eligibleRequest(
  app: Express,
  guestHeaders: Record<string, string>
) {
  const base = request(app);
  return {
    get: (url: string) => base.get(url).set(guestHeaders),
    post: (url: string) => base.post(url).set(guestHeaders),
    put: (url: string) => base.put(url).set(guestHeaders),
    patch: (url: string) => base.patch(url).set(guestHeaders),
    delete: (url: string) => base.delete(url).set(guestHeaders),
    options: (url: string) => base.options(url).set(guestHeaders),
  };
}
