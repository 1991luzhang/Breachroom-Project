import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../shared/eligibility';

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
    expect(rulesContent).toContain('match /academyActivity/{challengeId}');
    expect(rulesContent).toContain('match /dynamicActivity/{challengeId}');
    expect(rulesContent).toContain('match /claimedGuestSnapshots/{snapshotId}');
    expect(collectionPaths).toEqual(
      expect.arrayContaining([
        '/users/{userId}/tutorThreads/{threadId}',
        '/users/{userId}/tutorThreads/{threadId}/messages/{messageId}',
        '/users/{userId}/savedChallenges/{challengeId}',
        '/users/{userId}/academyProgress/{challengeId}',
        '/users/{userId}/academyActivity/{challengeId}',
        '/users/{userId}/dynamicActivity/{challengeId}',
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

  it('enforces Phase 1.6 server-written legalAcceptance, guestEligibilityTokens deny-all, version parity, and TTL index while preserving personal reads and deletes', () => {
    // Policy version parity between firestore.rules and shared/eligibility.ts
    expect(rulesContent).toContain(`termsVersion == '${CURRENT_TERMS_VERSION}'`);
    expect(rulesContent).toContain(`privacyVersion == '${CURRENT_PRIVACY_VERSION}'`);
    expect(rulesContent).toContain('function hasCurrentLegalAcceptance(userId)');
    expect(rulesContent).toContain('minimumAge >= 18');

    // private/legalAcceptance is readable by owner/admin but strictly server-written (client writes denied)
    expect(rulesContent).toContain("docId == 'legalAcceptance'");
    expect(rulesContent).toContain("docId != 'legalAcceptance'");

    // guestEligibilityTokens collection is completely server-only
    expect(rulesContent).toMatch(
      /match \/guestEligibilityTokens\/\{tokenHash\}\s*\{\s*allow read, write: if false;\s*\}/
    );

    // Gameplay writes require hasCurrentLegalAcceptance while personal data reads & deletes do NOT
    expect(rulesContent).toMatch(
      /match \/progress\/\{progressId\}[\s\S]*?allow get:[\s\S]*?allow create:[\s\S]*?hasCurrentLegalAcceptance\(userId\)/
    );
    expect(rulesContent).toMatch(
      /match \/rooms\/\{roomId\}[\s\S]*?allow create:[\s\S]*?hasCurrentLegalAcceptance\(userId\)/
    );
    expect(rulesContent).toMatch(
      /match \/savedChallenges\/\{challengeId\}[\s\S]*?allow delete: if isValidId\(userId\) && isValidId\(challengeId\) && isVerifiedOwner\(userId\);/
    );

    // Blueprint and TTL index updated cleanly
    expect(Object.keys(blueprint.firestore)).toEqual(
      expect.arrayContaining(['/guestEligibilityTokens/{tokenHash}', '/users/{userId}/private/{docId}'])
    );
    const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
    const indexesJson = JSON.parse(fs.readFileSync(indexesPath, 'utf-8')) as {
      fieldOverrides: { collectionGroup: string; fieldPath: string; ttl?: boolean }[];
    };
    expect(
      indexesJson.fieldOverrides.some(
        (f) =>
          f.collectionGroup === 'guestEligibilityTokens' &&
          f.fieldPath === 'expiresAtTimestamp' &&
          f.ttl === true
      )
    ).toBe(true);
  });

  it('enforces Phase 1.11 server-only accountDeletions deny-all rule, client write freeze during deletion, blueprint schema, and TTL index', () => {
    // 1. Server-only /accountDeletions/{userId} is denied to all clients (including owners & admins)
    expect(rulesContent).toMatch(
      /match \/accountDeletions\/\{userId\}\s*\{\s*allow read, write: if false;\s*\}/
    );
    expect(rulesContent).toContain('function isAccountDeletionActive(userId)');
    expect(rulesContent).toContain(
      'exists(/databases/$(database)/documents/accountDeletions/$(userId))'
    );

    // 2. Every conditional allow create / allow update under /users/{userId} checks !isAccountDeletionActive(userId)
    const usersBlock =
      rulesContent.match(/match \/users\/\{userId\}[\s\S]*?(?=\n    \/\/ -+\n    \/\/ Public Verified Leaderboard)/)?.[0] ??
      '';
    expect(usersBlock.length).toBeGreaterThan(0);

    const conditionalCreatesAndUpdates =
      usersBlock.match(/allow (?:create|update): if (?!false;)[\s\S]*?;/g) ?? [];
    // /users/{userId} (create, update) + /private (create, update) + /progress (create, update) +
    // /rooms (create) + /tutorThreads (create, update) + /messages (create) +
    // /savedChallenges (create, update) + /academyProgress (create, update) +
    // /academyActivity (create, update) + /dynamicActivity (create, update) = 18 conditional rules
    expect(conditionalCreatesAndUpdates.length).toBe(18);
    for (const ruleBlock of conditionalCreatesAndUpdates) {
      expect(ruleBlock).toContain('!isAccountDeletionActive(userId)');
    }

    // 3. firebase-blueprint.json schema & path parity
    const entities = (
      blueprint as {
        entities?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
      }
    ).entities;
    expect(entities?.AccountDeletionStatus).toBeDefined();
    expect(entities?.AccountDeletionStatus?.properties?.leaseId).toBeDefined();
    expect(
      entities?.AccountDeletionStatus?.properties?.completedExpiresAtTimestamp
    ).toBeDefined();
    expect(entities?.AccountDeletionStatus?.properties?.expiresAtTimestamp).toBeUndefined();
    expect(entities?.AccountDeletionStatus?.required).toEqual([
      'status',
      'leaseExpiresAtMs',
      'attemptCount',
      'lastStage',
      'startedAt',
      'updatedAt',
    ]);
    expect(Object.keys(blueprint.firestore)).toContain('/accountDeletions/{userId}');

    // 4. firestore.indexes.json TTL override targets ONLY accountDeletions.completedExpiresAtTimestamp
    const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
    const indexesJson = JSON.parse(fs.readFileSync(indexesPath, 'utf-8')) as {
      fieldOverrides: { collectionGroup: string; fieldPath: string; ttl?: boolean }[];
    };
    expect(
      indexesJson.fieldOverrides.some(
        (f) =>
          f.collectionGroup === 'accountDeletions' &&
          f.fieldPath === 'completedExpiresAtTimestamp' &&
          f.ttl === true
      )
    ).toBe(true);
    expect(
      indexesJson.fieldOverrides.some(
        (f) => f.collectionGroup === 'accountDeletions' && f.fieldPath === 'expiresAtTimestamp'
      )
    ).toBe(false);
  });

  it('enforces Phase 1.13 administrator privacy hardening by revoking routine admin reads on private content and restricting admin telemetry to strict metadata-only allowlists', () => {
    // 1. Private content subcollections must NOT allow isAdmin() reads (get or list)
    const messagesBlock =
      rulesContent.match(/match \/messages\/\{messageId\}\s*\{[\s\S]*?\n        \}/)?.[0] ?? '';
    expect(messagesBlock.length).toBeGreaterThan(0);
    expect(messagesBlock).not.toContain('isAdmin()');
    expect(messagesBlock).toMatch(
      /allow get:\s*if isValidId\(userId\) && isValidId\(threadId\) && isValidId\(messageId\) && isOwner\(userId\) && isVerifiedUser\(\);/
    );
    expect(messagesBlock).toMatch(
      /allow list:\s*if isValidId\(threadId\) && isOwner\(userId\) && isVerifiedUser\(\) && resource\.data\.uid == request\.auth\.uid;/
    );

    const savedChallengesBlock =
      rulesContent.match(/match \/savedChallenges\/\{challengeId\}\s*\{[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(savedChallengesBlock.length).toBeGreaterThan(0);
    expect(savedChallengesBlock).not.toContain('isAdmin()');
    expect(savedChallengesBlock).toMatch(
      /allow get:\s*if isValidId\(userId\) && isValidId\(challengeId\) && isVerifiedOwner\(userId\);/
    );
    expect(savedChallengesBlock).toMatch(
      /allow list:\s*if isValidId\(userId\) && isVerifiedOwner\(userId\) && resource\.data\.uid == request\.auth\.uid;/
    );

    const academyProgressBlock =
      rulesContent.match(/match \/academyProgress\/\{challengeId\}\s*\{[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(academyProgressBlock.length).toBeGreaterThan(0);
    expect(academyProgressBlock).not.toContain('isAdmin()');
    expect(academyProgressBlock).toMatch(
      /allow get:\s*if isValidId\(userId\) && isValidId\(challengeId\) && isOwner\(userId\) && isVerifiedUser\(\);/
    );
    expect(academyProgressBlock).toMatch(
      /allow list:\s*if isValidId\(userId\) && isOwner\(userId\) && isVerifiedUser\(\) && resource\.data\.uid == request\.auth\.uid;/
    );

    // 2. Collection group admin queries must target ONLY sanitized metadata collections
    expect(rulesContent).not.toMatch(/match \/\{path=\*\*\}\/savedChallenges\/\{challengeId\}/);
    expect(rulesContent).not.toMatch(/match \/\{path=\*\*\}\/academyProgress\/\{challengeId\}/);
    expect(rulesContent).not.toMatch(/match \/\{path=\*\*\}\/messages\/\{messageId\}/);
    expect(rulesContent).toMatch(
      /match \/\{path=\*\*\}\/academyActivity\/\{challengeId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/
    );
    expect(rulesContent).toMatch(
      /match \/\{path=\*\*\}\/dynamicActivity\/\{challengeId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/
    );
    expect(rulesContent).toMatch(
      /match \/\{path=\*\*\}\/tutorThreads\/\{threadId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/
    );

    // 3. Sanitized metadata validators must enforce strict allowlists with zero private content fields
    const academyMetaFn =
      rulesContent.match(/function isValidAcademyActivityMetadata\([\s\S]*?\n    \}/)?.[0] ?? '';
    const dynamicMetaFn =
      rulesContent.match(/function isValidDynamicActivityMetadata\([\s\S]*?\n    \}/)?.[0] ?? '';
    expect(academyMetaFn).toContain('data.keys().hasAll(');
    expect(academyMetaFn).toContain('data.keys().hasOnly(');
    expect(dynamicMetaFn).toContain('data.keys().hasAll(');
    expect(dynamicMetaFn).toContain('data.keys().hasOnly(');

    const forbiddenPrivateFields = [
      'draft',
      'draftState',
      'notes',
      'answers',
      'lastSubmittedAnswer',
      'attemptHistory',
      'firstAttempt',
      'bestAttempt',
      'latestAttempt',
      'solutionBreakdown',
      'sealedScenario',
      'completionProof',
      'evidence',
      'briefing',
      'objective',
      'text',
    ];
    for (const field of forbiddenPrivateFields) {
      expect(academyMetaFn).not.toContain(`'${field}'`);
      expect(dynamicMetaFn).not.toContain(`'${field}'`);
    }

    // 4. Blueprint schemas exist for the sanitized metadata collections
    const entities = (
      blueprint as {
        entities?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
      }
    ).entities;
    expect(entities?.AcademyActivityMetadata).toBeDefined();
    expect(entities?.DynamicActivityMetadata).toBeDefined();
  });
});
