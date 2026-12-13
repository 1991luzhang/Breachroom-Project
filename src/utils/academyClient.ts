import type {
  AcademyCatalogResponse,
  AcademyChallengePublic,
  AcademyRevealHintResponse,
  AcademyRevealSolutionResponse,
  AcademySubmitResponse,
} from '../../shared/academy';
import { fetchWithTimeout } from './fetchWithTimeout';

export class AcademyApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AcademyApiError';
    this.status = status;
  }
}

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  if (!res.ok) {
    let errText = fallbackMsg;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) errText = payload.error;
    } catch {
      // Ignore parse error
    }
    throw new AcademyApiError(errText, res.status);
  }
  return (await res.json()) as T;
}

const ACADEMY_FETCH_TIMEOUT_MS = 20_000;

export async function fetchAcademyCatalog(signal?: AbortSignal): Promise<AcademyCatalogResponse> {
  const res = await fetchWithTimeout('/api/academy/catalog', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
    timeoutMs: ACADEMY_FETCH_TIMEOUT_MS,
  });
  return parseJsonOrThrow<AcademyCatalogResponse>(res, 'Unable to load Training Academy catalog.');
}

export async function fetchAcademyChallenge(
  challengeId: string,
  signal?: AbortSignal
): Promise<AcademyChallengePublic> {
  const res = await fetchWithTimeout(`/api/academy/challenges/${encodeURIComponent(challengeId)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
    timeoutMs: ACADEMY_FETCH_TIMEOUT_MS,
  });
  return parseJsonOrThrow<AcademyChallengePublic>(res, 'Unable to load Training Academy challenge.');
}

export async function revealAcademyHint(
  challengeId: string,
  hintIndex: number,
  signal?: AbortSignal
): Promise<AcademyRevealHintResponse> {
  const res = await fetchWithTimeout(
    `/api/academy/challenges/${encodeURIComponent(challengeId)}/hints`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hintIndex }),
      signal,
      timeoutMs: ACADEMY_FETCH_TIMEOUT_MS,
    }
  );
  return parseJsonOrThrow<AcademyRevealHintResponse>(res, 'Unable to reveal hint.');
}

export async function submitAcademyAttempt(
  challengeId: string,
  answers: Record<string, string | string[]>,
  options?: { alreadyUnlockedSolution?: boolean; signal?: AbortSignal }
): Promise<AcademySubmitResponse> {
  const res = await fetchWithTimeout(
    `/api/academy/challenges/${encodeURIComponent(challengeId)}/submit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answers,
        alreadyUnlockedSolution: options?.alreadyUnlockedSolution === true,
      }),
      signal: options?.signal,
      timeoutMs: ACADEMY_FETCH_TIMEOUT_MS,
    }
  );
  return parseJsonOrThrow<AcademySubmitResponse>(
    res,
    'Unable to grade your Training Academy submission.'
  );
}

export async function revealAcademySolution(
  challengeId: string,
  signal?: AbortSignal
): Promise<AcademyRevealSolutionResponse> {
  const res = await fetchWithTimeout(
    `/api/academy/challenges/${encodeURIComponent(challengeId)}/reveal-solution`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal,
      timeoutMs: ACADEMY_FETCH_TIMEOUT_MS,
    }
  );
  return parseJsonOrThrow<AcademyRevealSolutionResponse>(
    res,
    'Unable to load the official solution.'
  );
}
