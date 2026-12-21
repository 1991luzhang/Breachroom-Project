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
    expect(rulesContent).toMatch(/match \/savedChallenges\/\{challengeId\}[\s\S]*isValidSavedChallenge\(incoming\(\), userId, challengeId\)[\s\S]*isValidSavedChallengeStaticFields\(incoming\(\)\)[\s\S]*existing\(\)\.status == 'unfinished'/);
    expect(rulesContent).toContain("'favorite', 'replayCount', 'lastPlayedAt', 'bestScore', 'bestScorePercent', 'draftState', 'hasDraft', 'sealedScenario', 'completionProof', 'updatedAt'");
    expect(rulesContent).toContain("incoming().bestScore >= existing().bestScore");
    expect(rulesContent).toContain("(!('bestScorePercent' in existing()) || ('bestScorePercent' in incoming() && incoming().bestScorePercent >= existing().bestScorePercent))");
    expect(rulesContent).toContain("(!('sealedScenario' in existing()) || existing().sealedScenario == null || existing().sealedScenario == '' || ('sealedScenario' in incoming() && incoming().sealedScenario == existing().sealedScenario))");
    expect(rulesContent).toContain("(!('completionProof' in existing()) || existing().completionProof == null || existing().completionProof == '' || ('completionProof' in incoming() && incoming().completionProof == existing().completionProof))");
    // Guard against Firestore's hard 1,000-expression CEL limit on savedChallenges updates
    const savedFn = rulesContent.match(/function isValidSavedChallenge\([\s\S]*?\n    \}/)?.[0] ?? '';
    expect(savedFn.length).toBeGreaterThan(0);
    const savedFnOps = (savedFn.replace(/\/\/[^\n]*/g, '').match(/&&|\|\||==|!=|>=|<=|\bin\b|\bis\b|!/g) ?? []).length;
    expect(savedFnOps).toBeLessThan(200);
    expect(rulesContent).toMatch(/match \/academyProgress\/\{challengeId\}[\s\S]*isValidAcademyProgress\(incoming\(\), userId, challengeId\)[\s\S]*incoming\(\)\.attemptsCount >= existing\(\)\.attemptsCount[\s\S]*incoming\(\)\.bestScorePercent >= existing\(\)\.bestScorePercent/);
    expect(rulesContent).toContain("(!existing().completed || (incoming().completed == true && incoming().status == 'completed'))");
    expect(rulesContent).toContain('existing().firstAttempt.scorePercent == incoming().firstAttempt.scorePercent');
    expect(rulesContent).toContain('!(existing().firstCompletedAt is string) ||');
  });

  it('requires email_verified, strict keys, request.time timestamps, and owner UID immutability', () => {
    expect(rulesContent).toContain('request.auth.token.email_verified == true');
    expect(rulesContent).toContain('data.keys().hasOnly(');
    expect(rulesContent).toContain('affectedKeys().hasOnly(');
    expect(rulesContent).toContain('incoming().uid == existing().uid');
    expect(rulesContent).toContain('request.time');
    expect(rulesContent).toContain('isValidDeletedChallenges');
    expect(rulesContent).toContain("docId == 'deletedChallenges'");
    expect(rulesContent).toContain('isValidEncounterHistory');
    expect(rulesContent).toContain('isValidEncounterHistoryEntry');
    expect(rulesContent).toContain("docId == 'encounterHistory'");
    expect(rulesContent).toContain('incoming().entries.size() >= existing().entries.size() || incoming().entries.size() == 300');
    const encounterEntity = (
      blueprint as {
        entities?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
      }
    ).entities?.EncounterHistoryLedger;
    expect(encounterEntity?.properties?.entries).toBeDefined();
    expect(encounterEntity?.required).toEqual(['uid', 'entries', 'createdAt', 'updatedAt']);
    expect(rulesContent).toContain("'sealedScenario'");
    expect(rulesContent).toContain("'completionProof'");
    expect(rulesContent).toContain("'academy'");
    expect(rulesContent).toContain("'displayName'");
    expect(rulesContent).toContain("'displayNameSource'");
    expect(rulesContent).toContain("data.displayNameSource in ['provider', 'custom']");
    const privateInfoEntity = (
      blueprint as {
        entities?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
      }
    ).entities?.UserPrivateInfo;
    expect(privateInfoEntity?.properties?.displayName).toBeDefined();
    expect(privateInfoEntity?.properties?.displayNameSource).toBeDefined();
    expect(privateInfoEntity?.required).toEqual(['uid', 'createdAt', 'updatedAt']);

    const academyEntity = (
      blueprint as {
        entities?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
      }
    ).entities?.AcademyChallengeProgress;
    expect(academyEntity?.properties?.completionType).toBeUndefined();
    expect(academyEntity?.required).not.toContain('completionType');
    expect(rulesContent).toContain("(data.completed == (data.status == 'completed'))");
    expect(rulesContent).not.toContain('existing().completionType');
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

  it('blocks savedChallenges updates when tombstoned and enforces monotonic non-negative integer draftState.revision', () => {
    const savedMatch = rulesContent.match(/match \/savedChallenges\/\{challengeId\}[\s\S]*?allow delete:/)?.[0] ?? '';
    expect(savedMatch).toContain('allow create:');
    expect(savedMatch).toContain('allow update:');

    // Both create and update must check private/deletedChallenges tombstone ledger
    const tombstoneMatches = savedMatch.match(/\/private\/deletedChallenges/g) ?? [];
    expect(tombstoneMatches.length).toBeGreaterThanOrEqual(4); // exists + get in create AND update

    // Update must enforce monotonic non-negative integer draftState.revision while preserving legacy compatibility
    expect(savedMatch).toContain("(!('revision' in incoming().draftState) || (incoming().draftState.revision is int && incoming().draftState.revision >= 0))");
    expect(savedMatch).toContain('incoming().draftState.revision >= existing().draftState.revision');
    expect(savedMatch).toContain("!('draftState' in incoming().diff(existing()).affectedKeys())");
  });

  it('enforces 18+ eligibility gating on protected collections and restricts admin access to private AI transcripts, notes, and drafts', () => {
    // 1. Phase 1.1 Server-authoritative 18+ Eligibility enforcement
    expect(rulesContent).toContain('function hasConfirmedEligibility(userId)');
    expect(rulesContent).not.toContain('function isValidEligibilityRecord(data, userId)');
    expect(rulesContent).not.toContain("docId == 'eligibility'");
    expect(rulesContent).toContain("match /userEligibility/{uid}");
    expect(rulesContent).toMatch(/match \/userEligibility\/\{uid\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toContain("match /revokedGuestSessions/{sessionHash}");
    expect(rulesContent).toMatch(/match \/revokedGuestSessions\/\{sessionHash\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rulesContent).toContain("exists(/databases/$(database)/documents/userEligibility/$(userId))");
    expect(rulesContent).toContain("get(/databases/$(database)/documents/userEligibility/$(userId)).data.confirmed == true");
    expect(rulesContent).toContain("get(/databases/$(database)/documents/userEligibility/$(userId)).data.policyVersion == '2026-12-20-v1'");
    expect(rulesContent).toContain("!('revokedAt' in get(/databases/$(database)/documents/userEligibility/$(userId)).data)");
    expect(rulesContent).toContain("get(/databases/$(database)/documents/userEligibility/$(userId)).data.revokedAt == null");
    // Must never allow DOB or ID document fields in eligibility rules
    expect(rulesContent).not.toContain('dateOfBirth');
    expect(rulesContent).not.toContain('birthDate');

    // Protected gameplay, AI, and leaderboard collections require hasConfirmedEligibility
    const leaderboardBlock =
      rulesContent.match(/match \/leaderboard\/\{userId\}[\s\S]*?\n    \}/)?.[0] ?? '';
    expect(leaderboardBlock).toContain('hasConfirmedEligibility(request.auth.uid)');

    const progressBlock =
      rulesContent.match(/match \/progress\/\{progressId\}[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(progressBlock).toContain('hasConfirmedEligibility(userId)');

    const roomsBlock =
      rulesContent.match(/match \/rooms\/\{roomId\}[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(roomsBlock).toContain('hasConfirmedEligibility(userId)');

    const messagesBlock =
      rulesContent.match(/match \/messages\/\{messageId\}[\s\S]*?\n        \}/)?.[0] ?? '';
    expect(messagesBlock).toContain('hasConfirmedEligibility(userId)');
    // Admin MUST NOT have read access to private AI tutor messages
    expect(messagesBlock).not.toContain('isAdmin()');

    const savedBlock =
      rulesContent.match(/match \/savedChallenges\/\{challengeId\}[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(savedBlock).toContain('hasConfirmedEligibility(userId)');
    // Admin MUST NOT have read access to private savedChallenges (contains notes/draftState)
    expect(savedBlock).not.toContain('isAdmin()');

    const academyBlock =
      rulesContent.match(/match \/academyProgress\/\{challengeId\}[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(academyBlock).toContain('hasConfirmedEligibility(userId)');
    // Admin MUST NOT have read access to private academyProgress (contains notes/draftState)
    expect(academyBlock).not.toContain('isAdmin()');

    // Sanitized activitySummaries exists for admin reporting without private notes/drafts/messages
    expect(rulesContent).toContain('function isValidActivitySummary(data, userId, summaryId)');
    expect(rulesContent).toContain('match /activitySummaries/{summaryId}');
    expect(rulesContent).toMatch(/match \/\{path=\*\*\}\/activitySummaries\/\{summaryId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rulesContent).not.toMatch(/match \/\{path=\*\*\}\/savedChallenges\/\{challengeId\}/);
    expect(rulesContent).not.toMatch(/match \/\{path=\*\*\}\/academyProgress\/\{challengeId\}/);

    const summaryFn =
      rulesContent.match(/function isValidActivitySummary\([\s\S]*?\n    \}/)?.[0] ?? '';
    expect(summaryFn).toContain('data.keys().hasOnly(');
    expect(summaryFn).not.toContain("'notes'");
    expect(summaryFn).not.toContain("'draftState'");
    expect(summaryFn).not.toContain("'answerDraft'");
    expect(summaryFn).not.toContain("'messages'");

    // Blueprint includes Phase 1.1 collections & entities
    const collectionPaths = Object.keys(blueprint.firestore);
    expect(collectionPaths).toEqual(
      expect.arrayContaining([
        '/users/{userId}/private/{docId}',
        '/users/{userId}/activitySummaries/{summaryId}',
        '/userEligibility/{uid}',
        '/revokedGuestSessions/{sessionHash}',
      ])
    );
    const entities = (blueprint as { entities?: Record<string, unknown> }).entities ?? {};
    expect(entities.UserEligibilityRecord).toBeUndefined();
    expect(entities.ServerUserEligibility).toBeDefined();
    expect(entities.RevokedGuestSession).toBeDefined();
    expect(entities.SanitizedActivitySummary).toBeDefined();
  });
});
