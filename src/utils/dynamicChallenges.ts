import type {
  AccountEntitlement,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicHintRevealResponse,
  GenerateDynamicChallengeRequest,
  SubmitDynamicChallengeRequest,
} from '../types/game';

function buildHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  return headers;
}

export async function fetchAccountEntitlements(
  idToken?: string | null
): Promise<AccountEntitlement> {
  const response = await fetch('/api/account/entitlements', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
  });
  const data = (await response.json().catch(() => ({}))) as AccountEntitlement & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Unable to load challenge quota and account tier.');
  }
  return data;
}

export async function generateDynamicChallenge(
  payload: GenerateDynamicChallengeRequest,
  idToken?: string | null
): Promise<DynamicChallengePublic> {
  const response = await fetch('/api/dynamic-challenges/generate', {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicChallengePublic & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to generate challenge (${response.status}).`);
  }

  return data;
}

export async function revealDynamicChallengeHint(
  sessionId: string,
  idToken?: string | null
): Promise<DynamicHintRevealResponse> {
  const response = await fetch(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/hints`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify({}),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicHintRevealResponse & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to reveal hint (${response.status}).`);
  }

  return data;
}

export async function submitDynamicChallengeAnswer(
  sessionId: string,
  payload: SubmitDynamicChallengeRequest,
  idToken?: string | null
): Promise<DynamicChallengeEvaluation> {
  const response = await fetch(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/submit`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify({ answer: payload.answer }),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicChallengeEvaluation & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to evaluate answer (${response.status}).`);
  }

  return data;
}
