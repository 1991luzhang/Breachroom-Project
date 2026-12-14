import type {
  AcademyCatalogResponse,
  AcademyChallengePublic,
  AcademyRevealHintResponse,
  AcademyRevealSolutionResponse,
  AcademySubmitResponse,
} from '../../shared/academy';
import { fetchJsonWithTimeout, isTimeoutError } from './fetchWithTimeout';

export class AcademyApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AcademyApiError';
    this.status = status;
  }
}

export async function fetchAcademyCatalog(
  signal?: AbortSignal
): Promise<AcademyCatalogResponse> {
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyCatalogResponse & { error?: string }
    >('/api/academy/catalog', {
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Loading Training Academy catalog timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to load Training Academy catalog.',
        res.status
      );
    }
    if (parseError || !data) {
      throw new AcademyApiError('Received an invalid Training Academy catalog response.', 502);
    }
    return data;
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new AcademyApiError(err.message, 504);
    }
    throw err;
  }
}

export async function fetchAcademyChallenge(
  challengeId: string,
  signal?: AbortSignal
): Promise<AcademyChallengePublic> {
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyChallengePublic & { error?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}`, {
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Loading Training Academy challenge timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to load Training Academy challenge.',
        res.status
      );
    }
    if (parseError || !data || !data.challengeId) {
      throw new AcademyApiError('Received an incomplete challenge payload.', 502);
    }
    return data;
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new AcademyApiError(err.message, 504);
    }
    throw err;
  }
}

export async function revealAcademyHint(
  challengeId: string,
  hintIndex: number,
  signal?: AbortSignal
): Promise<AcademyRevealHintResponse> {
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyRevealHintResponse & { error?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}/hints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hintIndex }),
      signal,
      timeoutMs: 12_000,
      timeoutMessage: 'Loading hint timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(data?.error || 'Unable to reveal hint.', res.status);
    }
    if (parseError || !data || typeof data.hintText !== 'string') {
      throw new AcademyApiError('Received an incomplete hint response.', 502);
    }
    return data;
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new AcademyApiError(err.message, 504);
    }
    throw err;
  }
}

export async function submitAcademyAttempt(
  challengeId: string,
  answers: Record<string, string | string[]>,
  options?: {
    alreadyUnlockedSolution?: boolean;
    signal?: AbortSignal;
    idempotencyKey?: string;
  }
): Promise<AcademySubmitResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options?.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademySubmitResponse & { error?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        answers,
        alreadyUnlockedSolution: Boolean(options?.alreadyUnlockedSolution),
      }),
      signal: options?.signal,
      timeoutMs: 20_000,
      timeoutMessage:
        'Grading your Training Academy answers timed out. Your inputs are preserved—please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to grade Training Academy answers.',
        res.status
      );
    }
    if (parseError || !data) {
      throw new AcademyApiError(
        'Received an incomplete grading response. Your inputs are preserved—please try again.',
        502
      );
    }
    return data;
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new AcademyApiError(err.message, 504);
    }
    throw err;
  }
}

export async function revealAcademySolution(
  challengeId: string,
  signal?: AbortSignal
): Promise<AcademyRevealSolutionResponse> {
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyRevealSolutionResponse & { error?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}/reveal-solution`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal,
      timeoutMs: 12_000,
      timeoutMessage: 'Loading solution breakdown timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to unlock solution.',
        res.status
      );
    }
    if (parseError || !data || !data.solutionBreakdown) {
      throw new AcademyApiError('Received an incomplete solution payload.', 502);
    }
    return data;
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new AcademyApiError(err.message, 504);
    }
    throw err;
  }
}
