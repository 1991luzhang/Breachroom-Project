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
  public readonly errorCode?: string;

  constructor(message: string, status: number, errorCode?: string) {
    super(message);
    this.name = 'AcademyApiError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

export async function fetchAcademyCatalog(
  signal?: AbortSignal,
  token?: string | null
): Promise<AcademyCatalogResponse> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyCatalogResponse & { error?: string; errorCode?: string }
    >('/api/academy/catalog', {
      headers,
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Loading Training Academy catalog timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to load Training Academy catalog.',
        res.status,
        data?.errorCode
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
  signal?: AbortSignal,
  token?: string | null
): Promise<AcademyChallengePublic> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyChallengePublic & { error?: string; errorCode?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}`, {
      headers,
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Loading Training Academy challenge timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to load Training Academy challenge.',
        res.status,
        data?.errorCode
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
  signal?: AbortSignal,
  token?: string | null
): Promise<AcademyRevealHintResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyRevealHintResponse & { error?: string; errorCode?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}/hints`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ hintIndex }),
      signal,
      timeoutMs: 12_000,
      timeoutMessage: 'Loading hint timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to reveal hint.',
        res.status,
        data?.errorCode
      );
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
    token?: string | null;
  }
): Promise<AcademySubmitResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options?.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademySubmitResponse & { error?: string; errorCode?: string }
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
        res.status,
        data?.errorCode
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
  signal?: AbortSignal,
  token?: string | null
): Promise<AcademyRevealSolutionResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  try {
    const { response: res, data, parseError } = await fetchJsonWithTimeout<
      AcademyRevealSolutionResponse & { error?: string; errorCode?: string }
    >(`/api/academy/challenges/${encodeURIComponent(challengeId)}/reveal-solution`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
      signal,
      timeoutMs: 12_000,
      timeoutMessage: 'Loading solution breakdown timed out. Please try again.',
    });
    if (!res.ok) {
      throw new AcademyApiError(
        data?.error || 'Unable to unlock solution.',
        res.status,
        data?.errorCode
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
