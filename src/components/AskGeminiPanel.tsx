import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Cloud,
  CloudOff,
  Copy,
  FileSearch,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type {
  ClientRehydrationSnapshot,
  CloudSyncStatus,
  TutorChallengeType,
  TutorCitationTarget,
  TutorConversationMode,
  TutorMessageRecord,
  TutorQuotaSummary,
  TutorSelectedEvidence,
} from '../types/game';
import {
  clearTutorThreadInFirestore,
  loadTutorThreadFromFirestore,
  saveTutorTurnToFirestore,
} from '../utils/firestoreSync';
import { generateIdempotencyKey } from '../utils/fetchWithTimeout';
import { soundFX } from '../utils/sound';
import { streamTutorQuestion, TutorClientError } from '../utils/tutorClient';
import { loadLocalTutorThread, saveLocalTutorThread } from '../utils/tutorStorage';
import { TutorMarkdown } from './TutorMarkdown';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatTutorResetTime(iso?: string, mode: 'daily' | 'monthly' = 'daily'): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    if (mode === 'monthly') {
      return (
        dt.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        }) + ' at 00:00 UTC'
      );
    }
    return dt.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  } catch {
    return iso;
  }
}

export interface AskGeminiPanelProps {
  challengeType: TutorChallengeType;
  threadKey: string;
  challengeTitle: string;
  domain: string;
  difficulty: string;
  sessionId?: string;
  challengeId?: string;
  roomId?: number;
  isCompleted: boolean;
  solvedProof?: Record<string, unknown>;
  sealedScenario?: string | null;
  completionProof?: string | null;
  clientSnapshot?: ClientRehydrationSnapshot;
  revealedHintsCount?: number;
  attemptsUsed?: number;
  notes?: string;
  answerDraft?: string;
  knownArtifactIds?: string[];
  selectedEvidence?: TutorSelectedEvidence | null;
  onClearSelectedEvidence?: () => void;
  onCiteEvidence?: (target: TutorCitationTarget) => void;
  quota?: TutorQuotaSummary | null;
  onQuotaUpdate?: (quota: TutorQuotaSummary) => void;
  onRequestSignIn?: () => void;
  onClose?: () => void;
  open?: boolean;
  presentation?: 'inline' | 'drawer';
  className?: string;
}

export function AskGeminiPanel({
  challengeType,
  threadKey,
  challengeTitle,
  domain,
  difficulty,
  sessionId,
  challengeId,
  roomId,
  isCompleted,
  solvedProof,
  sealedScenario,
  completionProof,
  clientSnapshot,
  revealedHintsCount,
  attemptsUsed,
  notes,
  answerDraft,
  knownArtifactIds,
  selectedEvidence,
  onClearSelectedEvidence,
  onCiteEvidence,
  quota,
  onQuotaUpdate,
  onRequestSignIn,
  onClose,
  open = true,
  presentation = 'inline',
  className = '',
}: AskGeminiPanelProps) {
  const { authReady = true, user, getFreshToken } = useAuth();
  const scopeUid = user?.uid ?? null;
  const isVerifiedAccount = Boolean(user && user.emailVerified);
  const isDrawer = presentation === 'drawer';

  const [shouldRender, setShouldRender] = useState<boolean>(() => (isDrawer ? open : true));
  const [isEntered, setIsEntered] = useState<boolean>(() => (isDrawer ? false : true));

  const [messages, setMessages] = useState<TutorMessageRecord[]>(() =>
    loadLocalTutorThread(threadKey, scopeUid)
  );
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [lastSubmittedQuestion, setLastSubmittedQuestion] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [localQuota, setLocalQuota] = useState<TutorQuotaSummary | null>(quota ?? null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  const activeAbortRef = useRef<AbortController | null>(null);
  const tutorOpIdRef = useRef(0);
  const cloudLoadOpIdRef = useRef(0);
  const streamingRef = useRef(false);
  const isMountedRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;
  const activeScopeKey = `${scopeUid ?? 'guest'}::${threadKey}`;
  const activeScopeKeyRef = useRef(activeScopeKey);
  activeScopeKeyRef.current = activeScopeKey;
  const pendingCloudRetryRef = useRef<Array<() => Promise<void>>>([]);

  // Manage smooth enter/exit transitions for drawer presentation
  useEffect(() => {
    if (!isDrawer) {
      setShouldRender(true);
      setIsEntered(true);
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (open) {
      setShouldRender(true);
      if (prefersReducedMotion || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        setIsEntered(true);
        return;
      }
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIsEntered(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }

    setIsEntered(false);
    if (prefersReducedMotion || typeof window === 'undefined') {
      setShouldRender(false);
      setIsFullscreen(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShouldRender(false);
      setIsFullscreen(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [isDrawer, open]);

  useEffect(() => {
    if (quota !== undefined) {
      setLocalQuota(quota);
    }
  }, [quota]);

  const loadCloudThread = useCallback(
    async (opUser: NonNullable<typeof user>, opThreadKey: string, opScopeUid: string | null, expectedScopeKey: string) => {
      const loadOpId = ++cloudLoadOpIdRef.current;
      const isCurrentLoad = () =>
        isMountedRef.current &&
        cloudLoadOpIdRef.current === loadOpId &&
        activeScopeKeyRef.current === expectedScopeKey;
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        const res = await loadTutorThreadFromFirestore(opUser, opThreadKey);
        if (!isCurrentLoad()) return;
        if (res.messages.length > 0) {
          setMessages(res.messages);
          saveLocalTutorThread(opThreadKey, res.messages, opScopeUid);
        }
        setCloudSyncStatus('synced');
      } catch (err) {
        if (!isCurrentLoad()) return;
        setCloudSyncStatus('error');
        setCloudSyncError(
          err instanceof Error
            ? err.message
            : 'Unable to sync Ask Gemini conversation with Cloud Firestore.'
        );
        pendingCloudRetryRef.current.push(async () => {
          await loadCloudThread(opUser, opThreadKey, opScopeUid, expectedScopeKey);
        });
      }
    },
    []
  );

  // Load persisted thread when challenge, user, or open state changes
  useEffect(() => {
    if (isDrawer && !open) return;

    tutorOpIdRef.current += 1;
    cloudLoadOpIdRef.current += 1;
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    streamingRef.current = false;
    pendingCloudRetryRef.current = [];
    setStreaming(false);
    setStreamingText('');
    setError(null);
    setErrorCode(null);
    setRetryable(false);
    setErrorStatus(null);
    setConfirmClear(false);
    setLastSubmittedQuestion(null);
    setCloudSyncStatus('idle');
    setCloudSyncError(null);

    const localInitial = loadLocalTutorThread(threadKey, scopeUid);
    setMessages(localInitial);

    if (!authReady || !user || !user.emailVerified) return;

    const expectedScopeKey = `${user.uid}::${threadKey}`;
    void loadCloudThread(user, threadKey, scopeUid, expectedScopeKey);

    return () => {
      pendingCloudRetryRef.current = [];
    };
  }, [authReady, isDrawer, open, threadKey, scopeUid, isVerifiedAccount, user, loadCloudThread]);

  const handleRetryCloudSync = async () => {
    if (!user || !user.emailVerified) return;
    const scopeAtStart = activeScopeKeyRef.current;
    const queued = pendingCloudRetryRef.current.splice(0, pendingCloudRetryRef.current.length);
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    await getFreshTokenRef.current?.(true).catch(() => null);
    if (activeScopeKeyRef.current !== scopeAtStart) return;

    if (queued.length === 0) {
      await loadCloudThread(user, threadKey, scopeUid, scopeAtStart);
      return;
    }

    for (let i = 0; i < queued.length; i += 1) {
      const op = queued[i];
      try {
        await op();
      } catch (err) {
        for (let j = i; j < queued.length; j += 1) {
          if (pendingCloudRetryRef.current.length < 20) {
            pendingCloudRetryRef.current.push(queued[j]);
          }
        }
        if (activeScopeKeyRef.current === scopeAtStart) {
          setCloudSyncStatus('error');
          setCloudSyncError(
            err instanceof Error ? err.message : 'Unable to sync Ask Gemini conversation.'
          );
        }
        return;
      }
    }

    if (activeScopeKeyRef.current === scopeAtStart) {
      setCloudSyncStatus('synced');
    }
  };

  // Clean up any in-flight stream on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      tutorOpIdRef.current += 1;
      cloudLoadOpIdRef.current += 1;
      streamingRef.current = false;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  // Escape key exits fullscreen modal or closes drawer
  useEffect(() => {
    if (isDrawer && !open) return;
    if (!isFullscreen && !isDrawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFullscreen) {
          setIsFullscreen(false);
        } else if (isDrawer && onClose) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, isDrawer, open, onClose]);

  // Focus composer when user attaches a new evidence artifact/line
  const selectedEvidenceKey = selectedEvidence
    ? `${selectedEvidence.artifactId}:${selectedEvidence.lineNumber ?? ''}`
    : '';
  useEffect(() => {
    if (selectedEvidenceKey) {
      inputRef.current?.focus();
    }
  }, [selectedEvidenceKey]);

  // Auto-scroll thread bottom on new messages/streaming tokens
  useEffect(() => {
    const el = messagesScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, streamingText]);

  const activeMode: TutorConversationMode = isCompleted ? 'post_completion' : 'active_learning';

  const isCompetitiveActiveCampaign = challengeType === 'campaign' && !isCompleted;

  const starterPrompts = useMemo(() => {
    if (isCompleted) {
      return [
        `Walk me through the root cause in ${challengeTitle || 'this incident'}.`,
        `Which evidence artifacts confirmed the root cause?`,
        `What hardening controls prevent this issue in production?`,
        `What SIEM or syslog alerts detect this pattern earlier?`,
      ];
    }
    if (isCompetitiveActiveCampaign) {
      return [
        `Explain the core security concepts behind ${domain || 'this domain'}.`,
        `How do defenders evaluate trade-offs in ${domain || 'this security domain'}?`,
        `What industry standards or protocols govern ${domain || 'this control area'}?`,
        `Explain common architectural pitfalls in ${domain || 'this domain'} conceptually.`,
      ];
    }
    return [
      `Explain the core security concepts in ${domain || 'this scenario'}.`,
      `What should I examine first in the evidence?`,
      `How do I interpret the log or config syntax shown here?`,
      `Check my current investigation approach without spoiling the answer.`,
    ];
  }, [isCompleted, isCompetitiveActiveCampaign, domain, challengeTitle]);

  const tutorDailyRemaining =
    localQuota && !localQuota.unlimited && localQuota.dailyLimit !== null
      ? Math.max(0, localQuota.dailyLimit - localQuota.dailyUsed)
      : null;
  const tutorMonthlyRemaining =
    localQuota && !localQuota.unlimited && localQuota.monthlyLimit !== null
      ? Math.max(0, localQuota.monthlyLimit - localQuota.monthlyUsed)
      : null;
  const tutorDailyDepleted = tutorDailyRemaining !== null && tutorDailyRemaining <= 0;
  const tutorMonthlyDepleted = tutorMonthlyRemaining !== null && tutorMonthlyRemaining <= 0;
  const tutorQuotaExhausted = Boolean(
    localQuota && !localQuota.unlimited && (tutorDailyDepleted || tutorMonthlyDepleted)
  );

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || streamingRef.current || streaming || tutorQuotaExhausted) return;

    const opId = ++tutorOpIdRef.current;
    streamingRef.current = true;
    soundFX.click();
    setError(null);
    setErrorCode(null);
    setRetryable(false);
    setErrorStatus(null);
    setConfirmClear(false);
    setLastSubmittedQuestion(trimmed);
    setInput('');
    setStreaming(true);
    setStreamingText('');

    const scopeAtStart = activeScopeKey;
    const opScopeUid = scopeUid;
    const opThreadKey = threadKey;
    const opUser = user;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    const isCurrentTutorOp = () =>
      isMountedRef.current &&
      tutorOpIdRef.current === opId &&
      activeScopeKeyRef.current === scopeAtStart;

    const evidenceSnapshot = selectedEvidence ? { ...selectedEvidence } : null;
    const historySnapshot = messages.slice(-12).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    let accumulated = '';
    let receivedAnyDelta = false;

    try {
      const token = await getFreshTokenRef.current();
      if (controller.signal.aborted || !isCurrentTutorOp()) return;
      const validSessionId =
        sessionId && UUID_REGEX.test(sessionId.trim()) ? sessionId.trim() : undefined;
      const result = await streamTutorQuestion(
        {
          challengeType,
          ...(challengeType === 'dynamic'
            ? {
                ...(validSessionId ? { sessionId: validSessionId } : {}),
                ...(challengeId ? { challengeId } : {}),
                ...(sealedScenario ? { sealedScenario } : {}),
                ...(completionProof ? { completionProof } : {}),
                ...(clientSnapshot ? { clientSnapshot } : {}),
              }
            : challengeType === 'academy'
              ? {
                  ...(challengeId ? { challengeId } : {}),
                }
              : { roomId }),
          question: trimmed,
          history: historySnapshot,
          ...(evidenceSnapshot ? { selectedEvidence: evidenceSnapshot } : {}),
          clientProgress: {
            ...(notes?.trim() ? { notes: notes.slice(0, 2000) } : {}),
            ...(answerDraft?.trim() ? { answerDraft: answerDraft.slice(0, 2000) } : {}),
            ...(typeof revealedHintsCount === 'number' ? { revealedHintsCount } : {}),
            ...(typeof attemptsUsed === 'number' ? { attemptsUsed } : {}),
            ...(isCompleted && solvedProof ? { solvedProof } : {}),
          },
          stream: true,
        },
        {
          idToken: token,
          idempotencyKey: generateIdempotencyKey('tutor'),
          signal: controller.signal,
          callbacks: {
            onMeta: (meta) => {
              if (!isCurrentTutorOp()) return;
              if (meta.quota) {
                setLocalQuota(meta.quota);
                onQuotaUpdate?.(meta.quota);
              }
            },
            onDelta: (delta) => {
              if (!isCurrentTutorOp()) return;
              receivedAnyDelta = true;
              accumulated += delta;
              setStreamingText(accumulated);
            },
          },
        }
      );

      if (!isCurrentTutorOp()) return;

      if (result.quota) {
        setLocalQuota(result.quota);
        onQuotaUpdate?.(result.quota);
      }

      const nowIso = new Date().toISOString();
      const uidSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const userMsg: TutorMessageRecord = {
        id: `u_${uidSuffix}`,
        role: 'user',
        text: trimmed,
        createdAt: nowIso,
        mode: result.mode,
        ...(evidenceSnapshot ? { selectedEvidence: evidenceSnapshot } : {}),
      };
      const assistantMsg: TutorMessageRecord = {
        id: `a_${uidSuffix}`,
        role: 'assistant',
        text: result.reply || accumulated,
        createdAt: new Date().toISOString(),
        mode: result.mode,
        ...(result.model ? { model: result.model } : {}),
      };

      const nextMessages = [...messages, userMsg, assistantMsg];
      setMessages(nextMessages);
      saveLocalTutorThread(opThreadKey, nextMessages, opScopeUid);

      if (evidenceSnapshot) {
        onClearSelectedEvidence?.();
      }

      if (opUser && opUser.emailVerified) {
        const turnPayload = {
          threadKey: opThreadKey,
          challengeType,
          challengeTitle,
          domain,
          mode: result.mode,
          userMessage: userMsg,
          assistantMessage: assistantMsg,
        };
        setCloudSyncStatus('syncing');
        setCloudSyncError(null);
        void saveTutorTurnToFirestore(opUser, turnPayload)
          .then(() => {
            if (activeScopeKeyRef.current === scopeAtStart) {
              setCloudSyncStatus('synced');
              setCloudSyncError(null);
            }
          })
          .catch((syncErr) => {
            if (activeScopeKeyRef.current !== scopeAtStart) return;
            setCloudSyncStatus('error');
            setCloudSyncError(
              syncErr instanceof Error
                ? syncErr.message
                : 'Unable to save Gemini Tutor turn to Cloud Firestore.'
            );
            pendingCloudRetryRef.current.push(async () => {
              await saveTutorTurnToFirestore(opUser, turnPayload);
            });
          });
      }
    } catch (err) {
      if (!isCurrentTutorOp()) return;
      const isAbort =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');

      if (isAbort) {
        if (receivedAnyDelta && accumulated.trim()) {
          const nowIso = new Date().toISOString();
          const uidSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const userMsg: TutorMessageRecord = {
            id: `u_${uidSuffix}`,
            role: 'user',
            text: trimmed,
            createdAt: nowIso,
            mode: activeMode,
            ...(evidenceSnapshot ? { selectedEvidence: evidenceSnapshot } : {}),
          };
          const partialAssistant: TutorMessageRecord = {
            id: `a_${uidSuffix}`,
            role: 'assistant',
            text: accumulated,
            createdAt: new Date().toISOString(),
            mode: activeMode,
          };
          const nextMessages = [...messages, userMsg, partialAssistant];
          setMessages(nextMessages);
          saveLocalTutorThread(opThreadKey, nextMessages, opScopeUid);
        } else {
          // Stopped before any token arrived: restore question draft cleanly
          setInput(trimmed);
        }
      } else {
        soundFX.error();
        if (receivedAnyDelta && accumulated.trim()) {
          const nowIso = new Date().toISOString();
          const uidSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const userMsg: TutorMessageRecord = {
            id: `u_${uidSuffix}`,
            role: 'user',
            text: trimmed,
            createdAt: nowIso,
            mode: activeMode,
            ...(evidenceSnapshot ? { selectedEvidence: evidenceSnapshot } : {}),
          };
          const partialAssistant: TutorMessageRecord = {
            id: `a_${uidSuffix}`,
            role: 'assistant',
            text: accumulated,
            createdAt: new Date().toISOString(),
            mode: activeMode,
          };
          const nextMessages = [...messages, userMsg, partialAssistant];
          setMessages(nextMessages);
          saveLocalTutorThread(opThreadKey, nextMessages, opScopeUid);
        } else {
          // Pre-stream failure: restore draft input so the user never loses their prompt
          setInput(trimmed);
        }

        if (err instanceof TutorClientError) {
          setError(err.message);
          setErrorCode(err.errorCode ?? null);
          setRetryable(Boolean(err.retryable ?? err.status >= 500));
          setErrorStatus(err.status);
          if (err.quota) {
            setLocalQuota(err.quota);
            onQuotaUpdate?.(err.quota);
          }
        } else {
          setError(
            err instanceof Error
              ? err.message
              : 'Ask Gemini is temporarily unavailable. Please try again.'
          );
          setErrorCode(null);
          setRetryable(true);
        }
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      // CRITICAL: Only the active tutor operation may clear streaming state
      if (isCurrentTutorOp()) {
        streamingRef.current = false;
        setStreaming(false);
        setStreamingText('');
      }
    }
  };

  const handleStopStream = () => {
    soundFX.click();
    tutorOpIdRef.current += 1;
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    streamingRef.current = false;
    setStreaming(false);
    setStreamingText('');
  };

  const handleConfirmClear = async () => {
    if (streamingRef.current || streaming || clearing) return;
    tutorOpIdRef.current += 1;
    cloudLoadOpIdRef.current += 1;
    const scopeAtStart = activeScopeKey;
    const opScopeUid = scopeUid;
    const opThreadKey = threadKey;
    const opUser = user;
    soundFX.click();
    setClearing(true);
    setConfirmClear(false);
    setMessages([]);
    setError(null);
    setLastSubmittedQuestion(null);
    saveLocalTutorThread(opThreadKey, [], opScopeUid);

    if (opUser && opUser.emailVerified) {
      try {
        setCloudSyncStatus('syncing');
        setCloudSyncError(null);
        await clearTutorThreadInFirestore(opUser, opThreadKey);
        if (activeScopeKeyRef.current === scopeAtStart) {
          setCloudSyncStatus('synced');
        }
      } catch (clearErr) {
        if (activeScopeKeyRef.current === scopeAtStart) {
          setCloudSyncStatus('error');
          setCloudSyncError(
            clearErr instanceof Error
              ? clearErr.message
              : 'Unable to clear cloud Ask Gemini history.'
          );
          pendingCloudRetryRef.current.push(async () => {
            await clearTutorThreadInFirestore(opUser, opThreadKey);
          });
        }
      }
    }
    if (activeScopeKeyRef.current === scopeAtStart) {
      setClearing(false);
    }
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    soundFX.click();
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const quotaRemainingText = (() => {
    if (!localQuota) return null;
    if (localQuota.unlimited) return 'Unlimited tutor';
    const parts: string[] = [];
    if (localQuota.dailyLimit !== null) {
      const remaining = Math.max(0, localQuota.dailyLimit - localQuota.dailyUsed);
      parts.push(`${remaining}/${localQuota.dailyLimit} left today`);
    }
    if (localQuota.monthlyLimit !== null) {
      const remaining = Math.max(0, localQuota.monthlyLimit - localQuota.monthlyUsed);
      parts.push(`${remaining}/${localQuota.monthlyLimit} this month`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  })();

  const tutorResetNotice = (() => {
    if (!tutorQuotaExhausted || !localQuota) return null;
    if (tutorMonthlyDepleted) {
      const label = formatTutorResetTime(localQuota.monthlyResetAt, 'monthly');
      return `Monthly Ask Gemini limit reached (${localQuota.monthlyUsed}/${localQuota.monthlyLimit ?? 0} used). Resets ${label ?? '1st of next month (00:00 UTC)'}. Your conversation history remains readable and gameplay continues normally.`;
    }
    const label = formatTutorResetTime(localQuota.dailyResetAt, 'daily');
    return `Daily Ask Gemini limit reached (${localQuota.dailyUsed}/${localQuota.dailyLimit ?? 0} used today). Resets ${label ?? '00:00 UTC'}. Your conversation history remains readable and gameplay continues normally.`;
  })();

  if (isDrawer && !shouldRender) {
    return null;
  }

  const drawerMotionClass = isEntered
    ? 'translate-y-0 lg:translate-x-0 opacity-100'
    : 'translate-y-4 lg:translate-y-0 lg:translate-x-full opacity-0 pointer-events-none';

  const shellClass = isFullscreen
    ? `fixed inset-0 z-50 bg-white dark:bg-slate-950 flex flex-col overflow-hidden p-4 sm:p-6 transition-opacity duration-200 ease-out ${
        isEntered ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`
    : isDrawer
      ? `fixed inset-0 lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[440px] xl:w-[480px] z-50 bg-white dark:bg-slate-950 lg:border-l lg:border-slate-200 dark:lg:border-slate-800 shadow-2xl flex flex-col overflow-hidden transition-[transform,opacity] duration-200 ease-out will-change-transform ${drawerMotionClass} ${className}`
      : `bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden shadow-xs dark:shadow-none ${className}`;

  const bodyHeightClass =
    isFullscreen || isDrawer ? 'flex-1 min-h-0' : 'h-[420px] sm:h-[460px]';

  const panelContent = (
    <section
      aria-label="Ask Gemini Cybersecurity Tutor"
      role={isFullscreen || isDrawer ? 'dialog' : 'region'}
      aria-modal={isFullscreen || isDrawer ? true : undefined}
      data-drawer-state={isDrawer ? (open && isEntered ? 'open' : open ? 'opening' : 'closing') : 'inline'}
      className={shellClass}
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/95 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Ask Gemini
            </h2>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
            <span
              className={
                isCompleted
                  ? 'text-emerald-700 dark:text-emerald-300 font-medium'
                  : 'text-sky-700 dark:text-sky-300 font-medium'
              }
            >
              {isCompleted
                ? 'Post-Completion Debrief'
                : isCompetitiveActiveCampaign
                ? 'Conceptual Guidance Only (Competitive Room)'
                : 'Guided Tutor (No Spoilers)'}
            </span>
            {quotaRemainingText && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  data-testid="tutor-quota-indicator"
                  className={`font-mono tabular-nums ${
                    tutorQuotaExhausted
                      ? 'text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {quotaRemainingText}
                </span>
              </>
            )}
            {isVerifiedAccount && cloudSyncStatus !== 'idle' && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`inline-flex items-center gap-1 ${
                    cloudSyncStatus === 'error'
                      ? 'text-rose-700 dark:text-rose-300'
                      : cloudSyncStatus === 'syncing'
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-emerald-700 dark:text-emerald-300/90'
                  }`}
                >
                  {cloudSyncStatus === 'error' ? (
                    <CloudOff className="w-3 h-3" />
                  ) : (
                    <Cloud className="w-3 h-3" />
                  )}
                  {cloudSyncStatus === 'error'
                    ? 'Sync issue'
                    : cloudSyncStatus === 'syncing'
                      ? 'Syncing...'
                      : 'Cloud synced'}
                </span>
              </>
            )}
          </p>
          {localQuota && !localQuota.unlimited && (
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              Shared Ask Gemini allowance across Academy &amp; Dynamic Mode
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {messages.length > 0 && !streaming && !confirmClear && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setConfirmClear(true);
              }}
              aria-label="Clear Ask Gemini conversation"
              title="Clear conversation"
              className="p-2 min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setIsFullscreen((v) => !v);
            }}
            aria-label={isFullscreen ? 'Exit Ask Gemini fullscreen' : 'Open Ask Gemini fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className={`${isDrawer ? 'hidden lg:flex' : 'flex'} p-2 min-h-[36px] min-w-[36px] items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors`}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          {onClose && !isFullscreen && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onClose();
              }}
              aria-label="Close Ask Gemini"
              title="Close (Esc)"
              className="p-2 min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Clear Confirmation (no window.confirm) */}
      {confirmClear && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/35 border-b border-rose-200 dark:border-rose-800/60 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900 dark:text-rose-100 shrink-0"
        >
          <span>Clear all Ask Gemini messages for this challenge?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="px-2.5 py-1 min-h-[32px] rounded-md bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmClear()}
              disabled={clearing}
              className="px-2.5 py-1 min-h-[32px] rounded-md bg-rose-500 hover:bg-rose-400 text-slate-950 font-semibold"
            >
              Confirm Clear
            </button>
          </div>
        </div>
      )}

      {/* Cloud Sync Failure Notice with Retry */}
      {isVerifiedAccount && cloudSyncStatus === 'error' && cloudSyncError && (
        <div
          role="alert"
          className="px-4 py-2 bg-amber-50 dark:bg-amber-950/35 border-b border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100 shrink-0"
        >
          <span className="truncate flex-1 min-w-[180px]">{cloudSyncError}</span>
          <button
            type="button"
            onClick={() => void handleRetryCloudSync()}
            className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md bg-amber-100 dark:bg-amber-500/20 hover:bg-amber-200 dark:hover:bg-amber-500/30 border border-amber-300 dark:border-amber-500/50 text-amber-900 dark:text-amber-100 font-semibold shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            Retry Sync
          </button>
        </div>
      )}

      {/* Conversation Scroll Area */}
      <div
        ref={messagesScrollRef}
        className={`flex-1 overflow-y-auto px-4 py-4 space-y-3.5 bg-slate-50 dark:bg-slate-950/60 ${
          isDrawer ? 'pb-16 lg:pb-4' : ''
        } ${bodyHeightClass}`}
      >
        {messages.length === 0 && !streaming && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5 space-y-1.5 shadow-xs dark:shadow-none">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {isCompleted
                  ? 'Post-Completion Debrief Ready'
                  : isCompetitiveActiveCampaign
                  ? 'Conceptual Reference (Competitive Integrity Active)'
                  : 'Challenge-Aware Cybersecurity Tutor'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {isCompleted
                  ? 'Ask about the root cause, missed indicators, remediation trade-offs, or hardening steps for this scenario.'
                  : isCompetitiveActiveCampaign
                  ? 'During an active Campaign room, Ask Gemini provides general conceptual cybersecurity explanations only and will not inspect room artifacts or reveal room-specific answers. Full debrief discussion unlocks once the room outcome is finalized.'
                  : 'Ask about protocols, vendor syntax, log entries, or your current hypothesis. Challenge evidence and briefing context are already loaded—no copy-pasting needed.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Suggested Questions
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={tutorQuotaExhausted}
                    onClick={() => void submitQuestion(prompt)}
                    className="w-full text-left px-3 py-2 min-h-[38px] rounded-lg bg-white dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-500/40 text-xs text-slate-800 dark:text-slate-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-lg p-3.5 border ${
              msg.role === 'user'
                ? 'bg-sky-50 dark:bg-sky-500/10 border-sky-200 dark:border-sky-500/30 ml-4'
                : 'bg-white dark:bg-slate-900/90 border-slate-200 dark:border-slate-800 mr-1 shadow-xs dark:shadow-none'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {msg.role === 'user' ? 'You' : 'Gemini Tutor'}
                </span>
                {msg.selectedEvidence && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-sky-700 dark:text-sky-300 truncate">
                      {msg.selectedEvidence.label}
                      {msg.selectedEvidence.lineNumber
                        ? `:L${msg.selectedEvidence.lineNumber}`
                        : ''}
                    </span>
                  </>
                )}
              </div>

              {msg.role === 'assistant' && (
                <button
                  type="button"
                  onClick={() => void handleCopyMessage(msg.id, msg.text)}
                  aria-label="Copy tutor response"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                >
                  {copiedMsgId === msg.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {msg.role === 'user' ? (
              <p className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                {msg.text}
              </p>
            ) : (
              <TutorMarkdown
                text={msg.text}
                knownArtifactIds={knownArtifactIds}
                onCiteEvidence={onCiteEvidence}
              />
            )}
          </div>
        ))}

        {streaming && (
          <div className="rounded-lg p-3.5 border bg-white dark:bg-slate-900/90 border-sky-300 dark:border-sky-500/40 mr-1 space-y-2 shadow-xs dark:shadow-none">
            <div className="flex items-center justify-between gap-2 text-[11px] text-sky-700 dark:text-sky-300">
              <span className="font-semibold">Gemini Tutor</span>
              <button
                type="button"
                onClick={handleStopStream}
                aria-label="Stop response"
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-950 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-medium"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop
              </button>
            </div>
            {streamingText ? (
              <TutorMarkdown
                text={streamingText}
                knownArtifactIds={knownArtifactIds}
                onCiteEvidence={onCiteEvidence}
              />
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Reviewing scenario evidence and preparing guidance...
              </p>
            )}
          </div>
        )}
      </div>

      {/* Error / Quota Notice Banner */}
      {error && (() => {
        const isQuotaNotice =
          errorCode === 'provider_daily_quota' ||
          errorCode === 'provider_rpm_limit' ||
          errorCode === 'provider_token_limit' ||
          errorCode === 'app_quota' ||
          errorCode === 'tutor_quota_exceeded';
        return (
          <div
            role="alert"
            className={`px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
              isQuotaNotice
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-100'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  isQuotaNotice
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              />
              <span className="leading-relaxed">{error}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {retryable && lastSubmittedQuestion && !streaming && (
                <button
                  type="button"
                  onClick={() => void submitQuestion(lastSubmittedQuestion)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] rounded-md font-semibold ${
                    isQuotaNotice
                      ? 'bg-amber-100 dark:bg-amber-500/20 hover:bg-amber-200 dark:hover:bg-amber-500/30 border border-amber-300 dark:border-amber-500/50 text-amber-900 dark:text-amber-100'
                      : 'bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-900 dark:text-rose-100'
                  }`}
                >
                  <RotateCcw className="w-3 h-3" />
                  Retry
                </button>
              )}
              {!user && errorStatus === 429 && onRequestSignIn && (
                <button
                  type="button"
                  onClick={onRequestSignIn}
                  className="px-2.5 py-1 min-h-[32px] rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold"
                >
                  Sign In
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setErrorCode(null);
                }}
                aria-label="Dismiss tutor notice"
                className="p-1 rounded text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Attached Evidence Chip */}
      {selectedEvidence && (
        <div className="px-4 py-2 bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileSearch className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <span className="text-slate-800 dark:text-slate-300 font-medium truncate block">
                Focused: {selectedEvidence.label}
                {selectedEvidence.lineNumber ? ` (Line ${selectedEvidence.lineNumber})` : ''}
              </span>
            </div>
          </div>
          {onClearSelectedEvidence && (
            <button
              type="button"
              onClick={onClearSelectedEvidence}
              aria-label="Remove attached evidence"
              className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Persistent Exhausted Quota Banner (keeps history readable, disables new asks) */}
      {tutorQuotaExhausted && tutorResetNotice && (
        <div
          role="status"
          data-testid="tutor-quota-exhausted-banner"
          className="px-4 py-2.5 border-t bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span className="leading-relaxed">{tutorResetNotice}</span>
          </div>
          {!user && onRequestSignIn && (
            <button
              type="button"
              onClick={onRequestSignIn}
              className="px-2.5 py-1 min-h-[32px] rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold shrink-0"
            >
              Sign In Free
            </button>
          )}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(input);
        }}
        className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white dark:bg-slate-950/95 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0"
      >
        <div className="flex items-end gap-2">
          <label htmlFor={`ask-gemini-input-${threadKey}`} className="sr-only">
            Ask Gemini about this challenge
          </label>
          <textarea
            ref={inputRef}
            id={`ask-gemini-input-${threadKey}`}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submitQuestion(input);
              }
            }}
            disabled={streaming || tutorQuotaExhausted}
            placeholder={
              tutorQuotaExhausted
                ? 'Ask Gemini limit reached — conversation history above remains readable.'
                : isCompleted
                  ? 'Ask about root cause, hardening, or debrief takeaways...'
                  : isCompetitiveActiveCampaign
                    ? 'Ask a general cybersecurity concept question...'
                    : 'Ask about logs, configs, protocols, or your theory...'
            }
            className="flex-1 min-w-0 px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700/80 rounded-lg text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:border-sky-500 resize-none disabled:opacity-60"
          />
          {streaming ? (
            <button
              type="button"
              onClick={handleStopStream}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold rounded-lg transition-colors shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() || tutorQuotaExhausted}
              aria-label="Send question to Ask Gemini"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Ask
            </button>
          )}
        </div>
      </form>
    </section>
  );

  if (isDrawer && !isFullscreen) {
    return (
      <>
        <div
          aria-hidden="true"
          onClick={() => onClose?.()}
          className={`fixed inset-0 z-40 bg-slate-900/40 dark:bg-slate-950/60 backdrop-blur-[2px] transition-opacity duration-200 ease-out ${
            isEntered ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />
        {panelContent}
      </>
    );
  }

  return panelContent;
}
