import {
  type ModeAccessPolicy,
  resolveModeAccessPolicy,
} from '../shared/guestEntitlements';
import type { AuthenticatedUser } from './auth';
import type { ServerConfig } from './config';

export type ChallengeDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert';
export type SubscriptionTier = 'guest' | 'free' | 'pro' | 'developer';
export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired';

export interface SubscriptionEntitlementRecord {
  uid: string;
  tier: 'free' | 'pro';
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  updatedAt: string;
}

export interface EffectiveEntitlement {
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  unlimitedQuota: boolean;
  isDeveloper: boolean;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  tutorDailyLimit: number | null;
  tutorMonthlyLimit: number | null;
  allowedDifficulties: ChallengeDifficulty[];
  currentPeriodEnd: string | null;
  canGenerateDynamic: boolean;
  modeAccess: ModeAccessPolicy;
}

export const BUILTIN_DEVELOPER_EMAILS = ['breachroom2026@gmail.com'] as const;

export function isVerifiedDeveloperUser(
  authUser: AuthenticatedUser | null | undefined,
  config: ServerConfig
): boolean {
  if (!authUser || !authUser.uid) {
    return false;
  }
  if (authUser.emailVerified !== true) {
    return false;
  }
  const email = typeof authUser.email === 'string' ? authUser.email.trim().toLowerCase() : '';
  if (!email) {
    return false;
  }
  if ((BUILTIN_DEVELOPER_EMAILS as readonly string[]).includes(email)) {
    return true;
  }
  if (!Array.isArray(config.developerEmails) || config.developerEmails.length === 0) {
    return false;
  }
  return config.developerEmails.some(
    (allowed) => typeof allowed === 'string' && allowed.trim().toLowerCase() === email
  );
}

export interface QuotaResetWindows {
  dailyResetAt: string;
  monthlyResetAt: string;
}

export function getQuotaResetWindows(nowMs: number = Date.now()): QuotaResetWindows {
  const now = new Date(nowMs);
  const nextDayUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  const nextMonthUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth() + 1,
    1,
    0,
    0,
    0,
    0
  );
  return {
    dailyResetAt: new Date(nextDayUtc).toISOString(),
    monthlyResetAt: new Date(nextMonthUtc).toISOString(),
  };
}

export function resolveEffectiveEntitlement(
  uid: string | null,
  record: SubscriptionEntitlementRecord | null,
  config: ServerConfig,
  authUser: AuthenticatedUser | null = null
): EffectiveEntitlement {
  if (!uid) {
    return {
      tier: 'guest',
      status: 'active',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: config.quotaGuestDaily,
      monthlyLimit: config.quotaGuestMonthly,
      tutorDailyLimit: config.quotaTutorGuestDaily,
      tutorMonthlyLimit: config.quotaTutorGuestMonthly,
      allowedDifficulties: ['Easy', 'Medium'],
      currentPeriodEnd: null,
      canGenerateDynamic: false,
      modeAccess: resolveModeAccessPolicy({ isAuthenticated: false }),
    };
  }

  if (authUser && authUser.uid === uid && isVerifiedDeveloperUser(authUser, config)) {
    return {
      tier: 'developer',
      status: 'active',
      unlimitedQuota: true,
      isDeveloper: true,
      dailyLimit: null,
      monthlyLimit: null,
      tutorDailyLimit: null,
      tutorMonthlyLimit: null,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
      canGenerateDynamic: true,
      modeAccess: resolveModeAccessPolicy({ isAuthenticated: true }),
    };
  }

  const nowMs = Date.now();
  const isProActive =
    record !== null &&
    record.tier === 'pro' &&
    (record.status === 'active' || record.status === 'trialing') &&
    (!record.currentPeriodEnd || Date.parse(record.currentPeriodEnd) > nowMs);

  if (isProActive && record) {
    return {
      tier: 'pro',
      status: record.status,
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: config.quotaProDaily,
      monthlyLimit: config.quotaProMonthly,
      tutorDailyLimit: config.quotaTutorProDaily,
      tutorMonthlyLimit: config.quotaTutorProMonthly,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: record.currentPeriodEnd,
      canGenerateDynamic: true,
      modeAccess: resolveModeAccessPolicy({ isAuthenticated: true }),
    };
  }

  return {
    tier: 'free',
    status: record?.status === 'past_due' ? 'past_due' : 'active',
    unlimitedQuota: false,
    isDeveloper: false,
    dailyLimit: config.quotaFreeDaily,
    monthlyLimit: config.quotaFreeMonthly,
    tutorDailyLimit: config.quotaTutorFreeDaily,
    tutorMonthlyLimit: config.quotaTutorFreeMonthly,
    allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    currentPeriodEnd: null,
    canGenerateDynamic: true,
    modeAccess: resolveModeAccessPolicy({ isAuthenticated: true }),
  };
}
