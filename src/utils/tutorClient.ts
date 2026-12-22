import type {
  TutorChallengeType,
  TutorConversationMode,
  TutorQuotaSummary,
  TutorSelectedEvidence,
} from '../types/game';
import {
  isAbortError,
  isTimeoutError,
  openManagedStream,
} from './fetchWithTimeout';
import {
  emitEligibilityRequired,
  isEligibilityRequiredResponse,
} from './eligibilityTransport';
import { getGuestCampaignClientId } from './storage';

export type TutorQuotaInfo = TutorQuotaSummary;

export interface TutorClientProgressPayload {
  revealedHintsCount?: number;
  attemptsUsed?: number;
  solvedProof?: Record<string, unknown> | string;
}

export interface TutorChatRequestPayload {
  challengeType: TutorChallengeType;
  mode?: TutorConversationMode;
  question: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  roomId?: number;
  sessionId?: string;
  challengeId?: string;
  academyChallengeId?: string;
  sealedScenario?: string;
  completionProof?: string;
  clientSnapshot?: unknown;
  selectedEvidence?: TutorSelectedEvidence;
  clientProgress?: TutorClientProgressPayload;
  lastEvaluationSummary?: {
    scorePercent: number;
    correct: boolean;
    keyPointsMissed?: string[];
  };
  hintsRevealedCount?: number;
  revealedHints?: string[];
  stream?: boolean;
}

export interface TutorStreamMeta {
  mode: TutorConversationMode;
  challengeTitle?: string;
  challengeType?: TutorChallengeType;
  threadKey?: string;
  quota?: TutorQuotaInfo;
}

export interface TutorStreamCallbacks {
  onMeta?: (meta: TutorStreamMeta) => void;
  onDelta?: (delta: string) => void;
}

export interface TutorStreamResult {
  reply: string;
  text: string;
  mode: TutorConversationMode;
  challengeTitle?: string;
  challengeType?: TutorChallengeType;
  threadKey?: string;
  quota?: TutorQuotaInfo;
  model?: string;
}

export class TutorClientError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly quotaScope?: string;
  public readonly dailyResetAt?: string;
  public readonly monthlyResetAt?: string;
  public readonly retryable?: boolean;
  public readonly retryAfterSeconds?: number;
  public readonly quota?: TutorQuotaInfo;

  constructor(
    message: string,
    status: number,
    options?: {
      errorCode?: string;
      quotaScope?: string;
      dailyResetAt?: string;
      monthlyResetAt?: string;
      retryable?: boolean;
      retryAfterSeconds?: number;
      quota?: TutorQuotaInfo;
    }
  ) {
    super(message);
    this.name = 'TutorClientError';
    this.status = status;
    this.errorCode = options?.errorCode;
    this.quotaScope = options?.quotaScope;
    this.dailyResetAt = options?.dailyResetAt;
    this.monthlyResetAt = options?.monthlyResetAt;
    this.retryable = options?.retryable;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.quota = options?.quota;
  }
}

export interface StreamTutorTimeoutOptions {
  headerTimeoutMs?: number;
  inactivityTimeoutMs?: number;
  overallTimeoutMs?: number;
}

export interface StreamTutorOptions {
  idToken?: string | null;
  idempotencyKey?: string;
  signal?: AbortSignal;
  callbacks?: TutorStreamCallbacks;
  timeoutOptions?: StreamTutorTimeoutOptions;
}

export async function streamTutorQuestion(
  payload: TutorChatRequestPayload,
  options: StreamTutorOptions = {}
): Promise<TutorStreamResult> {
  const { idToken, idempotencyKey, signal, callbacks, timeoutOptions } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  } else if (payload.challengeType === 'campaign') {
    headers['X-Guest-Session'] = getGuestCampaignClientId();
  }
  if (idempotencyKey) {
    headers['X-Idempotency-Key'] = idempotencyKey;
  }

  const sanitizedPayload: TutorChatRequestPayload = (() => {
    const raw = payload as TutorChatRequestPayload & {
      notes?: unknown;
      answerDraft?: unknown;
      currentAnswerDraft?: unknown;
      clientProgress?: TutorClientProgressPayload & { notes?: unknown; answerDraft?: unknown };
    };
    const {
      notes: _topNotes,
      answerDraft: _topAnswerDraft,
      currentAnswerDraft: _legacyAnswerDraft,
      clientProgress,
      ...restPayload
    } = raw;
    if (!clientProgress) {
      return restPayload;
    }
    const {
      notes: _cpNotes,
      answerDraft: _cpAnswerDraft,
      ...restClientProgress
    } = clientProgress;
    return {
      ...restPayload,
      clientProgress: restClientProgress,
    };
  })();

  let session: Awaited<ReturnType<typeof openManagedStream>>;
  try {
    session = await openManagedStream(
      '/api/tutor/chat',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(sanitizedPayload),
      },
      {
        headerTimeoutMs: timeoutOptions?.headerTimeoutMs ?? 20_000,
        inactivityTimeoutMs: timeoutOptions?.inactivityTimeoutMs ?? 25_000,
        overallTimeoutMs: timeoutOptions?.overallTimeoutMs ?? 70_000,
        signal,
        timeoutMessage:
          'AI Assistant timed out while waiting for a response. Please try again.',
      }
    );
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new TutorClientError(err.message, 504, {
        errorCode: 'tutor_timeout',
        retryable: true,
      });
    }
    throw err;
  }

  const { response: res, readNext, readFallbackText, cleanup } = session;

  try {
    const contentType = res.headers?.get?.('content-type') || '';

    if (!res.ok) {
      let errData: {
        error?: string;
        errorCode?: string;
        quotaScope?: string;
        dailyResetAt?: string;
        monthlyResetAt?: string;
        retryable?: boolean;
        retryAfterSeconds?: number;
        quota?: TutorQuotaInfo;
        tutorQuota?: TutorQuotaInfo;
      } = {};
      try {
        const rawErr = await readFallbackText();
        if (rawErr.trim()) {
          errData = JSON.parse(rawErr) as typeof errData;
        }
      } catch (err) {
        if (isTimeoutError(err)) {
          throw new TutorClientError(err.message, 504, {
            errorCode: 'tutor_timeout',
            retryable: true,
          });
        }
        if (isAbortError(err)) throw err;
      }
      if (isEligibilityRequiredResponse(res.status, errData)) {
        emitEligibilityRequired({
          message: errData.error,
        });
      }
      throw new TutorClientError(
        errData.error || 'AI Assistant is temporarily unavailable. Please try again.',
        res.status,
        {
          errorCode: errData.errorCode,
          quotaScope: errData.quotaScope,
          dailyResetAt: errData.dailyResetAt,
          monthlyResetAt: errData.monthlyResetAt,
          retryable: errData.retryable,
          retryAfterSeconds: errData.retryAfterSeconds,
          quota: errData.tutorQuota ?? errData.quota,
        }
      );
    }

    if (!contentType.includes('text/event-stream') || !res.body) {
      let rawText: string;
      try {
        rawText = await readFallbackText();
      } catch (err) {
        if (isTimeoutError(err)) {
          throw new TutorClientError(err.message, 504, {
            errorCode: 'tutor_timeout',
            retryable: true,
          });
        }
        throw err;
      }
      let data: Partial<TutorStreamResult> & {
        answer?: string;
        error?: string;
        tutorQuota?: TutorQuotaInfo;
      } = {};
      try {
        data = rawText.trim() ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        throw new TutorClientError(
          'Received an incomplete response from AI Assistant. Please try again.',
          502,
          { errorCode: 'malformed_json', retryable: true }
        );
      }
      const replyText = data.reply || data.answer || data.text || '';
      if (!replyText) {
        throw new TutorClientError(
          data.error || 'AI Assistant returned an empty response. Please retry.',
          502,
          { retryable: true }
        );
      }
      const mode: TutorConversationMode = data.mode ?? payload.mode ?? 'active_learning';
      const quota = data.tutorQuota ?? data.quota;
      callbacks?.onMeta?.({
        mode,
        challengeTitle: data.challengeTitle,
        challengeType: data.challengeType,
        threadKey: data.threadKey,
        quota,
      });
      callbacks?.onDelta?.(replyText);
      return {
        reply: replyText,
        text: replyText,
        mode,
        challengeTitle: data.challengeTitle,
        challengeType: data.challengeType,
        threadKey: data.threadKey,
        quota,
        model: data.model,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    let finalResult: TutorStreamResult | null = null;
    let streamError: TutorClientError | null = null;
    let lastMeta: TutorStreamMeta | null = null;
    const getLastMeta = (): TutorStreamMeta | null => lastMeta;
    const getFinalResult = (): TutorStreamResult | null => finalResult;
    const getStreamError = (): TutorClientError | null => streamError;

    const processEventBlock = (rawBlock: string) => {
      const lines = rawBlock.split(/\r?\n/);
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const rawData = dataLines.join('\n');
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawData) as Record<string, unknown>;
      } catch {
        return;
      }

      if (eventName === 'meta') {
        const mode = (parsed.mode as TutorConversationMode) ?? payload.mode ?? 'active_learning';
        const quota = (parsed.tutorQuota ?? parsed.quota) as TutorQuotaInfo | undefined;
        lastMeta = {
          mode,
          challengeTitle:
            typeof parsed.challengeTitle === 'string' ? parsed.challengeTitle : undefined,
          challengeType: parsed.challengeType as TutorChallengeType | undefined,
          threadKey: typeof parsed.threadKey === 'string' ? parsed.threadKey : undefined,
          quota,
        };
        callbacks?.onMeta?.(lastMeta);
      } else if (eventName === 'delta') {
        const delta = typeof parsed.text === 'string' ? parsed.text : '';
        if (delta) {
          accumulated += delta;
          callbacks?.onDelta?.(delta);
        }
      } else if (eventName === 'done') {
        const metaSnapshot = getLastMeta();
        const candidateReply =
          (typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply : '') ||
          (typeof parsed.answer === 'string' && parsed.answer.trim() ? parsed.answer : '') ||
          (typeof parsed.text === 'string' && parsed.text.trim() ? parsed.text : '') ||
          accumulated;
        const mode: TutorConversationMode =
          (parsed.mode as TutorConversationMode) ??
          metaSnapshot?.mode ??
          payload.mode ??
          'active_learning';
        const quota =
          ((parsed.tutorQuota ?? parsed.quota) as TutorQuotaInfo | undefined) ??
          metaSnapshot?.quota;
        finalResult = {
          reply: candidateReply,
          text: candidateReply,
          mode,
          challengeTitle:
            (typeof parsed.challengeTitle === 'string' ? parsed.challengeTitle : undefined) ??
            metaSnapshot?.challengeTitle,
          challengeType:
            (parsed.challengeType as TutorChallengeType | undefined) ?? metaSnapshot?.challengeType,
          threadKey:
            (typeof parsed.threadKey === 'string' ? parsed.threadKey : undefined) ??
            metaSnapshot?.threadKey,
          quota,
          model: typeof parsed.model === 'string' ? parsed.model : undefined,
        };
      } else if (eventName === 'error') {
        streamError = new TutorClientError(
          typeof parsed.error === 'string'
            ? parsed.error
            : 'AI Assistant is temporarily unavailable. Please try again.',
          typeof parsed.status === 'number' ? parsed.status : 502,
          {
            errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : undefined,
            retryable: typeof parsed.retryable === 'boolean' ? parsed.retryable : true,
            retryAfterSeconds:
              typeof parsed.retryAfterSeconds === 'number'
                ? parsed.retryAfterSeconds
                : undefined,
            quota: (parsed.tutorQuota ?? parsed.quota) as TutorQuotaInfo | undefined,
          }
        );
      }
    };

    try {
      while (true) {
        const { done, value } = await readNext(reader);
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const block = buffer.slice(0, splitIdx).trim();
          buffer = buffer.slice(splitIdx + 2);
          if (block) processEventBlock(block);
          splitIdx = buffer.indexOf('\n\n');
        }
      }
      // Flush trailing decoder bytes and any partial SSE block without trailing blank line
      buffer += decoder.decode();
      if (buffer.trim()) {
        processEventBlock(buffer.trim());
      }
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new TutorClientError(err.message, 504, {
          errorCode: 'tutor_timeout',
          retryable: true,
        });
      }
      throw err;
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // Ignore
      }
    }

    const errSnapshot = getStreamError();
    if (errSnapshot) {
      throw errSnapshot;
    }

    const resultSnapshot = getFinalResult();
    if (resultSnapshot) {
      return resultSnapshot;
    }

    const metaSnapshot = getLastMeta();
    if (accumulated.trim()) {
      return {
        reply: accumulated,
        text: accumulated,
        mode: metaSnapshot?.mode ?? payload.mode ?? 'active_learning',
        challengeTitle: metaSnapshot?.challengeTitle,
        challengeType: metaSnapshot?.challengeType,
        threadKey: metaSnapshot?.threadKey,
        quota: metaSnapshot?.quota,
      };
    }

    throw new TutorClientError(
      'AI Assistant stream ended unexpectedly before returning an answer. Please retry.',
      502,
      { retryable: true }
    );
  } finally {
    cleanup();
  }
}
