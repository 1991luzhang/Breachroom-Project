import type {
  TutorChatStreamRequest,
  TutorConversationMode,
  TutorQuotaSummary,
} from '../types/game';

export class TutorClientError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly retryable?: boolean;

  constructor(
    message: string,
    status: number,
    options?: { errorCode?: string; retryable?: boolean }
  ) {
    super(message);
    this.name = 'TutorClientError';
    this.status = status;
    this.errorCode = options?.errorCode;
    this.retryable = options?.retryable;
  }
}

export interface TutorStreamDonePayload {
  mode: TutorConversationMode;
  challengeTitle: string;
  challengeType: 'dynamic' | 'campaign' | 'academy';
  threadKey: string;
  reply: string;
  model?: string;
  tokensUsed?: number;
  quota?: TutorQuotaSummary;
}

export interface StreamTutorCallbacks {
  onMeta?: (meta: {
    mode: TutorConversationMode;
    challengeTitle: string;
    challengeType: 'dynamic' | 'campaign' | 'academy';
    quota?: TutorQuotaSummary;
  }) => void;
  onDelta?: (delta: string) => void;
}

export async function streamTutorQuestion(
  request: TutorChatStreamRequest,
  options?: {
    idToken?: string | null;
    signal?: AbortSignal;
    callbacks?: StreamTutorCallbacks;
  }
): Promise<TutorStreamDonePayload> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options?.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const res = await fetch('/api/tutor/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...request, stream: request.stream !== false }),
    signal: options?.signal,
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (!res.ok) {
    let payload: { error?: string; errorCode?: string; retryable?: boolean } = {};
    try {
      payload = (await res.json()) as {
        error?: string;
        errorCode?: string;
        retryable?: boolean;
      };
    } catch {
      // Non-JSON error body
    }
    throw new TutorClientError(
      payload.error || 'Ask Gemini is temporarily unavailable. Please try again.',
      res.status,
      { errorCode: payload.errorCode, retryable: payload.retryable }
    );
  }

  // Non-streaming JSON response fallback
  if (!contentType.includes('text/event-stream') || !res.body) {
    const json = (await res.json()) as {
      mode: TutorConversationMode;
      challengeTitle: string;
      challengeType: 'dynamic' | 'campaign' | 'academy';
      threadKey: string;
      reply?: string;
      answer?: string;
      model?: string;
      tokensUsed?: number;
      quota?: TutorQuotaSummary;
      tutorQuota?: TutorQuotaSummary;
    };
    const finalReply = json.reply ?? json.answer ?? '';
    if (finalReply && options?.callbacks?.onDelta) {
      options.callbacks.onDelta(finalReply);
    }
    return {
      mode: json.mode,
      challengeTitle: json.challengeTitle,
      challengeType: json.challengeType,
      threadKey: json.threadKey,
      reply: finalReply,
      model: json.model,
      tokensUsed: json.tokensUsed,
      quota: json.quota ?? json.tutorQuota,
    };
  }

  // SSE stream reader
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';
  let currentDataLines: string[] = [];
  let accumulatedReply = '';
  let donePayload: TutorStreamDonePayload | null = null;
  type MetaSnapshot = {
    mode: TutorConversationMode;
    challengeTitle: string;
    challengeType: 'dynamic' | 'campaign' | 'academy';
    threadKey?: string;
    quota?: TutorQuotaSummary;
  };
  let lastMeta: MetaSnapshot | null = null;
  const getLastMeta = (): MetaSnapshot | null => lastMeta;

  const normalizeChallengeType = (
    raw: unknown,
    fallback: 'dynamic' | 'campaign' | 'academy' = 'dynamic'
  ): 'dynamic' | 'campaign' | 'academy' => {
    if (raw === 'campaign' || raw === 'academy' || raw === 'dynamic') return raw;
    return fallback;
  };

  const processEvent = (eventName: string, rawData: string) => {
    if (!rawData) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'meta') {
      const meta: MetaSnapshot = {
        mode: (parsed.mode === 'post_completion'
          ? 'post_completion'
          : 'active_learning') as TutorConversationMode,
        challengeTitle: typeof parsed.challengeTitle === 'string' ? parsed.challengeTitle : '',
        challengeType: normalizeChallengeType(parsed.challengeType, request.challengeType),
        threadKey: typeof parsed.threadKey === 'string' ? parsed.threadKey : '',
        quota: parsed.quota as TutorQuotaSummary | undefined,
      };
      lastMeta = meta;
      options?.callbacks?.onMeta?.(meta);
    } else if (eventName === 'delta') {
      const delta = typeof parsed.text === 'string' ? parsed.text : '';
      if (delta) {
        accumulatedReply += delta;
        options?.callbacks?.onDelta?.(delta);
      }
    } else if (eventName === 'done') {
      const reply =
        typeof parsed.reply === 'string'
          ? parsed.reply
          : typeof parsed.answer === 'string'
            ? parsed.answer
            : accumulatedReply;
      const metaSnap = getLastMeta();
      donePayload = {
        mode: (parsed.mode === 'post_completion'
          ? 'post_completion'
          : metaSnap?.mode ?? 'active_learning') as TutorConversationMode,
        challengeTitle:
          typeof parsed.challengeTitle === 'string'
            ? parsed.challengeTitle
            : metaSnap?.challengeTitle ?? '',
        challengeType: normalizeChallengeType(
          parsed.challengeType,
          metaSnap?.challengeType ?? request.challengeType
        ),
        threadKey:
          typeof parsed.threadKey === 'string'
            ? parsed.threadKey
            : metaSnap?.threadKey ?? '',
        reply,
        model: typeof parsed.model === 'string' ? parsed.model : undefined,
        tokensUsed: typeof parsed.tokensUsed === 'number' ? parsed.tokensUsed : undefined,
        quota: (parsed.quota ?? parsed.tutorQuota ?? metaSnap?.quota) as
          | TutorQuotaSummary
          | undefined,
      };
    } else if (eventName === 'error') {
      throw new TutorClientError(
        typeof parsed.error === 'string'
          ? parsed.error
          : 'Ask Gemini response was interrupted.',
        502,
        {
          errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : undefined,
          retryable: typeof parsed.retryable === 'boolean' ? parsed.retryable : true,
        }
      );
    }
  };

  const processRawLine = (rawLine: string) => {
    if (rawLine === '') {
      if (currentDataLines.length > 0) {
        processEvent(currentEvent, currentDataLines.join('\n'));
      }
      currentEvent = 'message';
      currentDataLines = [];
    } else if (rawLine.startsWith('event:')) {
      currentEvent = rawLine.slice(6).trim() || 'message';
    } else if (rawLine.startsWith('data:')) {
      currentDataLines.push(rawLine.slice(5).trimStart());
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const rawLine = buffer.slice(0, newlineIndex).replace(/\r$/, '');
        buffer = buffer.slice(newlineIndex + 1);
        processRawLine(rawLine);
      }
    }

    const tail = (buffer + decoder.decode()).replace(/\r$/, '');
    if (tail.length > 0) {
      processRawLine(tail);
    }

    if (currentDataLines.length > 0) {
      processEvent(currentEvent, currentDataLines.join('\n'));
    }
  } finally {
    reader.releaseLock?.();
  }

  if (donePayload) {
    return donePayload;
  }
  const finalMeta = getLastMeta();
  if (accumulatedReply) {
    return {
      mode: finalMeta?.mode ?? 'active_learning',
      challengeTitle: finalMeta?.challengeTitle ?? '',
      challengeType: finalMeta?.challengeType ?? request.challengeType,
      threadKey: finalMeta?.threadKey ?? '',
      reply: accumulatedReply,
      quota: finalMeta?.quota,
    };
  }
  throw new TutorClientError('Empty response from Ask Gemini.', 502, { retryable: true });
}
