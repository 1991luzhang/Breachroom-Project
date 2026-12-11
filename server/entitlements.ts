import type { ServerConfig } from './config';

export type ChallengeDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert';
export type SubscriptionTier = 'guest' | 'free' | 'pro';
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
  dailyLimit: number;
  monthlyLimit: number;
  allowedDifficulties: ChallengeDifficulty[];
  currentPeriodEnd: string | null;
}

export function resolveEffectiveEntitlement(
  uid: string | null,
  record: SubscriptionEntitlementRecord | null,
  config: ServerConfig
): EffectiveEntitlement {
  if (!uid) {
    return {
      tier: 'guest',
      status: 'active',
      dailyLimit: config.quotaGuestDaily,
      monthlyLimit: config.quotaGuestDaily * 30,
      allowedDifficulties: ['Easy', 'Medium'],
      currentPeriodEnd: null,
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
      dailyLimit: config.quotaProDaily,
      monthlyLimit: config.quotaProMonthly,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: record.currentPeriodEnd,
    };
  }

  return {
    tier: 'free',
    status: record?.status === 'past_due' ? 'past_due' : 'active',
    dailyLimit: config.quotaFreeDaily,
    monthlyLimit: config.quotaFreeMonthly,
    allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    currentPeriodEnd: null,
  };
}
