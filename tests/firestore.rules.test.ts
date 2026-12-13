import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesContent = fs.readFileSync(rulesPath, 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8')) as {
  firestore: Record<string, unknown>;
};

describe('Firestore Security Rules & Blueprint Invariants', () => {
  it('enforces rules_version 2 and default-deny safety net', () => {
    expect(rulesContent).toContain("rules_version = '2';");
    expect(rulesContent).toMatch(/match \/\{document=\*\*\}[\s\S]*allow read, write: if false;/);
  });

  it('defines a rule block for every collection in firebase-blueprint.json', () => {
    const collectionPaths = Object.keys(blueprint.firestore);
    expect(collectionPaths.length).toBeGreaterThanOrEqual(11);
    expect(rulesContent).toContain('match /users/{userId}');
    expect(rulesContent).toContain('match /private/{docId}');
    expect(rulesContent).toContain('match /progress/{progressId}');
    expect(rulesContent).toContain('match /rooms/{roomId}');
    expect(rulesContent).toContain('match /leaderboard/{userId}');
    expect(rulesContent).toContain('match /entitlements/{userId}');
    expect(rulesContent).toContain('match /dynamicSessions/{sessionId}');
    expect(rulesContent).toContain('match /privateCriteria/{sessionId}');
    expect(rulesContent).toContain('match /usageQuotas/{quotaId}');
    expect(rulesContent).toContain('match /savedScenarios/{challengeId}');
    expect(rulesContent).toContain('match /userSavedChallenges/{entryId}');
    expect(rulesContent).toContain('match /dynamicChallengeAttempts/{attemptId}');
    expect(rulesContent).toContain('match /tutorThreads/{threadId}');
    expect(rulesContent).toContain('match /messages/{messageId}');
    expect(rulesContent).toContain('match /savedChallenges/{challengeId}');
    expect(rulesContent).toContain('match /academyProgress/{challengeId}');
    expect(rulesContent).toContain('match /claimedGuestSnapshots/{snapshotId}');
    expect(collectionPaths).toEqual(
      expect.arrayContaining([
        '/users/{userId}/tutorThreads/{threadId}',
        '/users/{userId}/tutorThreads/{threadId}/messages/{messageId}',
        '/users/{userId}/savedChallenges/{challengeId}',
        '/users/{userId}/academyProgress/{challengeId}',
        '/claimedGuestSnapshots/{snapshotId}',
      ])
    );
  });

  it('denies all client reads and writes to private criteria, dynamic sessions, campaign sessions, saved library collections, system health, and usage quotas', () => {
    expect(rulesContent).toMatch(/match \/dynamicSessions\/\{sessionId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/campaignSessions\/\{sessionId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/systemHealth\/\{docId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/privateCriteria\/\{sessionId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/usageQuotas\/\{quotaId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/rateLimits\/\{bucketId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/savedScenarios\/\{challengeId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/userSavedChallenges\/\{entryId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/dynamicChallengeAttempts\/\{attemptId\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toMatch(/match \/claimedGuestSnapshots\/\{snapshotId\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  it('blocks client writes to leaderboard and entitlements, and keeps room completions, completed savedChallenges, and tutor messages immutable', () => {
    expect(rulesContent).toMatch(/match \/leaderboard\/\{userId\}[\s\S]*allow create, update, delete: if false;/);
    expect(rulesContent).toMatch(/match \/entitlements\/\{userId\}[\s\S]*allow create, update, delete: if false;/);
    expect(rulesContent).toMatch(/match \/rooms\/\{roomId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
    expect(rulesContent).toMatch(/match \/tutorThreads\/\{threadId\}[\s\S]*match \/messages\/\{messageId\}[\s\S]*allow update: if false;/);
    expect(rulesContent).toMatch(/match \/savedChallenges\/\{challengeId\}[\s\S]*isValidSavedChallenge\(incoming\(\), userId, challengeId\)[\s\S]*existing\(\)\.status == 'unfinished'/);
    expect(rulesContent).toMatch(/match \/academyProgress\/\{challengeId\}[\s\S]*isValidAcademyProgress\(incoming\(\), userId, challengeId\)[\s\S]*incoming\(\)\.attemptsCount >= existing\(\)\.attemptsCount[\s\S]*incoming\(\)\.bestScorePercent >= existing\(\)\.bestScorePercent/);
    expect(rulesContent).toContain("(!existing().completed || (incoming().completed == true && incoming().status == 'completed'))");
    expect(rulesContent).toContain("(!('firstCompletedAt' in existing()) || existing().firstCompletedAt == null || incoming().firstCompletedAt == existing().firstCompletedAt)");
  });

  it('requires email_verified, strict keys, request.time timestamps, and owner UID immutability', () => {
    expect(rulesContent).toContain('request.auth.token.email_verified == true');
    expect(rulesContent).toContain('data.keys().hasOnly(');
    expect(rulesContent).toContain('affectedKeys().hasOnly(');
    expect(rulesContent).toContain('incoming().uid == existing().uid');
    expect(rulesContent).toContain('request.time');
    expect(rulesContent).toContain('isValidDeletedChallenges');
    expect(rulesContent).toContain("docId == 'deletedChallenges'");
    expect(rulesContent).toContain("'sealedScenario'");
    expect(rulesContent).toContain("'completionProof'");
    expect(rulesContent).toContain("'academy'");
  });

  it('defines leaderboard composite index and TTL field overrides in firestore.indexes.json', () => {
    const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
    const indexesJson = JSON.parse(fs.readFileSync(indexesPath, 'utf-8')) as {
      indexes: { collectionGroup: string; fields: { fieldPath: string; order: string }[] }[];
      fieldOverrides: { collectionGroup: string; fieldPath: string; ttl?: boolean }[];
    };
    const lbIndex = indexesJson.indexes.find((idx) => idx.collectionGroup === 'leaderboard');
    expect(lbIndex).toBeDefined();
    expect(lbIndex?.fields.map((f) => `${f.fieldPath}:${f.order}`)).toEqual([
      'roomsCleared:DESCENDING',
      'score:DESCENDING',
      'hintsUsed:ASCENDING',
    ]);
    const ttlCollections = indexesJson.fieldOverrides
      .filter((f) => f.ttl === true)
      .map((f) => `${f.collectionGroup}.${f.fieldPath}`);
    expect(ttlCollections).toEqual(
      expect.arrayContaining([
        'dynamicSessions.expiresAtTimestamp',
        'campaignSessions.expiresAtTimestamp',
        'rateLimits.expiresAt',
        'usageQuotas.expiresAtTimestamp',
      ])
    );
  });
});
