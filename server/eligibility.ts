import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  ELIGIBILITY_COOKIE_NAME,
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_POLICY_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
} from '../shared/eligibility';
import type { ServerConfig } from './config';

const TOKEN_PREFIX = 'bre1';
const NONPROD_FALLBACK_ELIGIBILITY_KEY = 'breachroom-local-dev-eligibility-key-v1';
const GUEST_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days
const USER_TOKEN_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days

export interface UserEligibilityRecord {
  uid: string;
  confirmed: true;
  confirmedAt: string;
  policyVersion: string;
  updatedAt: string;
}

export interface EligibilityTokenPayload {
  v: 1;
  subType: 'guest' | 'user';
  uid?: string;
  confirmed: true;
  confirmedAt: string;
  policyVersion: string;
  iat: number;
  exp: number;
}

export interface EligibilityStoreReaderWriter {
  getUserEligibility(uid: string): Promise<UserEligibilityRecord | null>;
  setUserEligibility(
    uid: string,
    record: Omit<UserEligibilityRecord, 'uid' | 'updatedAt'> & { updatedAt?: string }
  ): Promise<UserEligibilityRecord>;
}

function deriveSigningKey(rawSecret: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`breachroom-eligibility-v1:${rawSecret}`, 'utf8')
    .digest();
}

function getSigningKeys(config: ServerConfig): { primary: Buffer; all: Buffer[] } {
  const candidates: string[] = [];
  if (config.scenarioSealSecret) {
    candidates.push(config.scenarioSealSecret);
  }
  for (const prev of config.scenarioSealPreviousSecrets) {
    if (prev && !candidates.includes(prev)) {
      candidates.push(prev);
    }
  }
  if (config.geminiApiKey && !candidates.includes(config.geminiApiKey)) {
    candidates.push(config.geminiApiKey);
  }
  if (!config.isProduction && !candidates.includes(NONPROD_FALLBACK_ELIGIBILITY_KEY)) {
    candidates.push(NONPROD_FALLBACK_ELIGIBILITY_KEY);
  }
  if (candidates.length === 0) {
    // Production without SCENARIO_SEAL_SECRET or GEMINI_API_KEY: derive from project/metrics context
    const emergencySeed =
      config.metricsToken || config.firebaseProjectId || NONPROD_FALLBACK_ELIGIBILITY_KEY;
    candidates.push(emergencySeed);
  }
  const all = candidates.map((secret) => deriveSigningKey(secret));
  return { primary: all[0], all };
}

function toBase64Url(buf: Buffer | string): string {
  const raw = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf;
  return raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Buffer | null {
  if (!str || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  try {
    return Buffer.from(padded, 'base64');
  } catch {
    return null;
  }
}

export function signEligibilityToken(
  config: ServerConfig,
  params: {
    subType: 'guest' | 'user';
    uid?: string;
    confirmedAt: string;
    policyVersion?: string;
    nowMs?: number;
  }
): string {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.subType === 'user' ? USER_TOKEN_TTL_MS : GUEST_TOKEN_TTL_MS;
  const payload: EligibilityTokenPayload = {
    v: 1,
    subType: params.subType,
    ...(params.subType === 'user' && params.uid ? { uid: params.uid } : {}),
    confirmed: true,
    confirmedAt: params.confirmedAt,
    policyVersion: params.policyVersion ?? ELIGIBILITY_POLICY_VERSION,
    iat: nowMs,
    exp: nowMs + ttlMs,
  };
  const payloadEncoded = toBase64Url(JSON.stringify(payload));
  const { primary } = getSigningKeys(config);
  const sig = crypto
    .createHmac('sha256', primary)
    .update(`${TOKEN_PREFIX}.${payloadEncoded}`, 'utf8')
    .digest();
  return `${TOKEN_PREFIX}.${payloadEncoded}.${toBase64Url(sig)}`;
}

export function verifyEligibilityToken(
  config: ServerConfig,
  rawToken: string | null | undefined,
  options: {
    expectedSubType?: 'guest' | 'user';
    expectedUid?: string;
    requiredPolicyVersion?: string;
    nowMs?: number;
  } = {}
): EligibilityTokenPayload | null {
  if (typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;

  const [, payloadEncoded, sigEncoded] = parts;
  const providedSig = fromBase64Url(sigEncoded);
  if (!providedSig || providedSig.length !== 32) return null;

  const { all } = getSigningKeys(config);
  const signedInput = `${TOKEN_PREFIX}.${payloadEncoded}`;
  let signatureValid = false;
  for (const key of all) {
    const expectedSig = crypto.createHmac('sha256', key).update(signedInput, 'utf8').digest();
    if (
      expectedSig.length === providedSig.length &&
      crypto.timingSafeEqual(expectedSig, providedSig)
    ) {
      signatureValid = true;
      break;
    }
  }
  if (!signatureValid) return null;

  const payloadBuf = fromBase64Url(payloadEncoded);
  if (!payloadBuf) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const p = parsed as Record<string, unknown>;
  if (p.v !== 1 || p.confirmed !== true) return null;
  if (p.subType !== 'guest' && p.subType !== 'user') return null;
  if (typeof p.confirmedAt !== 'string' || !Number.isFinite(Date.parse(p.confirmedAt))) {
    return null;
  }
  if (typeof p.policyVersion !== 'string' || !p.policyVersion.trim()) return null;
  if (typeof p.iat !== 'number' || typeof p.exp !== 'number') return null;

  const nowMs = options.nowMs ?? Date.now();
  if (p.exp <= nowMs) return null;

  const requiredPolicy = options.requiredPolicyVersion ?? ELIGIBILITY_POLICY_VERSION;
  if (p.policyVersion !== requiredPolicy) return null;

  if (options.expectedSubType && p.subType !== options.expectedSubType) {
    return null;
  }
  if (p.subType === 'user') {
    if (typeof p.uid !== 'string' || !p.uid.trim()) return null;
    if (options.expectedUid && p.uid !== options.expectedUid) return null;
  }

  return {
    v: 1,
    subType: p.subType,
    ...(typeof p.uid === 'string' ? { uid: p.uid } : {}),
    confirmed: true,
    confirmedAt: p.confirmedAt,
    policyVersion: p.policyVersion,
    iat: p.iat,
    exp: p.exp,
  };
}

export function extractEligibilityTokenFromRequest(req: Request): string | null {
  const headerToken = req.header(ELIGIBILITY_TOKEN_HEADER);
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const cookieHeader = req.header('cookie');
  if (typeof cookieHeader === 'string' && cookieHeader) {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const name = pair.slice(0, idx).trim();
      if (name === ELIGIBILITY_COOKIE_NAME) {
        const value = pair.slice(idx + 1).trim();
        if (value) {
          try {
            return decodeURIComponent(value);
          } catch {
            return value;
          }
        }
      }
    }
  }
  return null;
}

export function buildEligibilityCookieHeader(token: string, req: Request): string {
  const maxAgeSeconds = Math.floor(GUEST_TOKEN_TTL_MS / 1000);
  const isHttps =
    req.secure ||
    req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https';
  const parts = [
    `${ELIGIBILITY_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export async function resolveRequestEligibility(
  req: Request,
  config: ServerConfig,
  store: EligibilityStoreReaderWriter
): Promise<{
  eligible: boolean;
  confirmedAt: string | null;
  policyVersion: string | null;
  scope: 'user' | 'guest';
  token?: string;
}> {
  const rawToken = extractEligibilityTokenFromRequest(req);

  if (req.authUser?.uid) {
    const uid = req.authUser.uid;
    const stored = await store.getUserEligibility(uid);
    if (stored && stored.confirmed === true && stored.policyVersion === ELIGIBILITY_POLICY_VERSION) {
      const token = signEligibilityToken(config, {
        subType: 'user',
        uid,
        confirmedAt: stored.confirmedAt,
        policyVersion: stored.policyVersion,
      });
      return {
        eligible: true,
        confirmedAt: stored.confirmedAt,
        policyVersion: stored.policyVersion,
        scope: 'user',
        token,
      };
    }

    // Starter Tier / cross-instance resilience: accept a valid server-signed USER token
    // strictly bound to this authenticated uid (never a guest token!).
    const verifiedUserToken = verifyEligibilityToken(config, rawToken, {
      expectedSubType: 'user',
      expectedUid: uid,
      requiredPolicyVersion: ELIGIBILITY_POLICY_VERSION,
    });
    if (verifiedUserToken) {
      await store
        .setUserEligibility(uid, {
          confirmed: true,
          confirmedAt: verifiedUserToken.confirmedAt,
          policyVersion: verifiedUserToken.policyVersion,
        })
        .catch(() => {});
      return {
        eligible: true,
        confirmedAt: verifiedUserToken.confirmedAt,
        policyVersion: verifiedUserToken.policyVersion,
        scope: 'user',
        token: rawToken ?? undefined,
      };
    }

    return {
      eligible: false,
      confirmedAt: null,
      policyVersion: null,
      scope: 'user',
    };
  }

  // Guest path: strictly verify server-signed guest eligibility token
  const verifiedGuestToken = verifyEligibilityToken(config, rawToken, {
    expectedSubType: 'guest',
    requiredPolicyVersion: ELIGIBILITY_POLICY_VERSION,
  });
  if (verifiedGuestToken) {
    return {
      eligible: true,
      confirmedAt: verifiedGuestToken.confirmedAt,
      policyVersion: verifiedGuestToken.policyVersion,
      scope: 'guest',
    };
  }

  return {
    eligible: false,
    confirmedAt: null,
    policyVersion: null,
    scope: 'guest',
  };
}

export function createRequireEligibilityMiddleware(
  config: ServerConfig,
  store: EligibilityStoreReaderWriter
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const status = await resolveRequestEligibility(req, config, store);
      if (!status.eligible) {
        res.status(403).json({
          error:
            'You must confirm that you are at least 18 years old before accessing Breachroom gameplay and AI services.',
          errorCode: ELIGIBILITY_ERROR_CODE,
          requiredPolicyVersion: ELIGIBILITY_POLICY_VERSION,
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
