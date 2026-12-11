import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  GenerateDynamicChallengeRequest,
  SubmitDynamicChallengeRequest,
} from '../types/game';

export async function generateDynamicChallenge(
  payload: GenerateDynamicChallengeRequest
): Promise<DynamicChallengePublic> {
  const response = await fetch('/api/dynamic-challenges/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

export async function submitDynamicChallengeAnswer(
  sessionId: string,
  payload: SubmitDynamicChallengeRequest
): Promise<DynamicChallengeEvaluation> {
  const response = await fetch(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicChallengeEvaluation & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to evaluate answer (${response.status}).`);
  }

  return data;
}
