export type AccessTier = 'guest' | 'authenticated';

export interface ModeAccessPolicy {
  campaignMaxUnlockedRoom: number | null;
  academyAllowedOrderInTopic: number | null;
  dynamicSampleChallengeId: string;
  canGenerateDynamic: boolean;
}

export const SIGN_UP_TO_UNLOCK_LABEL = 'Sign up to unlock';

export const GUEST_CAMPAIGN_MAX_ROOM_ID = 2;
export const GUEST_ACADEMY_ALLOWED_ORDER_IN_TOPIC = 1;
export const GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID = '00000000-0000-4000-8000-000000000001';
export const GUEST_DYNAMIC_SAMPLE_INCIDENT_ID = 'DYN-SAMPLE-DNS-01';

/**
 * Consistent muted CTA styling across light & dark themes and desktop/mobile viewports
 * for every restricted action ("Sign up to unlock").
 */
export const LOCKED_CTA_BUTTON_CLASS =
  'bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-colors cursor-pointer';

export function resolveModeAccessPolicy(params: {
  isAuthenticated: boolean;
  campaignMaxUnlockedRoomOverride?: number | null;
  academyAllowedOrderOverride?: number | null;
  canGenerateDynamicOverride?: boolean;
}): ModeAccessPolicy {
  if (!params.isAuthenticated) {
    return {
      campaignMaxUnlockedRoom: GUEST_CAMPAIGN_MAX_ROOM_ID,
      academyAllowedOrderInTopic: GUEST_ACADEMY_ALLOWED_ORDER_IN_TOPIC,
      dynamicSampleChallengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
      canGenerateDynamic: false,
    };
  }
  return {
    campaignMaxUnlockedRoom: params.campaignMaxUnlockedRoomOverride ?? null,
    academyAllowedOrderInTopic: params.academyAllowedOrderOverride ?? null,
    dynamicSampleChallengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    canGenerateDynamic: params.canGenerateDynamicOverride ?? true,
  };
}

export function canAccessCampaignRoom(params: {
  isAuthenticated: boolean;
  roomId: number;
  policy?: ModeAccessPolicy;
}): boolean {
  if (!Number.isInteger(params.roomId) || params.roomId < 1) {
    return false;
  }
  const maxRoom = params.policy
    ? params.policy.campaignMaxUnlockedRoom
    : resolveModeAccessPolicy({ isAuthenticated: params.isAuthenticated }).campaignMaxUnlockedRoom;
  if (maxRoom === null) return true;
  return params.roomId <= maxRoom;
}

export function isCampaignRoomGuestLocked(isAuthenticated: boolean, roomId: number): boolean {
  return !canAccessCampaignRoom({ isAuthenticated, roomId });
}

export function getCampaignAccessibleRoomLimit(params: {
  isAuthenticated: boolean;
  totalRooms: number;
  policy?: ModeAccessPolicy;
}): number {
  const maxRoom = params.policy
    ? params.policy.campaignMaxUnlockedRoom
    : resolveModeAccessPolicy({ isAuthenticated: params.isAuthenticated }).campaignMaxUnlockedRoom;
  if (maxRoom === null) return params.totalRooms;
  return Math.max(0, Math.min(params.totalRooms, maxRoom));
}

export function canAccessAcademyChallenge(params: {
  isAuthenticated: boolean;
  orderInTopic: number;
  policy?: ModeAccessPolicy;
}): boolean {
  const allowedOrder = params.policy
    ? params.policy.academyAllowedOrderInTopic
    : resolveModeAccessPolicy({ isAuthenticated: params.isAuthenticated }).academyAllowedOrderInTopic;
  if (allowedOrder === null) return true;
  return params.orderInTopic === allowedOrder;
}

export function isAcademyChallengeGuestLocked(
  isAuthenticated: boolean,
  orderInTopic: number
): boolean {
  return !canAccessAcademyChallenge({ isAuthenticated, orderInTopic });
}

export function canGenerateDynamicChallenge(params: {
  isAuthenticated: boolean;
  policy?: ModeAccessPolicy;
}): boolean {
  if (!params.isAuthenticated) return false;
  return params.policy ? params.policy.canGenerateDynamic : true;
}

export function isGuestSampleDynamicChallengeId(
  challengeId: string | null | undefined
): boolean {
  return typeof challengeId === 'string' && challengeId.trim() === GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID;
}
