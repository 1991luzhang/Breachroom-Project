export type DynamicSelectionFieldType = 'single_select' | 'multi_select';

export interface DynamicSelectionOptionLike {
  id?: unknown;
  label?: unknown;
}

export interface DynamicSelectionFieldLike {
  id?: unknown;
  label?: unknown;
  type?: unknown;
  options?: unknown;
  weight?: unknown;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeId(value: string): string {
  return value.trim().toLowerCase();
}

export function isLegacyAnswerFormatValue(value: unknown): boolean {
  return value === 'freeform' || value === 'structured';
}

/**
 * Date-independent structural check confirming a challenge payload carries
 * valid playable selection-based investigation fields (single_select / multi_select
 * with >= 2 uniquely identified options).
 *
 * NOTE: Never classifies valid selection-based challenges as legacy based on
 * creation or generation timestamps.
 */
export function hasValidSelectionFields(fields: unknown): boolean {
  if (!Array.isArray(fields) || fields.length === 0) return false;
  const seenFieldIds = new Set<string>();

  for (const rawField of fields) {
    if (!isPlainRecord(rawField)) return false;
    const field = rawField as DynamicSelectionFieldLike;

    if (typeof field.id !== 'string' || !field.id.trim()) return false;
    const normalizedFieldId = normalizeId(field.id);
    if (seenFieldIds.has(normalizedFieldId)) return false;
    seenFieldIds.add(normalizedFieldId);

    if (typeof field.label !== 'string' || !field.label.trim()) return false;
    if (field.type !== 'single_select' && field.type !== 'multi_select') return false;
    if (!Array.isArray(field.options) || field.options.length < 2) return false;

    const optionIds = new Set<string>();
    for (const rawOption of field.options) {
      if (!isPlainRecord(rawOption)) return false;
      const option = rawOption as DynamicSelectionOptionLike;
      if (typeof option.id !== 'string' || !option.id.trim()) return false;
      if (typeof option.label !== 'string' || !option.label.trim()) return false;
      optionIds.add(normalizeId(option.id));
    }
    if (optionIds.size < 2) return false;
  }

  return true;
}

/**
 * Returns true if a challenge/entry record carries an explicit legacy marker
 * (`isLegacyFreeText: true` or a legacy `answerFormat` of `freeform`/`structured`).
 */
export function hasExplicitLegacyDynamicMarker(record: unknown): boolean {
  if (!isPlainRecord(record)) return false;
  if (record.isLegacyFreeText === true) return true;
  if (isLegacyAnswerFormatValue(record.answerFormat)) return true;
  if (isPlainRecord(record.draftState) && isLegacyAnswerFormatValue(record.draftState.answerFormat)) {
    return true;
  }
  return false;
}

/**
 * Shared client/Firestore/guest check for public Dynamic Challenge records that
 * intentionally do not expose plaintext server gradingRules.
 */
export function isValidSelectionBasedChallengeRecord(record: unknown): boolean {
  if (!isPlainRecord(record)) return false;
  if (record.isLegacyFreeText === true) return false;
  if (isLegacyAnswerFormatValue(record.answerFormat)) return false;
  return hasValidSelectionFields(record.investigationFields);
}
