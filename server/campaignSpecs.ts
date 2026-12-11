export interface CampaignRoomSpec {
  id: number;
  basePoints: number;
  parSeconds: number;
  intelId: string;
}

export const CAMPAIGN_ROOM_SPECS: Record<number, CampaignRoomSpec> = {
  1: { id: 1, basePoints: 1000, parSeconds: 120, intelId: 'intel-01' },
  2: { id: 2, basePoints: 1100, parSeconds: 130, intelId: 'intel-02' },
  3: { id: 3, basePoints: 1200, parSeconds: 150, intelId: 'intel-03' },
  4: { id: 4, basePoints: 1350, parSeconds: 165, intelId: 'intel-04' },
  5: { id: 5, basePoints: 1450, parSeconds: 170, intelId: 'intel-05' },
  6: { id: 6, basePoints: 1600, parSeconds: 185, intelId: 'intel-06' },
  7: { id: 7, basePoints: 1750, parSeconds: 200, intelId: 'intel-07' },
  8: { id: 8, basePoints: 1900, parSeconds: 210, intelId: 'intel-08' },
  9: { id: 9, basePoints: 2050, parSeconds: 220, intelId: 'intel-09' },
  10: { id: 10, basePoints: 2500, parSeconds: 260, intelId: 'intel-10' },
};

export const VALID_INTEL_IDS = new Set<string>(
  Object.values(CAMPAIGN_ROOM_SPECS).map((spec) => spec.intelId)
);

export interface ServerRoomCompletionRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  completedAt: string;
}

export function calculateCampaignRoomScore(params: {
  roomId: number;
  elapsedSeconds: number;
  hintsUsed: number;
  mistakes: number;
}): number {
  const spec = CAMPAIGN_ROOM_SPECS[params.roomId];
  if (!spec) {
    throw new Error(`Invalid room ID: ${params.roomId}`);
  }
  const safeElapsed = Math.min(86_400, Math.max(1, Math.round(params.elapsedSeconds)));
  const safeHints = Math.min(3, Math.max(0, Math.round(params.hintsUsed)));
  const safeMistakes = Math.min(50, Math.max(0, Math.round(params.mistakes)));

  const speedBonus = Math.max(0, (spec.parSeconds - safeElapsed) * 2);
  const hintPenalty = safeHints * 75;
  const mistakePenalty = safeMistakes * 40;
  return Math.max(250, spec.basePoints + speedBonus - hintPenalty - mistakePenalty);
}

export function computeServerAchievements(
  completed: Record<number, ServerRoomCompletionRecord>,
  readIntelIds: string[],
  latestSolve?: { roomId: number; elapsedSeconds: number; hintsUsed: number; mistakes: number }
): string[] {
  const unlocked = new Set<string>();

  if (completed[1]) unlocked.add('first_breach');
  if (completed[2] && completed[2].hintsUsed === 0) unlocked.add('hash_whisperer');
  if (completed[4]) unlocked.add('packet_surgeon');
  if ([1, 2, 3, 4, 5].every((id) => Boolean(completed[id]))) unlocked.add('perimeter_architect');
  if (completed[7]) unlocked.add('shadowban_slayer');
  if (latestSolve?.roomId === 8 && latestSolve.mistakes === 0) unlocked.add('containment_commander');
  if (completed[9]) unlocked.add('least_privilege');
  if (completed[10]) unlocked.add('apt_hunter');

  const zeroHintRooms = Object.values(completed).filter((r) => r.hintsUsed === 0).length;
  if (zeroHintRooms >= 5) unlocked.add('ghost_protocol');

  const anySub45 = Object.values(completed).some((r) => r.bestTimeSeconds < 45);
  if (anySub45 || (latestSolve && latestSolve.elapsedSeconds < 45)) unlocked.add('speedrunner');
  if (readIntelIds.length >= 5) unlocked.add('threat_analyst');
  if (Object.keys(completed).length === 10) unlocked.add('grand_escape');

  return Array.from(unlocked);
}
