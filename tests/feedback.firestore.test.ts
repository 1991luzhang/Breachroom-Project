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
          };
        },
        where(field: string, op: string, value: unknown) {
          return {
            limit(n: number) {
              return {
                async get() {
                  const matched: Array<{ id: string; ref: { id: string; __colName: string } }> = [];
                  for (const [id, docData] of colMap.entries()) {
                    const fieldVal = docData[field];
                    if (op === '<=' && typeof fieldVal === 'number' && typeof value === 'number' && fieldVal <= value) {
                      matched.push({ id, ref: { id, __colName: colName } });
                      if (matched.length >= n) break;
                    }
                  }
                  return { empty: matched.length === 0, docs: matched };
                },
              };
            },
          };
        },
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        delete(ref: { id: string; __colName: string }) {
          ops.push(() => {
            getCollectionMap(ref.__colName).delete(ref.id);
          });
        },
        async commit() {
          for (const op of ops) op();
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
        };
        const result = await fn(tx);
        for (const w of writes) w();
        return result;
      };

      // Serialize transactions just like Firestore optimistic concurrency control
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

describe('FirestoreStore Global Daily Feedback Quota Transactions', () => {
  beforeEach(() => {
    fakeDbState.docs.clear();
    fakeDbState.txChain = Promise.resolve();
  });

  it('enforces atomic global daily feedback quota across multiple server instances, UTC midnight reset, refund, and cleanup exclusion', async () => {
    const config = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-test-proj',
      feedbackGlobalDailyLimit: 50,
    });

    const instanceA = await createPersistenceStore(config);
    const instanceB = await createPersistenceStore(config);
    expect(instanceA.mode).toBe('firestore-admin');
    expect(instanceB.mode).toBe('firestore-admin');

    const day1 = Date.parse('2026-12-12T23:50:00.000Z');

    // Concurrent reservations split across two server instances
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, idx) =>
        (idx % 2 === 0 ? instanceA : instanceB).reserveGlobalFeedbackQuota(50, day1)
      )
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(50);
    expect(results.filter((r) => !r.allowed)).toHaveLength(10);

    const usageAtCap = await instanceB.getGlobalFeedbackUsage(50, day1);
    expect(usageAtCap).toMatchObject({
      dailyDate: '2026-12-12',
      used: 50,
      limit: 50,
      remaining: 0,
      exhausted: true,
    });

    // Refund one definitive failure on same UTC day -> frees 1 slot cleanly
    const refundRes = await instanceA.refundGlobalFeedbackQuota('2026-12-12', day1);
    expect(refundRes).toEqual({ refunded: true, dailyDate: '2026-12-12', used: 49 });

    const bonusReserve = await instanceB.reserveGlobalFeedbackQuota(50, day1);
    expect(bonusReserve.allowed).toBe(true);
    expect(bonusReserve.used).toBe(50);

    // Midnight UTC rollover resets quota atomically
    const day2 = Date.parse('2026-12-13T00:00:05.000Z');
    const usageDay2 = await instanceA.getGlobalFeedbackUsage(50, day2);
    expect(usageDay2).toMatchObject({
      dailyDate: '2026-12-13',
      used: 0,
      remaining: 50,
      exhausted: false,
    });

    // Cleanup sweep never removes global feedback quota record
    const cleanup = await instanceA.cleanupExpiredRecords({ nowMs: day2 + 100_000_000 });
    expect(cleanup.deletedUsageQuotas).toBe(0);
    const reserveDay2 = await instanceB.reserveGlobalFeedbackQuota(50, day2);
    expect(reserveDay2).toMatchObject({ allowed: true, dailyDate: '2026-12-13', used: 1 });
  });
});
