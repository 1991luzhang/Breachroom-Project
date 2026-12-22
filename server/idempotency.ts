import type { Request } from 'express';

const IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

export interface StoredIdempotentResponse {
  statusCode: number;
  body: unknown;
  committedAt: number;
}

export type IdempotencyBeginResult =
  | { status: 'new'; compositeKey: string }
  | { status: 'completed'; response: StoredIdempotentResponse }
  | { status: 'in_flight'; promise: Promise<StoredIdempotentResponse | null> };

interface InFlightEntry {
  startedAt: number;
  promise: Promise<StoredIdempotentResponse | null>;
  resolve: (val: StoredIdempotentResponse | null) => void;
}

/**
 * Extracts and validates an optional client idempotency key from `X-Idempotency-Key`
 * header or `req.body.idempotencyKey`. Returns `null` if omitted or invalid.
 */
export function extractIdempotencyKey(req: Request): string | null {
  const headerVal = req.header('x-idempotency-key');
  const bodyObj =
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
  const bodyVal = typeof bodyObj?.idempotencyKey === 'string' ? bodyObj.idempotencyKey : null;
  const raw = (headerVal || bodyVal || '').trim();
  if (!raw || !IDEMPOTENCY_KEY_REGEX.test(raw)) {
    return null;
  }
  return raw;
}

/**
 * Bounded, actor- and route-scoped idempotency coordinator.
 *
 * Guarantees:
 * - If a client retries an operation with the same `(scope, key)` AFTER the server
 *   already committed it (e.g., because the client timed out before receiving the
 *   response), the original committed `{ statusCode, body }` is replayed immediately
 *   with ZERO duplicate quota/attempt/hint/email consumption.
 * - If a concurrent duplicate retry arrives WHILE the first request is still executing,
 *   the second caller can await the same in-flight promise (or receive a clean 409)
 *   without double-executing side effects.
 * - If the first request fails before committing (non-committed error / abort), `abort()`
 *   releases the key so the user can retry cleanly.
 */
export class IdempotencyStore {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly completed = new Map<string, StoredIdempotentResponse>();
  private readonly inFlight = new Map<string, InFlightEntry>();

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? 15 * 60_000;
    this.maxEntries = options?.maxEntries ?? 2000;
  }

  private pruneExpired(nowMs = Date.now()): void {
    for (const [k, entry] of this.completed.entries()) {
      if (nowMs - entry.committedAt >= this.ttlMs) {
        this.completed.delete(k);
      }
    }
    // Evict oldest completed entries if over bounded capacity
    while (this.completed.size > this.maxEntries) {
      const oldestKey = this.completed.keys().next().value;
      if (oldestKey === undefined) break;
      this.completed.delete(oldestKey);
    }
  }

  begin(scope: string, idempotencyKey: string, nowMs = Date.now()): IdempotencyBeginResult {
    this.pruneExpired(nowMs);
    const compositeKey = `${scope}:${idempotencyKey}`;

    const existingCompleted = this.completed.get(compositeKey);
    if (existingCompleted && nowMs - existingCompleted.committedAt < this.ttlMs) {
      // Refresh LRU position
      this.completed.delete(compositeKey);
      this.completed.set(compositeKey, existingCompleted);
      return { status: 'completed', response: existingCompleted };
    }

    const existingInFlight = this.inFlight.get(compositeKey);
    if (existingInFlight) {
      return { status: 'in_flight', promise: existingInFlight.promise };
    }

    let resolveFn!: (val: StoredIdempotentResponse | null) => void;
    const promise = new Promise<StoredIdempotentResponse | null>((resolve) => {
      resolveFn = resolve;
    });
    this.inFlight.set(compositeKey, {
      startedAt: nowMs,
      promise,
      resolve: resolveFn,
    });

    return { status: 'new', compositeKey };
  }

  commit(compositeKey: string, statusCode: number, body: unknown, nowMs = Date.now()): void {
    const stored: StoredIdempotentResponse = {
      statusCode,
      body,
      committedAt: nowMs,
    };
    this.completed.set(compositeKey, stored);
    const entry = this.inFlight.get(compositeKey);
    if (entry) {
      this.inFlight.delete(compositeKey);
      entry.resolve(stored);
    }
    this.pruneExpired(nowMs);
  }

  release(compositeKey: string): void {
    const entry = this.inFlight.get(compositeKey);
    if (entry) {
      this.inFlight.delete(compositeKey);
      entry.resolve(null);
    }
  }

  evictForSubjectKey(subjectKey: string): number {
    if (!subjectKey) return 0;
    const token = `:${subjectKey}:`;
    let removed = 0;
    for (const key of Array.from(this.completed.keys())) {
      if (key.includes(token)) {
        this.completed.delete(key);
        removed += 1;
      }
    }
    for (const [key, entry] of Array.from(this.inFlight.entries())) {
      if (key.includes(token)) {
        this.inFlight.delete(key);
        entry.resolve(null);
        removed += 1;
      }
    }
    return removed;
  }

  /** Test/diagnostic helper */
  size(): { completed: number; inFlight: number } {
    this.pruneExpired();
    return { completed: this.completed.size, inFlight: this.inFlight.size };
  }
}
