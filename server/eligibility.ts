import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
  GUEST_ELIGIBILITY_TTL_MS,
  isCurrentLegalAcceptanceRecord,
  MINIMUM_AGE_REQUIREMENT,
} from '../shared/eligibility';
import type { ServerConfig } from './config';
import type { StructuredLogger } from './logger';
import type { PersistenceStore } from './store';

const GUEST_TOKEN_PREFIX = 'bre1';
const MAX_ELIGIBILITY_TOKEN_CHARS = 1024;
const EPHEMERAL_NONPROD_ELIGIBILITY_KEY = crypto.randomBytes(32).toString('base64url');

interface GuestEligibilityPayload {
  v: 1;
  scope: 'guest';
  tv: string;
  pv: string;
  minAge: number;
  iat: number;
  exp: number;
  jti: string;
}

export interface PolicyVersions {
  termsVersion: string;
  privacyVersion: string;
}

type EligibilitySigningConfig = Pick<ServerConfig, 'eligibilityTokenSecret' | 'isProduction'>;
type EligibilityVerifyConfig = Pick<
  ServerConfig,
  'eligibilityTokenSecret' | 'eligibilityTokenPreviousSecrets' | 'isProduction'
>;

function getPrimarySigningSecret(config: EligibilitySigningConfig): string {
  const configured =
    typeof config.eligibilityTokenSecret === 'string' ? config.eligibilityTokenSecret.trim() : '';
  if (configured) return configured;
  if (config.isProduction) {
    throw new Error(
      'ELIGIBILITY_TOKEN_SECRET must be configured in production for eligibility token signing.'
    );
  }
  return EPHEMERAL_NONPROD_ELIGIBILITY_KEY;
}

function getVerificationSecrets(config: EligibilityVerifyConfig): string[] {
  const secrets: string[] = [getPrimarySigningSecret(config)];
  if (Array.isArray(config.eligibilityTokenPreviousSecrets)) {
    for (const prev of config.eligibilityTokenPreviousSecrets) {
      const cleaned = typeof prev === 'string' ? prev.trim() : '';
      if (cleaned && !secrets.includes(cleaned)) {
        secrets.push(cleaned);
      }
    }
  }
  return secrets;
}

function signEncodedPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', `breachroom-eligibility-v1:${secret}`)
    .update(encodedPayload)
    .digest('base64url');
}

function constantTimeMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function mintGuestEligibilityToken(params: {
  config: EligibilitySigningConfig;
  termsVersion?: string;
  privacyVersion?: string;
  ttlMs?: number;
  nowMs?: number;
}): {
  token: string;
  acceptedAt: string;
  expiresAt: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = Math.max(60_000, params.ttlMs ?? GUEST_ELIGIBILITY_TTL_MS);
  const expMs = nowMs + ttlMs;
  const payload: GuestEligibilityPayload = {
    v: 1,
    scope: 'guest',
    tv: params.termsVersion ?? CURRENT_TERMS_VERSION,
    pv: params.privacyVersion ?? CURRENT_PRIVACY_VERSION,
    minAge: MINIMUM_AGE_REQUIREMENT,
    iat: nowMs,
    exp: expMs,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signEncodedPayload(encoded, getPrimarySigningSecret(params.config));
  return {
    token: `${GUEST_TOKEN_PREFIX}.${encoded}.${sig}`,
    acceptedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(expMs).toISOString(),
  };
}

export function verifyGuestEligibilityToken(
  token: unknown,
  options: {
    config: EligibilityVerifyConfig;
    requiredTermsVersion?: string;
    requiredPrivacyVersion?: string;
    nowMs?: number;
  }
): {
  valid: boolean;
  termsVersion: string | null;
  privacyVersion: string | null;
  acceptedAt: string | null;
  expiresAt: string | null;
} {
  const invalid = {
    valid: false,
    termsVersion: null,
    privacyVersion: null,
    acceptedAt: null,
    expiresAt: null,
  };
  if (typeof token !== 'string') return invalid;
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > MAX_ELIGIBILITY_TOKEN_CHARS) return invalid;

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== GUEST_TOKEN_PREFIX) return invalid;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return invalid;

  const secrets = getVerificationSecrets(options.config);
  const sigValid = secrets.some((secret) => constantTimeMatch(signEncodedPayload(encoded, secret), sig));
  if (!sigValid) return invalid;

  let parsed: Partial<GuestEligibilityPayload>;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<GuestEligibilityPayload>;
  } catch {
    return invalid;
  }

  const nowMs = options.nowMs ?? Date.now();
  const requiredTv = options.requiredTermsVersion ?? CURRENT_TERMS_VERSION;
  const requiredPv = options.requiredPrivacyVersion ?? CURRENT_PRIVACY_VERSION;

  if (
    parsed.v !== 1 ||
    parsed.scope !== 'guest' ||
    parsed.minAge !== MINIMUM_AGE_REQUIREMENT ||
    typeof parsed.tv !== 'string' ||
    typeof parsed.pv !== 'string' ||
    parsed.tv !== requiredTv ||
    parsed.pv !== requiredPv ||
    typeof parsed.iat !== 'number' ||
    !Number.isFinite(parsed.iat) ||
    typeof parsed.exp !== 'number' ||
    !Number.isFinite(parsed.exp) ||
    parsed.exp <= parsed.iat ||
    parsed.exp - parsed.iat > GUEST_ELIGIBILITY_TTL_MS * 2 ||
    parsed.exp <= nowMs ||
    typeof parsed.jti !== 'string' ||
    parsed.jti.length < 8 ||
    parsed.jti.length > 64
  ) {
    return invalid;
  }

  return {
    valid: true,
    termsVersion: parsed.tv,
    privacyVersion: parsed.pv,
    acceptedAt: new Date(parsed.iat).toISOString(),
    expiresAt: new Date(parsed.exp).toISOString(),
  };
}

export function buildEligibilityRequiredPayload(versions?: Partial<PolicyVersions>) {
  return {
    error:
      'Confirm that you are at least 18 years old and agree to the Terms of Use and Privacy Policy to continue.',
    errorCode: ELIGIBILITY_ERROR_CODE,
    requiredTermsVersion: versions?.termsVersion ?? CURRENT_TERMS_VERSION,
    requiredPrivacyVersion: versions?.privacyVersion ?? CURRENT_PRIVACY_VERSION,
  };
}

export function createRequireEligibilityMiddleware(deps: {
  store: Pick<PersistenceStore, 'getUserLegalAcceptance'>;
  config: EligibilityVerifyConfig;
  logger?: Pick<StructuredLogger, 'warn'>;
  getRequiredVersions?: () => PolicyVersions;
}) {
  const getVersions = (): PolicyVersions =>
    deps.getRequiredVersions?.() ?? {
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    };

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const versions = getVersions();
    const uid = req.authUser?.uid;

    if (uid) {
      try {
        const record = await deps.store.getUserLegalAcceptance(uid);
        if (isCurrentLegalAcceptanceRecord(record, versions.termsVersion, versions.privacyVersion)) {
          next();
          return;
        }
      } catch (err) {
        deps.logger?.warn('eligibility_lookup_failed', {
          requestId: req.requestId,
          uid,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        res.status(503).json({ error: 'Unable to verify terms acceptance right now. Please try again.' });
        return;
      }

      res.status(403).json(buildEligibilityRequiredPayload(versions));
      return;
    }

    const tokenHeader = req.header(ELIGIBILITY_TOKEN_HEADER);
    const verified = verifyGuestEligibilityToken(tokenHeader, {
      config: deps.config,
      requiredTermsVersion: versions.termsVersion,
      requiredPrivacyVersion: versions.privacyVersion,
    });
    if (verified.valid) {
      next();
      return;
    }

    res.status(403).json(buildEligibilityRequiredPayload(versions));
  };
}
