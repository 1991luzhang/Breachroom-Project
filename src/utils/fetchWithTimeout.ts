import {
  clearGuestEligibilitySession,
  emitEligibilityRequired,
  inspectEligibilityRequiredResponse,
  isEligibilityRequiredPayload,
  withGuestEligibilityHeaders,
} from './eligibilityTransport';

export class TimeoutError extends Error {
  public readonly timeoutMs: number;
  public readonly phase: 'headers' | 'body' | 'stream_inactivity' | 'stream_total';

  constructor(
    message: string,
    timeoutMs: number,
    phase: 'headers' | 'body' | 'stream_inactivity' | 'stream_total' = 'headers'
  ) {
    super(message);
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
    this.phase = phase;
  }
}

export interface FetchWithTimeoutInit extends RequestInit {
  timeoutMs?: number;
  timeoutMessage?: string;
  skipGuestEligibilityHeader?: boolean;
}

function isApiRequestTarget(input: RequestInfo | URL): boolean {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.pathname
        : typeof Request !== 'undefined' && input instanceof Request
          ? input.url
          : '';
  return raw.startsWith('/api/') || raw.includes('/api/');
}

function prepareRequestHeaders(
  input: RequestInfo | URL,
  headers: HeadersInit | undefined,
  skipGuestEligibilityHeader?: boolean
): HeadersInit | undefined {
  if (skipGuestEligibilityHeader || !isApiRequestTarget(input)) {
    return headers;
  }
  const merged = withGuestEligibilityHeaders(headers);
  // Preserve plain object when no guest token was added to avoid disturbing existing unit test header assertions
  if (!merged.has('x-eligibility-token')) {
    return headers;
  }
  return merged;
}

export interface FetchJsonWithTimeoutResult<T> {
  response: Response;
  data: T | null;
  rawText: string;
  parseError: Error | null;
}

export function isTimeoutError(err: unknown): err is TimeoutError {
  return err instanceof TimeoutError || (err instanceof Error && err.name === 'TimeoutError');
}

export function isAbortError(err: unknown): boolean {
  if (isTimeoutError(err)) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

/**
 * Generates a collision-resistant client idempotency key safe for the
 * `X-Idempotency-Key` header (`^[a-zA-Z0-9_-]{8,128}$`).
 */
export function generateIdempotencyKey(prefix = 'op'): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'op';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  const rand = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `${safePrefix}_${Date.now().toString(36)}_${rand.slice(0, 18)}`;
}

interface ManagedTimeoutHandle {
  controller: AbortController;
  signal: AbortSignal;
  didTimeout: () => boolean;
  setPhase: (phase: TimeoutError['phase']) => void;
  getPhase: () => TimeoutError['phase'];
  clear: () => void;
}

function createManagedTimeoutController(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): ManagedTimeoutHandle {
  const controller = new AbortController();
  let timedOut = false;
  let phase: TimeoutError['phase'] = 'headers';

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Timed out after ${timeoutMs}ms (${phase})`));
  }, timeoutMs);

  return {
    controller,
    signal: controller.signal,
    didTimeout: () => timedOut,
    setPhase: (nextPhase) => {
      phase = nextPhase;
    },
    getPhase: () => phase,
    clear: () => {
      globalThis.clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Wraps `fetch()` with a bounded timeout on receiving response headers and
 * composes any caller-provided `AbortSignal`.
 *
 * NOTE: For JSON/text requests where the caller reads the full body, prefer
 * `fetchJsonWithTimeout` or `fetchTextWithTimeout` so the timeout remains armed
 * across BOTH headers AND body consumption (protecting against stalled bodies).
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: FetchWithTimeoutInit = {}
): Promise<Response> {
  const {
    timeoutMs = 20_000,
    timeoutMessage = 'The request timed out. Please try again.',
    signal: externalSignal,
    skipGuestEligibilityHeader,
    headers,
    ...rest
  } = init;

  const handle = createManagedTimeoutController(timeoutMs, externalSignal);

  try {
    const response = await fetch(input, {
      ...rest,
      headers: prepareRequestHeaders(input, headers, skipGuestEligibilityHeader),
      signal: handle.signal,
    });
    if (response.status === 403 && !skipGuestEligibilityHeader && isApiRequestTarget(input)) {
      await inspectEligibilityRequiredResponse(response);
    }
    return response;
  } catch (err) {
    if (handle.didTimeout()) {
      throw new TimeoutError(timeoutMessage, timeoutMs, 'headers');
    }
    throw err;
  } finally {
    handle.clear();
  }
}

/**
 * Executes `fetch()` AND reads the full response body as text under ONE
 * continuous bounded deadline. If headers arrive quickly but the response body
 * stalls or truncates forever, the request is aborted and throws `TimeoutError`
 * with `phase: 'body'`.
 */
export async function fetchTextWithTimeout(
  input: RequestInfo | URL,
  init: FetchWithTimeoutInit = {}
): Promise<{ response: Response; text: string }> {
  const {
    timeoutMs = 20_000,
    timeoutMessage = 'The request timed out while reading the server response. Please try again.',
    signal: externalSignal,
    skipGuestEligibilityHeader,
    headers,
    ...rest
  } = init;

  const handle = createManagedTimeoutController(timeoutMs, externalSignal);

  let response: Response | null = null;
  try {
    response = await fetch(input, {
      ...rest,
      headers: prepareRequestHeaders(input, headers, skipGuestEligibilityHeader),
      signal: handle.signal,
    });

    handle.setPhase('body');

    // Race body consumption against the abort signal so even in runtimes where
    // aborting fetch does not immediately reject res.text(), the promise settles
    // promptly and cancels the underlying stream reader.
    const text = await readResponseTextBound(response, handle.signal);
    if (response.status === 403 && !skipGuestEligibilityHeader && isApiRequestTarget(input)) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (isEligibilityRequiredPayload(parsed)) {
          if (parsed.scope === 'guest') clearGuestEligibilitySession();
          emitEligibilityRequired(parsed);
        }
      } catch {
        // Not JSON
      }
    }
    return { response, text };
  } catch (err) {
    if (response?.body && !response.bodyUsed && typeof response.body.cancel === 'function') {
      void response.body.cancel().catch(() => {});
    }
    if (handle.didTimeout()) {
      throw new TimeoutError(timeoutMessage, timeoutMs, handle.getPhase());
    }
    throw err;
  } finally {
    handle.clear();
  }
}

async function readResponseTextBound(response: Response, signal: AbortSignal): Promise<string> {
  if (signal.aborted) {
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  // If the runtime exposes a readable body stream, read via getReader() so we can
  // explicitly call reader.cancel() on abort/timeout and never leak a hanging socket.
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];

    const onAbort = () => {
      if (typeof reader.cancel === 'function') {
        void Promise.resolve(reader.cancel(signal.reason)).catch(() => {});
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      while (true) {
        if (signal.aborted) {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const readResult = await raceWithAbort(reader.read(), signal);
        if (readResult.done) break;
        if (readResult.value) {
          chunks.push(decoder.decode(readResult.value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      return chunks.join('');
    } finally {
      signal.removeEventListener('abort', onAbort);
      try {
        reader.releaseLock?.();
      } catch {
        // Ignore if stream already errored/cancelled
      }
    }
  }

  // Fallback for mocked Response objects without ReadableStream body (e.g. unit tests)
  if (typeof response.text === 'function') {
    return raceWithAbort(response.text(), signal);
  }
  if (typeof response.json === 'function') {
    const parsed = await raceWithAbort(response.json(), signal);
    return parsed === undefined ? '' : JSON.stringify(parsed);
  }
  return '';
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Executes `fetch()`, reads the entire response body under ONE continuous
 * bounded timeout, and parses JSON safely. Distinguishes timeouts (`TimeoutError`)
 * and cancellations (`AbortError`) from malformed/partial JSON (`parseError`).
 */
export async function fetchJsonWithTimeout<T = Record<string, unknown>>(
  input: RequestInfo | URL,
  init: FetchWithTimeoutInit = {}
): Promise<FetchJsonWithTimeoutResult<T>> {
  const {
    timeoutMs = 20_000,
    timeoutMessage = 'The request timed out while reading the server response. Please try again.',
    signal: externalSignal,
    skipGuestEligibilityHeader,
    headers,
    ...rest
  } = init;

  const handle = createManagedTimeoutController(timeoutMs, externalSignal);

  let response: Response | null = null;
  try {
    response = await fetch(input, {
      ...rest,
      headers: prepareRequestHeaders(input, headers, skipGuestEligibilityHeader),
      signal: handle.signal,
    });

    handle.setPhase('body');

    // Support lightweight test mocks that only implement `response.json()` without `.body` or `.text()`
    if (
      !response.body &&
      typeof response.text !== 'function' &&
      typeof response.json === 'function'
    ) {
      try {
        const parsed = (await raceWithAbort(response.json(), handle.signal)) as T;
        if (
          response.status === 403 &&
          !skipGuestEligibilityHeader &&
          isApiRequestTarget(input) &&
          isEligibilityRequiredPayload(parsed)
        ) {
          if (parsed.scope === 'guest') clearGuestEligibilitySession();
          emitEligibilityRequired(parsed);
        }
        return {
          response,
          data: parsed ?? null,
          rawText: parsed === undefined ? '' : JSON.stringify(parsed),
          parseError: null,
        };
      } catch (err) {
        if (handle.didTimeout()) {
          throw new TimeoutError(timeoutMessage, timeoutMs, handle.getPhase());
        }
        if (isAbortError(err)) {
          throw err;
        }
        return {
          response,
          data: null,
          rawText: '',
          parseError: err instanceof Error ? err : new Error('Invalid JSON response from server.'),
        };
      }
    }

    const text = await readResponseTextBound(response, handle.signal);
    if (!text.trim()) {
      return { response, data: null, rawText: text, parseError: null };
    }
    try {
      const parsed = JSON.parse(text) as T;
      if (
        response.status === 403 &&
        !skipGuestEligibilityHeader &&
        isApiRequestTarget(input) &&
        isEligibilityRequiredPayload(parsed)
      ) {
        if (parsed.scope === 'guest') clearGuestEligibilitySession();
        emitEligibilityRequired(parsed);
      }
      return { response, data: parsed, rawText: text, parseError: null };
    } catch (err) {
      return {
        response,
        data: null,
        rawText: text,
        parseError: err instanceof Error ? err : new Error('Invalid JSON response from server.'),
      };
    }
  } catch (err) {
    if (response?.body && !response.bodyUsed && typeof response.body.cancel === 'function') {
      void response.body.cancel().catch(() => {});
    }
    if (handle.didTimeout()) {
      throw new TimeoutError(timeoutMessage, timeoutMs, handle.getPhase());
    }
    throw err;
  } finally {
    handle.clear();
  }
}

export interface StreamDeadlineOptions {
  /** Maximum milliseconds to wait for response headers. */
  headerTimeoutMs?: number;
  /** Maximum milliseconds allowed between consecutive stream chunks (resets on every chunk). */
  inactivityTimeoutMs?: number;
  /** Hard end-to-end maximum duration for the entire streaming request. */
  overallTimeoutMs?: number;
  /** Caller-provided cancellation signal. */
  signal?: AbortSignal;
  /** Friendly message thrown on timeout. */
  timeoutMessage?: string;
}

export interface ManagedStreamSession {
  response: Response;
  /**
   * Read the next chunk from the stream reader, enforcing both inactivity and overall deadlines.
   * If `reader` is omitted, lazily acquires and manages a reader from `response.body`.
   */
  readNext: (
    reader?: ReadableStreamDefaultReader<Uint8Array>
  ) => Promise<ReadableStreamReadResult<Uint8Array>>;
  /** Read a non-streaming fallback response body under the remaining overall deadline. */
  readFallbackText: () => Promise<string>;
  /** Cleans up all timers, listeners, and any internally managed reader; MUST be called in `finally`. */
  cleanup: () => void;
  /** Signal that aborts on caller cancel OR any deadline expiry. */
  signal: AbortSignal;
}

/**
 * Opens a streaming HTTP request with complete bounded timeout coverage:
 * 1. `headerTimeoutMs` covers connection + response headers.
 * 2. `inactivityTimeoutMs` resets on every received chunk, aborting stalled streams.
 * 3. `overallTimeoutMs` enforces a hard upper bound on the full stream lifecycle.
 * 4. Composes caller `AbortSignal` cleanly so user cancellation always aborts immediately.
 */
export async function openManagedStream(
  input: RequestInfo | URL,
  init: Omit<RequestInit, 'signal'> = {},
  options: StreamDeadlineOptions = {}
): Promise<ManagedStreamSession> {
  const headerTimeoutMs = options.headerTimeoutMs ?? 20_000;
  const inactivityTimeoutMs = options.inactivityTimeoutMs ?? 30_000;
  const overallTimeoutMs = options.overallTimeoutMs ?? 75_000;
  const timeoutMessage =
    options.timeoutMessage ?? 'The live stream timed out before completing. Please try again.';

  const controller = new AbortController();
  const externalSignal = options.signal;

  let timeoutReason: { phase: TimeoutError['phase']; ms: number } | null = null;
  const getTimeoutReason = (): { phase: TimeoutError['phase']; ms: number } | null => timeoutReason;
  let cleanedUp = false;
  let ownedReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  const cancelReaderSafely = (
    reader: ReadableStreamDefaultReader<Uint8Array> | null | undefined,
    reason?: unknown
  ) => {
    if (reader && typeof reader.cancel === 'function') {
      void Promise.resolve(reader.cancel(reason)).catch(() => {});
    }
  };

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
    cancelReaderSafely(ownedReader, externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let headerTimer: ReturnType<typeof globalThis.setTimeout> | null = globalThis.setTimeout(() => {
    timeoutReason = { phase: 'headers', ms: headerTimeoutMs };
    controller.abort(new Error(`Header timeout after ${headerTimeoutMs}ms`));
  }, headerTimeoutMs);

  let overallTimer: ReturnType<typeof globalThis.setTimeout> | null = globalThis.setTimeout(() => {
    timeoutReason = { phase: 'stream_total', ms: overallTimeoutMs };
    controller.abort(new Error(`Stream overall timeout after ${overallTimeoutMs}ms`));
    cancelReaderSafely(ownedReader, 'overall_timeout');
  }, overallTimeoutMs);

  let inactivityTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  const clearInactivityTimer = () => {
    if (inactivityTimer !== null) {
      globalThis.clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (headerTimer !== null) {
      globalThis.clearTimeout(headerTimer);
      headerTimer = null;
    }
    if (overallTimer !== null) {
      globalThis.clearTimeout(overallTimer);
      overallTimer = null;
    }
    clearInactivityTimer();
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    if (ownedReader) {
      const r = ownedReader;
      ownedReader = null;
      cancelReaderSafely(r, 'cleanup');
      try {
        r.releaseLock?.();
      } catch {
        // Ignore if already released
      }
    }
  };

  let response: Response;
  let eligibilityNotified = false;
  try {
    response = await fetch(input, {
      ...init,
      headers: prepareRequestHeaders(input, init.headers, false),
      signal: controller.signal,
    });
    if (response.status === 403 && isApiRequestTarget(input)) {
      eligibilityNotified = Boolean(await inspectEligibilityRequiredResponse(response));
    }
  } catch (err) {
    cleanup();
    const tr = getTimeoutReason();
    if (tr) {
      throw new TimeoutError(timeoutMessage, tr.ms, tr.phase);
    }
    throw err;
  }

  // Headers received; clear header timer (overallTimer remains armed for the entire stream)
  if (headerTimer !== null) {
    globalThis.clearTimeout(headerTimer);
    headerTimer = null;
  }

  const readNext = async (
    providedReader?: ReadableStreamDefaultReader<Uint8Array>
  ): Promise<ReadableStreamReadResult<Uint8Array>> => {
    if (controller.signal.aborted) {
      const tr = getTimeoutReason();
      if (tr) {
        throw new TimeoutError(timeoutMessage, tr.ms, tr.phase);
      }
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    let reader = providedReader;
    if (!reader) {
      if (!ownedReader) {
        if (!response.body || typeof response.body.getReader !== 'function') {
          return { done: true, value: undefined };
        }
        ownedReader = response.body.getReader();
      }
      reader = ownedReader;
    }

    clearInactivityTimer();
    inactivityTimer = globalThis.setTimeout(() => {
      timeoutReason = { phase: 'stream_inactivity', ms: inactivityTimeoutMs };
      controller.abort(new Error(`Stream inactivity timeout after ${inactivityTimeoutMs}ms`));
      cancelReaderSafely(reader, 'inactivity_timeout');
    }, inactivityTimeoutMs);

    try {
      const result = await raceWithAbort(reader.read(), controller.signal);
      clearInactivityTimer();
      return result;
    } catch (err) {
      clearInactivityTimer();
      cancelReaderSafely(reader);
      const tr = getTimeoutReason();
      if (tr) {
        throw new TimeoutError(timeoutMessage, tr.ms, tr.phase);
      }
      throw err;
    }
  };

  const readFallbackText = async (): Promise<string> => {
    clearInactivityTimer();
    inactivityTimer = globalThis.setTimeout(() => {
      timeoutReason = { phase: 'body', ms: inactivityTimeoutMs };
      controller.abort(new Error(`Body read timeout after ${inactivityTimeoutMs}ms`));
    }, inactivityTimeoutMs);
    try {
      const text = await readResponseTextBound(response, controller.signal);
      clearInactivityTimer();
      if (!eligibilityNotified && response.status === 403 && isApiRequestTarget(input)) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (isEligibilityRequiredPayload(parsed)) {
            if (parsed.scope === 'guest') {
              clearGuestEligibilitySession();
            }
            eligibilityNotified = true;
            emitEligibilityRequired(parsed);
          }
        } catch {
          // Non-JSON error body
        }
      }
      return text;
    } catch (err) {
      clearInactivityTimer();
      const tr = getTimeoutReason();
      if (tr) {
        throw new TimeoutError(timeoutMessage, tr.ms, tr.phase);
      }
      throw err;
    }
  };

  return {
    response,
    readNext,
    readFallbackText,
    cleanup,
    signal: controller.signal,
  };
}
