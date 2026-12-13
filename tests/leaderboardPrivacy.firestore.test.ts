import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../server/config';

type DocMap = Map<string, Record<string, unknown>>;

const fakeDbState = {
  docs: new Map<string, DocMap>(),
  txChain: Promise.resolve(),
};

function getCollectionMap(name: string): DocMap {
  let map = fakeDbState.docs.get(name);
  if (!map) {
    map = new Map<string, Record<string, unknown>>();
    fakeDbState.docs.set(name, map);
  }
  return map;
}

function makeFakeFirestore() {
  return {
    collection(colName: string) {
      const colMap = getCollectionMap(colName);
      return {
        doc(docId: string) {
          return {
            id: docId,
            __colName: colName,
            async get() {
              const data = colMap.get(docId);
              return {
                id: docId,
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
              const existing = opts?.merge ? colMap.get(docId) ?? {} : {};
              colMap.set(docId, { ...existing, ...data });
            },
          };
        },
        orderBy() {
          const queryObj = {
            orderBy() {
              return queryObj;
            },
            limit(n: number) {
              return {
                async get() {
                  const docs = Array.from(colMap.entries())
                    .slice(0, n)
                    .map(([id, docData]) => ({
                      id,
                      data: () => ({ ...docData }),
                    }));
                  return { empty: docs.length === 0, docs };
                },
              };
            },
          };
          return queryObj;
        },
        limit(n: number) {
          return {
            async get() {
              const docs = Array.from(colMap.entries())
                .slice(0, n)
                .map(([id, docData]) => ({
                  id,
                  data: () => ({ ...docData }),
                }));
              return { empty: docs.length === 0, docs };
            },
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const run = async () => {
        const writes: Array<() => void> = [];
        const tx = {
          async get(ref: { id: string; __colName: string }) {
            const data = getCollectionMap(ref.__colName).get(ref.id);
            return {
              id: ref.id,
              exists: data !== undefined,
              data: () => (data ? { ...data } : undefined),
            };
          },
          set(
            ref: { id: string; __colName: string },
            data: Record<string, unknown>,
            opts?: { merge?: boolean }
          ) {
            writes.push(() => {
              const colMap = getCollectionMap(ref.__colName);
              const existing = opts?.merge ? colMap.get(ref.id) ?? {} : {};
              colMap.set(ref.id, { ...existing, ...data });
            });
          },
          update(ref: { id: string; __colName: string }, patch: Record<string, unknown>) {
            writes.push(() => {
              const colMap = getCollectionMap(ref.__colName);
              const existing = colMap.get(ref.id) ?? {};
              colMap.set(ref.id, { ...existing, ...patch });
            });
          },
          delete(ref: { id: string; __colName: string }) {
            writes.push(() => {
              getCollectionMap(ref.__colName).delete(ref.id);
            });
          },
        };
        const result = await fn(tx);
        for (const w of writes) w();
        return result;
      };

      const next = fakeDbState.txChain.then(run, run);
      fakeDbState.txChain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };
}

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'mock-app' }],
  getApp: () => ({ name: 'mock-app' }),
  initializeApp: () => ({ name: 'mock-app' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => new Date().toISOString() },
  getFirestore: () => makeFakeFirestore(),
}));

import { createPersistenceStore } from '../server/store';

describe('FirestoreStore Leaderboard Withdrawal & Opt-Out Persistence', () => {
  beforeEach(() => {
    fakeDbState.docs.clear();
    fakeDbState.txChain = Promise.resolve();
  });

  it('withdraws leaderboard document atomically, preserves private rooms, suppresses auto-republish on new rooms/forfeits, and republishes voluntarily', async () => {
    const config = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-test-proj',
    });
    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('firestore-admin');

    // Clear Room 1 for user-a and publish
    const s1 = await store.startCampaignSession({ uid: 'user-a', roomId: 1 });
    expect(s1.session).toBeTruthy();
    const c1 = await store.completeVerifiedCampaignSession({
      uid: 'user-a',
      roomId: 1,
      sessionId: s1.session!.sessionId,
      callsign: 'CipherGhost',
      solutionValid: true,
    });
    expect(c1.status).toBe('ok');
    expect(c1.leaderboardRank).toBe(1);
    expect(getCollectionMap('leaderboard').has('user-a')).toBe(true);

    // Withdraw user-a
    const w = await store.withdrawFromLeaderboard('user-a');
    expect(w.withdrawn).toBe(true);
    expect(w.rank).toBeNull();
    expect(w.entries).toHaveLength(0);
    expect(w.progress.leaderboardHidden).toBe(true);
    expect(w.progress.completedRooms[1].verified).toBe(true);
    expect(getCollectionMap('leaderboard').has('user-a')).toBe(false);

    // Solve Room 2 while withdrawn -> saved privately, leaderboard stays empty
    const s2 = await store.startCampaignSession({ uid: 'user-a', roomId: 2 });
    const c2 = await store.completeVerifiedCampaignSession({
      uid: 'user-a',
      roomId: 2,
      sessionId: s2.session!.sessionId,
      callsign: 'CipherGhost',
      solutionValid: true,
    });
    expect(c2.status).toBe('ok');
    expect(c2.leaderboardRank).toBeNull();
    expect(c2.progress?.completedRooms[2].verified).toBe(true);
    expect(c2.progress?.leaderboardHidden).toBe(true);
    expect(getCollectionMap('leaderboard').has('user-a')).toBe(false);

    // Forfeit Room 3 while withdrawn -> saved privately, leaderboard stays empty
    const f3 = await store.forfeitCampaignRoom({
      uid: 'user-a',
      roomId: 3,
      callsign: 'CipherGhost',
    });
    expect(f3.status).toBe('ok');
    expect(f3.leaderboardRank).toBeNull();
    expect(getCollectionMap('leaderboard').has('user-a')).toBe(false);

    // Voluntarily republish without re-specifying callsign
    const pub = await store.updateCallsignAndPublish('user-a');
    expect(pub.invalidCallsign).toBe(false);
    expect(pub.rank).toBe(1);
    expect(pub.progress.leaderboardHidden).toBe(false);
    expect(getCollectionMap('leaderboard').get('user-a')).toMatchObject({
      uid: 'user-a',
      callsign: 'CipherGhost',
      roomsCleared: 2,
      verified: true,
    });
  });
});
