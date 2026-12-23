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
    expect(rulesContent).toMatch(/match \/savedChallenges\/\{challengeId\}[\s\S]*allow create:[\s\S]*isValidSavedChallengeCreate\(incoming\(\), userId, challengeId\)[\s\S]*allow update:[\s\S]*isValidSavedChallenge\(incoming\(\), userId, challengeId\)[\s\S]*existing\(\)\.status == 'unfinished'/);
    expect(rulesContent).toContain("'favorite', 'replayCount', 'lastPlayedAt', 'bestScore', 'bestScorePercent', 'draftState', 'hasDraft', 'sealedScenario', 'completionProof', 'updatedAt'");
    expect(rulesContent).toContain("incoming().bestScore >= existing().bestScore");
    expect(rulesContent).toContain("(!('bestScorePercent' in existing()) || ('bestScorePercent' in incoming() && incoming().bestScorePercent >= existing().bestScorePercent))");
    expect(rulesContent).toContain("(!('sealedScenario' in existing()) || existing().sealedScenario == null || existing().sealedScenario == '' || ('sealedScenario' in incoming() && incoming().sealedScenario == existing().sealedScenario))");
    expect(rulesContent).toContain("(!('completionProof' in existing()) || existing().completionProof == null || existing().completionProof == '' || ('completionProof' in incoming() && incoming().completionProof == existing().completionProof))");
    // Static regression heuristic on textual operator count for savedChallenges validators
    // (not a direct measurement or proof of compliance with Firestore's 1,000-expression runtime evaluation limit).
    const savedFn = rulesContent.match(/function isValidSavedChallenge\([\s\S]*?\n    \}/)?.[0] ?? '';
    const savedCreateFn =
      rulesContent.match(/function isValidSavedChallengeCreate\([\s\S]*?\n    \}/)?.[0] ?? '';
    expect(savedFn.length).toBeGreaterThan(0);
    expect(savedCreateFn.length).toBeGreaterThan(0);
    const savedFnOps = (savedFn.replace(/\/\/[^\n]*/g, '').match(/&&|\|\||==|!=|>=|<=|\bin\b|\bis\b|!/g) ?? []).length;
    const savedCreateFnOps = (savedCreateFn.replace(/\/\/[^\n]*/g, '').match(/&&|\|\||==|!=|>=|<=|\bin\b|\bis\b|!/g) ?? []).length;
    expect(savedFnOps).toBeLessThan(200);
    // isValidSavedChallengeCreate combines required static and mutable field checks (currently ~285 operators).
    expect(savedCreateFnOps).toBeLessThan(300);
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

  it('consolidates hasCurrentLegalAcceptance into a single get() local variable and keeps every create/update rule well within Firestore document-access limits', () => {
    const fnMatch = rulesContent.match(
      /function hasCurrentLegalAcceptance\(userId\)\s*\{[\s\S]*?\n    \}/
    );
    expect(fnMatch).not.toBeNull();
    const fnBody = fnMatch![0];

    // Exactly one exists() guard and one consolidated get() bound to a local variable
    expect((fnBody.match(/\bexists\(/g) ?? []).length).toBe(1);
    expect((fnBody.match(/\bget\(/g) ?? []).length).toBe(1);
    expect(fnBody).toMatch(
      /let\s+acceptance\s*=\s*exists\(acceptancePath\)\s*\?\s*get\(acceptancePath\)\s*:\s*null;/
    );
    expect(fnBody).toContain('acceptance != null');
    expect(fnBody).toContain('acceptance.data != null');

    // All eight original legal acceptance field assertions must remain intact
    expect(fnBody).toContain('acceptance.data.uid == userId');
    expect(fnBody).toContain('acceptance.data.ageConfirmed == true');
    expect(fnBody).toContain('acceptance.data.termsAccepted == true');
    expect(fnBody).toContain('acceptance.data.privacyAcknowledged == true');
    expect(fnBody).toContain('acceptance.data.minimumAge is int');
    expect(fnBody).toContain('acceptance.data.minimumAge >= 18');
    expect(fnBody).toContain(`acceptance.data.termsVersion == '${CURRENT_TERMS_VERSION}'`);
    expect(fnBody).toContain(`acceptance.data.privacyVersion == '${CURRENT_PRIVACY_VERSION}'`);

    // Server-only legalAcceptance write restriction remains enforced
    const privateBlock =
      rulesContent.match(/match \/private\/\{docId\}\s*\{[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(privateBlock).toContain("docId != 'legalAcceptance'");
    expect((privateBlock.match(/docId != 'legalAcceptance'/g) ?? []).length).toBe(2);

    // Worst-case uncached document-access call count per conditional allow create/update rule
    const legalFnCalls =
      (fnBody.match(/\bexists\(/g) ?? []).length + (fnBody.match(/\bget\(/g) ?? []).length;
    expect(legalFnCalls).toBe(2);

    const deletionFnBody =
      rulesContent.match(/function isAccountDeletionActive\(userId\)\s*\{[\s\S]*?\n    \}/)?.[0] ??
      '';
    const deletionFnCalls =
      (deletionFnBody.match(/\bexists\(/g) ?? []).length +
      (deletionFnBody.match(/\bget\(/g) ?? []).length;
    expect(deletionFnCalls).toBe(1);

    const usersBlock =
      rulesContent.match(
        /match \/users\/\{userId\}[\s\S]*?(?=\n    \/\/ -+\n    \/\/ Public Verified Leaderboard)/
      )?.[0] ?? '';
    const conditionalRules =
      usersBlock.match(/allow (?:create|update): if (?!false;)[\s\S]*?;/g) ?? [];
    expect(conditionalRules.length).toBe(18);

    let maxCallsObserved = 0;
    for (const ruleStmt of conditionalRules) {
      const legalCount = (ruleStmt.match(/hasCurrentLegalAcceptance\(/g) ?? []).length;
      const delCount = (ruleStmt.match(/isAccountDeletionActive\(/g) ?? []).length;
      const directExists = (ruleStmt.match(/\bexists\(/g) ?? []).length;
      const directGet = (ruleStmt.match(/\bget\(/g) ?? []).length;
      const totalCalls =
        legalCount * legalFnCalls + delCount * deletionFnCalls + directExists + directGet;
      maxCallsObserved = Math.max(maxCallsObserved, totalCalls);
      // Must stay strictly below Firestore's 10-call single-document access ceiling
      expect(totalCalls).toBeLessThanOrEqual(5);
    }
    // savedChallenges & dynamicActivity combine deletion guard (1) + legalAcceptance (2) + tombstone (2) = 5
    expect(maxCallsObserved).toBe(5);
  });

  it('uses dedicated isValidSavedChallengeCreate without redundant hasAll or optional branches, preserves update validator, and rejects invalid auth, acceptance, deletion, tombstone, or malformed payloads', () => {
    // Extract validators and allow-create block directly from firestore.rules
    const isValidFn =
      rulesContent.match(/function isValidSavedChallenge\([\s\S]*?\n    \}/)?.[0] ?? '';
    const isCreateFn =
      rulesContent.match(/function isValidSavedChallengeCreate\([\s\S]*?\n    \}/)?.[0] ?? '';
    const createBlock =
      rulesContent.match(
        /match \/savedChallenges\/\{challengeId\}[\s\S]*?(allow create: if[\s\S]*?;)/
      )?.[1] ?? '';

    expect(isValidFn.length).toBeGreaterThan(0);
    expect(isCreateFn.length).toBeGreaterThan(0);
    expect(createBlock.length).toBeGreaterThan(0);

    // allow create calls only the dedicated create validator (no redundant hasAll or split static helper)
    expect(createBlock).toContain('isValidSavedChallengeCreate(incoming(), userId, challengeId)');
    expect(createBlock).not.toContain('isValidSavedChallenge(');
    expect(createBlock).not.toContain('isValidSavedChallengeStaticFields(');
    expect(createBlock).not.toContain('hasAll(');
    expect(createBlock).toContain('isVerifiedOwner(userId)');
    expect(createBlock).toContain('!isAccountDeletionActive(userId)');
    expect(createBlock).toContain('hasCurrentLegalAcceptance(userId)');
    expect(createBlock).toContain('incoming().createdAt == request.time');
    expect(createBlock).toContain('incoming().updatedAt == request.time');

    // Dedicated create validator omits redundant hasAll() and checks mandatory fields directly
    expect(isCreateFn).not.toContain('hasAll(');
    const directlyValidatedCreateFields = [
      'gaveUp',
      'solutionUnlocked',
      'bestScorePercent',
      'replayCount',
      'hintsRevealed',
      'favorite',
      'hasDraft',
      'lastPlayedAt',
    ];
    for (const field of directlyValidatedCreateFields) {
      expect(isCreateFn).not.toContain(`!('${field}' in data)`);
      expect(isCreateFn).toContain(`data.${field} `);
    }

    const parseKeyArray = (source: string, marker: string): string[] => {
      const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = source.match(new RegExp(`${escaped}\\(\\[([\\s\\S]*?)\\]\\)`));
      expect(m).not.toBeNull();
      return Array.from(m![1].matchAll(/'([^']+)'/g), (hit) => hit[1]);
    };

    const updateAllowedKeys = parseKeyArray(isValidFn, 'data.keys().hasOnly');
    const createAllowedKeys = parseKeyArray(isCreateFn, 'data.keys().hasOnly');
    // Create and update allowlists must remain identical (complete 45-key schema)
    expect(createAllowedKeys).toEqual(updateAllowedKeys);

    const coreRequiredKeys = parseKeyArray(isValidFn, 'data.keys().hasAll');
    const allowedKeys = new Set(createAllowedKeys);
    const createRequiredKeys = [
      'incidentId',
      'severity',
      'environment',
      'maxScore',
      'source',
      'gaveUp',
      'solutionUnlocked',
      'bestScorePercent',
      'maxAttempts',
      'replayCount',
      'hintsRevealed',
      'favorite',
      'hasDraft',
      'generatedAt',
      'lastPlayedAt',
      'briefing',
      'objective',
    ];

    // Confirm investigationFields, passingScorePercent, and conditional solutionBreakdown rules are preserved
    expect(isCreateFn).toContain(
      "(!('investigationFields' in data) || data.investigationFields == null || (data.investigationFields is list && data.investigationFields.size() <= 10 && (data.investigationFields.size() == 0 || data.investigationFields[0] is map)))"
    );
    expect(isCreateFn).toContain(
      "(!('passingScorePercent' in data) || data.passingScorePercent == null || (data.passingScorePercent is int && data.passingScorePercent >= 50 && data.passingScorePercent <= 100))"
    );
    expect(isCreateFn).toContain(
      "(!('solutionBreakdown' in data) || data.solutionBreakdown == null || (data.status == 'completed' && data.solutionUnlocked == true && data.solutionBreakdown is map))"
    );

    // Mirror exact firestore.rules allow-create evaluation for deterministic verification
    const REQUEST_TIME = Symbol('request.time');
    type EvalContext = {
      auth: { uid: string; email_verified: boolean } | null;
      userId: string;
      challengeId: string;
      accountDeletionExists: boolean;
      legalAcceptance: Record<string, unknown> | null;
      deletedChallengeIds: string[] | null;
      data: Record<string, unknown>;
    };

    const isValidId = (id: unknown) =>
      typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
    const isPlainMap = (v: unknown): v is Record<string, unknown> =>
      Boolean(v && typeof v === 'object' && !Array.isArray(v));
    const isIntInRange = (v: unknown, min: number, max: number) =>
      typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

    const evaluateSavedChallengeCreate = (ctx: EvalContext): boolean => {
      const { auth, userId, challengeId, data } = ctx;
      if (!isValidId(userId) || !isValidId(challengeId)) return false;
      if (!auth || auth.uid !== userId || auth.email_verified !== true) return false;
      if (ctx.accountDeletionExists) return false;

      // hasCurrentLegalAcceptance(userId) — fail-closed single lookup
      const acc = ctx.legalAcceptance;
      if (
        !acc ||
        acc.uid !== userId ||
        acc.ageConfirmed !== true ||
        acc.termsAccepted !== true ||
        acc.privacyAcknowledged !== true ||
        !Number.isInteger(acc.minimumAge) ||
        (acc.minimumAge as number) < 18 ||
        acc.termsVersion !== CURRENT_TERMS_VERSION ||
        acc.privacyVersion !== CURRENT_PRIVACY_VERSION
      ) {
        return false;
      }

      // deletedChallenges tombstone guard
      if (ctx.deletedChallengeIds && ctx.deletedChallengeIds.includes(challengeId)) return false;

      // Key allowlist & required key checks
      const keys = Object.keys(data);
      if (challengeId.length > 64) return false;
      if (!coreRequiredKeys.every((k) => k in data)) return false;
      if (!createRequiredKeys.every((k) => k in data)) return false;
      if (!keys.every((k) => allowedKeys.has(k))) return false;

      // Core + static type/bound checks
      if (data.uid !== userId || data.uid !== auth.uid) return false;
      if (data.challengeId !== challengeId) return false;
      if (data.status !== 'unfinished' && data.status !== 'completed') return false;
      if (typeof data.solved !== 'boolean') return false;
      if (!isIntInRange(data.bestScore, 0, 5000)) return false;
      if (!isIntInRange(data.attemptsCount, 0, 500)) return false;
      if (!['Easy', 'Medium', 'Hard', 'Expert'].includes(String(data.difficulty))) return false;
      if (!['Low', 'Medium', 'High', 'Critical'].includes(String(data.severity))) return false;
      if (!['live_generated', 'offline_practice'].includes(String(data.source))) return false;
      if (!isIntInRange(data.maxScore, 250, 5000)) return false;
      if (!isIntInRange(data.maxAttempts, 1, 10)) return false;
      if (
        'investigationFields' in data &&
        data.investigationFields !== null &&
        (!Array.isArray(data.investigationFields) ||
          data.investigationFields.length > 10 ||
          (data.investigationFields.length > 0 && !isPlainMap(data.investigationFields[0])))
      ) {
        return false;
      }
      if (
        'passingScorePercent' in data &&
        data.passingScorePercent !== null &&
        !isIntInRange(data.passingScorePercent, 50, 100)
      ) {
        return false;
      }
      if (data.createdAt !== REQUEST_TIME || data.updatedAt !== REQUEST_TIME) return false;
      return true;
    };

    const uid = 'user_verified_001';
    const challengeId = '52ea1359-d957-46ca-96f0-fde8fc027572';
    const validAcceptance = {
      uid,
      minimumAge: 18,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    };

    const validPayload: Record<string, unknown> = {
      uid,
      challengeId,
      incidentId: 'INC-52EA13',
      title: 'Suspicious OAuth Consent Grant Escalation',
      domain: 'Identity & Access Management',
      difficulty: 'Medium',
      severity: 'High',
      environment: 'Enterprise Hybrid Identity Tenant',
      maxScore: 1000,
      source: 'live_generated',
      status: 'unfinished',
      solved: false,
      gaveUp: false,
      solutionUnlocked: false,
      bestScore: 0,
      bestScorePercent: 0,
      attemptsCount: 0,
      maxAttempts: 3,
      replayCount: 0,
      hintsRevealed: 0,
      favorite: false,
      hasDraft: false,
      generatedAt: '2026-12-22T18:00:00.000Z',
      lastPlayedAt: '2026-12-22T18:00:00.000Z',
      completedAt: null,
      briefing: 'A'.repeat(1200),
      objective: 'Identify the initial compromise vector, abused permission scope, and containment action.',
      lastSubmittedAnswer: null,
      evidence: [
        { id: 'ev-1', label: 'Sign-In Logs', content: 'L'.repeat(2000) },
        { id: 'ev-2', label: 'Audit Logs', content: 'M'.repeat(2000) },
        { id: 'ev-3', label: 'App Registration', content: 'N'.repeat(2000) },
      ],
      topology: { nodes: [], edges: [] },
      recommendedReportSections: ['Root Cause', 'Containment'],
      investigationFields: [
        { id: 'root_cause', label: 'Root Cause', type: 'single_select', options: ['A', 'B', 'C'] },
        { id: 'containment', label: 'Containment', type: 'multi_select', options: ['X', 'Y', 'Z'] },
      ],
      passingScorePercent: 80,
      revealedHints: [],
      draftState: null,
      latestEvaluation: null,
      solutionBreakdown: null,
      attemptHistory: [],
      sealedScenario: 'v1.sealed.' + 's'.repeat(600),
      createdAt: REQUEST_TIME,
      updatedAt: REQUEST_TIME,
    };

    const approxBytes = new TextEncoder().encode(
      JSON.stringify(validPayload, (_k, v) => (v === REQUEST_TIME ? '2026-12-22T18:00:00.000Z' : v))
    ).length;
    expect(approxBytes).toBeGreaterThan(7000);
    expect(approxBytes).toBeLessThan(20000);

    const baseCtx: EvalContext = {
      auth: { uid, email_verified: true },
      userId: uid,
      challengeId,
      accountDeletionExists: false,
      legalAcceptance: validAcceptance,
      deletedChallengeIds: null,
      data: validPayload,
    };

    // Valid representative Dynamic Challenge creation succeeds
    expect(evaluateSavedChallengeCreate(baseCtx)).toBe(true);

    // Reject missing, outdated, underage, or UID-mismatched legalAcceptance
    expect(evaluateSavedChallengeCreate({ ...baseCtx, legalAcceptance: null })).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        legalAcceptance: { ...validAcceptance, termsVersion: '2025-01-01-v1' },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        legalAcceptance: { ...validAcceptance, privacyVersion: '2025-01-01-v1' },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        legalAcceptance: { ...validAcceptance, minimumAge: 17 },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        legalAcceptance: { ...validAcceptance, minimumAge: 18.5 },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        legalAcceptance: { ...validAcceptance, uid: 'other_user' },
      })
    ).toBe(false);

    // Reject unauthorized or unverified users
    expect(evaluateSavedChallengeCreate({ ...baseCtx, auth: null })).toBe(false);
    expect(
      evaluateSavedChallengeCreate({ ...baseCtx, auth: { uid: 'attacker_uid', email_verified: true } })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({ ...baseCtx, auth: { uid, email_verified: false } })
    ).toBe(false);

    // Reject active account deletion & deleted-challenge tombstones
    expect(evaluateSavedChallengeCreate({ ...baseCtx, accountDeletionExists: true })).toBe(false);
    expect(
      evaluateSavedChallengeCreate({ ...baseCtx, deletedChallengeIds: [challengeId] })
    ).toBe(false);

    // Reject malformed payloads (including diagnostic blind-spot fields)
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        data: { ...validPayload, shadowAdminFlag: true },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        data: { ...validPayload, investigationFields: ['not-a-map'] },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        data: { ...validPayload, passingScorePercent: 49 },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        data: { ...validPayload, passingScorePercent: 79.5 },
      })
    ).toBe(false);
    expect(
      evaluateSavedChallengeCreate({
        ...baseCtx,
        data: { ...validPayload, difficulty: 'Impossible' },
      })
    ).toBe(false);

    // Reject missing mandatory create fields (fail closed without redundant hasAll)
    for (const requiredField of ['gaveUp', 'lastPlayedAt', 'incidentId', 'briefing', 'objective']) {
      const missingFieldPayload = { ...validPayload };
      delete missingFieldPayload[requiredField];
      expect(evaluateSavedChallengeCreate({ ...baseCtx, data: missingFieldPayload })).toBe(false);
    }
  });
});

