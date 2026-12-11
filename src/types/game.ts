export type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert';

export type SecurityDomain =
  | 'Phishing & Email Auth'
  | 'Password Hashing'
  | 'Firewall ACLs'
  | 'Network Forensics'
  | 'SQL Injection'
  | 'DNS & TLS Trust'
  | 'Identity & JWT'
  | 'Ransomware Defense'
  | 'Cloud & SSRF'
  | 'Supply Chain APT';

export interface ThreatIntelBrief {
  id: string;
  title: string;
  mitreId: string;
  mitreTactic: string;
  actorPattern: string;
  cveOrCampaign: string;
  observedDate: string;
  severity: 'Moderate' | 'High' | 'Critical';
  summary: string;
  indicators: string[];
  defenseTakeaway: string;
}

export interface RoomDefinition {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  difficulty: Difficulty;
  domain: SecurityDomain;
  basePoints: number;
  parSeconds: number;
  briefing: string;
  objective: string;
  hints: [string, string, string];
  image?: string;
  threatIntel: ThreatIntelBrief;
}

export interface RoomCompletionRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  completedAt: string;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  category: 'Mastery' | 'Speed' | 'Stealth' | 'Intel';
  iconName:
    | 'shield'
    | 'key'
    | 'activity'
    | 'layers'
    | 'lock'
    | 'cpu'
    | 'cloud'
    | 'terminal'
    | 'eye'
    | 'zap'
    | 'radar'
    | 'award';
}

export interface PlayerProgress {
  playerId: string;
  callsign: string;
  completedRooms: Record<number, RoomCompletionRecord>;
  unlockedAchievements: string[];
  readIntelIds: string[];
  muted: boolean;
}

export interface LeaderboardEntry {
  playerId: string;
  callsign: string;
  score: number;
  roomsCleared: number;
  totalTimeSeconds: number;
  hintsUsed: number;
  achievementsUnlocked: number;
  updatedAt: string;
}

export interface PuzzleSolvePayload {
  mistakes: number;
  firstTryBonus?: boolean;
}

export interface DynamicEvidenceItem {
  id: string;
  label: string;
  category: string;
  content: string;
}

export interface DynamicChallengePublic {
  sessionId: string;
  title: string;
  domain: string;
  difficulty: Difficulty;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  hints: [string, string, string];
  expiresAt: string;
  maxScore: number;
}

export interface DynamicChallengeEvaluation {
  sessionId: string;
  correct: boolean;
  score: number;
  pointsAwarded: number;
  maxScore: number;
  feedback: string;
  keyPointsCovered: string[];
  keyPointsMissed: string[];
  alreadySubmitted: boolean;
}

export interface GenerateDynamicChallengeRequest {
  difficulty: Difficulty;
  domain?: string;
}

export interface SubmitDynamicChallengeRequest {
  answer: string;
  hintsUsed?: number;
}

