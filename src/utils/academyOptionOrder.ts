import type {
  AcademyFieldOption,
  AcademyInvestigationField,
} from '../../shared/academy';

const GUEST_OPTION_SEED_STORAGE_KEY = 'breachroom_academy_option_seed_v1:guest';

let inMemoryGuestSeed: string | null = null;

function hashStringFnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateRandomSeedToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint32Array(2);
      crypto.getRandomValues(bytes);
      return `${bytes[0].toString(36)}-${bytes[1].toString(36)}`;
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/**
 * Returns a stable randomization seed scoped per user account (`user:<uid>`)
 * or per isolated guest browser session (`guest:<token>` stored in localStorage).
 */
export function getAcademyOptionOrderSeed(scopeUid?: string | null): string {
  const normalizedUid = typeof scopeUid === 'string' ? scopeUid.trim() : '';
  if (normalizedUid) {
    return `user:${normalizedUid}`;
  }

  try {
    const existing = window.localStorage.getItem(GUEST_OPTION_SEED_STORAGE_KEY);
    if (existing && existing.trim()) {
      inMemoryGuestSeed = existing.trim();
      return inMemoryGuestSeed;
    }
    const created = `guest:${generateRandomSeedToken()}`;
    window.localStorage.setItem(GUEST_OPTION_SEED_STORAGE_KEY, created);
    inMemoryGuestSeed = created;
    return created;
  } catch {
    if (!inMemoryGuestSeed) {
      inMemoryGuestSeed = `guest:${generateRandomSeedToken()}`;
    }
    return inMemoryGuestSeed;
  }
}

/**
 * Deterministically shuffles option IDs using FNV-1a + Mulberry32 Fisher-Yates.
 * Guarantees a non-identity permutation when at least 2 options exist so
 * authoring order (e.g. canonical answer first) is never exposed verbatim.
 */
export function buildRandomizedOptionOrder(
  optionIds: readonly string[],
  scopeUid: string | null | undefined,
  challengeId: string,
  fieldId: string,
): string[] {
  const uniqueIds = Array.from(new Set(optionIds.filter((id) => typeof id === 'string' && id.trim().length > 0)));
  if (uniqueIds.length <= 1) {
    return uniqueIds;
  }

  const seedStr = `${getAcademyOptionOrderSeed(scopeUid)}|${challengeId}|${fieldId}`;
  const rng = createMulberry32(hashStringFnv1a(seedStr));
  const shuffled = [...uniqueIds];

  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  // Ensure the shuffled order differs from the authoring order when possible.
  const isIdentity = shuffled.every((id, idx) => id === uniqueIds[idx]);
  if (isIdentity) {
    const shift = 1 + (Math.floor(rng() * (shuffled.length - 1)) % (shuffled.length - 1));
    return [...shuffled.slice(shift), ...shuffled.slice(0, shift)];
  }

  return shuffled;
}

/**
 * Resolves a field's display option order.
 * Preserves any previously persisted order across retries, refreshes, navigation,
 * and login/logout cycles while gracefully filtering removed IDs and appending
 * newly added IDs in deterministic randomized order.
 */
export function resolveFieldOptionOrder(
  field: AcademyInvestigationField,
  savedOrder: readonly string[] | undefined,
  scopeUid: string | null | undefined,
  challengeId: string,
): string[] {
  const validIds = field.options.map((opt) => opt.id);
  const validSet = new Set(validIds);

  if (Array.isArray(savedOrder) && savedOrder.length > 0) {
    const preserved: string[] = [];
    const seen = new Set<string>();
    for (const rawId of savedOrder) {
      if (typeof rawId === 'string' && validSet.has(rawId) && !seen.has(rawId)) {
        seen.add(rawId);
        preserved.push(rawId);
      }
    }

    if (preserved.length === validIds.length) {
      return preserved;
    }

    if (preserved.length > 0) {
      const missing = validIds.filter((id) => !seen.has(id));
      const randomizedMissing =
        missing.length > 1
          ? buildRandomizedOptionOrder(missing, scopeUid, challengeId, `${field.id}:missing`)
          : missing;
      return [...preserved, ...randomizedMissing];
    }
  }

  return buildRandomizedOptionOrder(validIds, scopeUid, challengeId, field.id);
}

export interface ResolvedChallengeOptionOrders {
  optionOrderByField: Record<string, string[]>;
  orderedOptionsByField: Record<string, AcademyFieldOption[]>;
}

/**
 * Computes and returns both the persistable `optionOrderByField` map and the
 * ready-to-render `orderedOptionsByField` option arrays for every field in a challenge.
 */
export function resolveChallengeOptionOrders(
  fields: readonly AcademyInvestigationField[],
  savedOrderByField: Record<string, string[]> | undefined,
  scopeUid: string | null | undefined,
  challengeId: string,
): ResolvedChallengeOptionOrders {
  const optionOrderByField: Record<string, string[]> = {};
  const orderedOptionsByField: Record<string, AcademyFieldOption[]> = {};

  for (const field of fields) {
    const order = resolveFieldOptionOrder(
      field,
      savedOrderByField?.[field.id],
      scopeUid,
      challengeId,
    );
    optionOrderByField[field.id] = order;

    const byId = new Map(field.options.map((opt) => [opt.id, opt]));
    orderedOptionsByField[field.id] = order
      .map((id) => byId.get(id))
      .filter((opt): opt is AcademyFieldOption => Boolean(opt));
  }

  return { optionOrderByField, orderedOptionsByField };
}

/**
 * Sanitizes persisted or legacy answers against selection-only Academy fields.
 * - Drops any legacy free-text answers or unknown option IDs safely without throwing.
 * - Returns `''` for `single_select` when invalid/missing, and `[]` for `multi_select`.
 * - Deduplicates `multi_select` option IDs while preserving valid selections.
 */
export function sanitizeSelectionAnswers(
  fields: readonly AcademyInvestigationField[],
  rawAnswers: Record<string, string | string[]> | undefined | null,
): Record<string, string | string[]> {
  const sanitized: Record<string, string | string[]> = {};
  const source = rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {};

  for (const field of fields) {
    const validIds = new Set(field.options.map((opt) => opt.id));
    const rawValue = source[field.id];

    if (field.type === 'multi_select') {
      const candidates = Array.isArray(rawValue)
        ? rawValue
        : typeof rawValue === 'string' && rawValue.trim()
          ? [rawValue.trim()]
          : [];
      const seen = new Set<string>();
      const validSelections: string[] = [];
      for (const item of candidates) {
        if (typeof item === 'string' && validIds.has(item) && !seen.has(item)) {
          seen.add(item);
          validSelections.push(item);
        }
      }
      sanitized[field.id] = validSelections;
    } else {
      const candidate =
        typeof rawValue === 'string'
          ? rawValue.trim()
          : Array.isArray(rawValue) && typeof rawValue[0] === 'string'
            ? rawValue[0].trim()
            : '';
      sanitized[field.id] = validIds.has(candidate) ? candidate : '';
    }
  }

  return sanitized;
}
