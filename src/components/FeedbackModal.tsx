import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Lightbulb,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import {
  APP_VERSION,
  BUG_REPORT_SUBJECT_PREFIX,
  buildFeedbackMailtoHref,
  FEATURE_REQUEST_SUBJECT_PREFIX,
  FEEDBACK_CONTACT_EMAIL,
  FEEDBACK_EXPERIENCE_MODES,
  FEEDBACK_LIMITS,
  type FeedbackDiagnostics,
  type FeedbackExperienceMode,
  type FeedbackKind,
  type FeedbackSubmissionPayload,
  formatFeedbackPlainText,
  GENERAL_FEEDBACK_SUBJECT_PREFIX,
  getFeedbackSubmissionSubject,
  hasMeaningfulFeedbackText,
  resolveDefaultFeedbackExperienceMode,
} from '../../shared/feedback';
import { useAuth } from '../contexts/AuthContext';
import {
  collectFeedbackDiagnostics,
  type FeedbackContextInfo,
  fetchFeedbackStatus,
  submitFeedback,
} from '../utils/feedback';
import { generateIdempotencyKey } from '../utils/fetchWithTimeout';

interface FeedbackModalProps {
  open: boolean;
  kind: FeedbackKind;
  context: FeedbackContextInfo;
  onClose: () => void;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function FeedbackModal({ open, kind, context, onClose }: FeedbackModalProps) {
  const { user, getFreshToken } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stepsToReproduce, setStepsToReproduce] = useState('');
  const [expectedBehavior, setExpectedBehavior] = useState('');
  const [actualBehavior, setActualBehavior] = useState('');
  const [usefulness, setUsefulness] = useState('');
  const [rating, setRating] = useState<number | null>(null);
  const [hoveredRating, setHoveredRating] = useState<number | null>(null);
  const [experienceMode, setExperienceMode] = useState<FeedbackExperienceMode>(() =>
    resolveDefaultFeedbackExperienceMode(context.mode)
  );
  const [liked, setLiked] = useState('');
  const [improve, setImprove] = useState('');
  const [replyEmail, setReplyEmail] = useState('');
  const [website, setWebsite] = useState(''); // Hidden honeypot field for spam bots

  const [diagnostics, setDiagnostics] = useState<FeedbackDiagnostics>(() =>
    collectFeedbackDiagnostics(context)
  );
  const [showDiagnostics, setShowDiagnostics] = useState(true);
  const [directDeliveryEnabled, setDirectDeliveryEnabled] = useState<boolean | null>(null);
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deliveredReceipt, setDeliveredReceipt] = useState<{
    subject: string;
    messageId: string;
  } | null>(null);
  const [fallbackPayload, setFallbackPayload] = useState<{
    payload: FeedbackSubmissionPayload;
    reason: string;
    canRetry: boolean;
  } | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const openedAtRef = useRef<number>(Date.now());
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const firstStarButtonRef = useRef<HTMLButtonElement | null>(null);
  const submitOpIdRef = useRef<number>(0);
  const submittingRef = useRef<boolean>(false);
  const pendingIdempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    if (!open) {
      submitOpIdRef.current += 1;
      submittingRef.current = false;
      setSubmitting(false);
      pendingIdempotencyRef.current = null;
      return;
    }
    submitOpIdRef.current += 1;
    submittingRef.current = false;
    setSubmitting(false);
    pendingIdempotencyRef.current = null;
    openedAtRef.current = Date.now();
    setTitle('');
    setDescription('');
    setStepsToReproduce('');
    setExpectedBehavior('');
    setActualBehavior('');
    setUsefulness('');
    setRating(null);
    setHoveredRating(null);
    setExperienceMode(resolveDefaultFeedbackExperienceMode(context.mode));
    setLiked('');
    setImprove('');
    setReplyEmail('');
    setWebsite('');
    setDailyLimitReached(false);
    setError(null);
    setDeliveredReceipt(null);
    setFallbackPayload(null);
    setCopiedReport(false);
    setShowDiagnostics(true);
    setDiagnostics(collectFeedbackDiagnostics(context));

    let cancelled = false;
    void fetchFeedbackStatus().then((status) => {
      if (!cancelled) {
        setDirectDeliveryEnabled(status.directDeliveryEnabled);
        setDailyLimitReached((prev) => prev || Boolean(status.dailyLimitReached));
      }
    });

    const focusTimer = window.setTimeout(() => {
      if (kind === 'general') {
        firstStarButtonRef.current?.focus();
      } else {
        titleInputRef.current?.focus();
      }
    }, 30);

    return () => {
      cancelled = true;
      window.clearTimeout(focusTimer);
    };
  }, [open, kind, context.currentPage, context.mode, context.roomOrChallengeId]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  const subjectPrefix =
    kind === 'bug'
      ? BUG_REPORT_SUBJECT_PREFIX
      : kind === 'feature'
        ? FEATURE_REQUEST_SUBJECT_PREFIX
        : GENERAL_FEEDBACK_SUBJECT_PREFIX;

  const liveFormPayload = useMemo<FeedbackSubmissionPayload>(() => {
    const trimmedReply = replyEmail.trim();
    if (kind === 'bug') {
      return {
        kind: 'bug',
        title: title.trim(),
        description: description.trim(),
        stepsToReproduce: stepsToReproduce.trim(),
        expectedBehavior: expectedBehavior.trim(),
        actualBehavior: actualBehavior.trim(),
        ...(trimmedReply ? { replyEmail: trimmedReply } : {}),
        diagnostics,
      };
    }
    if (kind === 'feature') {
      return {
        kind: 'feature',
        title: title.trim(),
        description: description.trim(),
        usefulness: usefulness.trim(),
        ...(trimmedReply ? { replyEmail: trimmedReply } : {}),
      };
    }
    const trimmedLiked = liked.trim();
    const trimmedImprove = improve.trim();
    return {
      kind: 'general',
      mode: experienceMode,
      ...(rating !== null ? { rating } : {}),
      ...(trimmedLiked ? { liked: trimmedLiked } : {}),
      ...(trimmedImprove ? { improve: trimmedImprove } : {}),
      ...(trimmedReply ? { replyEmail: trimmedReply } : {}),
      appVersion: APP_VERSION,
      timestamp: diagnostics.timestamp,
    };
  }, [
    kind,
    title,
    description,
    stepsToReproduce,
    expectedBehavior,
    actualBehavior,
    usefulness,
    experienceMode,
    rating,
    liked,
    improve,
    replyEmail,
    diagnostics,
  ]);

  const activeMailtoPayload = fallbackPayload ? fallbackPayload.payload : liveFormPayload;

  const fallbackMailtoHref = useMemo(() => {
    return buildFeedbackMailtoHref(activeMailtoPayload);
  }, [activeMailtoPayload]);

  const fallbackPlainText = useMemo(() => {
    return formatFeedbackPlainText(activeMailtoPayload);
  }, [activeMailtoPayload]);

  const fallbackSubject = useMemo(() => {
    return getFeedbackSubmissionSubject(activeMailtoPayload);
  }, [activeMailtoPayload]);

  if (!open) return null;

  const buildPayload = (): FeedbackSubmissionPayload => {
    const elapsedMs = Math.max(0, Date.now() - openedAtRef.current);
    const trimmedReply = replyEmail.trim();
    if (kind === 'bug') {
      return {
        kind: 'bug',
        title: title.trim(),
        description: description.trim(),
        stepsToReproduce: stepsToReproduce.trim(),
        expectedBehavior: expectedBehavior.trim(),
        actualBehavior: actualBehavior.trim(),
        ...(trimmedReply ? { replyEmail: trimmedReply } : {}),
        diagnostics,
        ...(website ? { website } : {}),
        formElapsedMs: elapsedMs,
      };
    }
    if (kind === 'feature') {
      return {
        kind: 'feature',
        title: title.trim(),
        description: description.trim(),
        usefulness: usefulness.trim(),
        ...(trimmedReply ? { replyEmail: trimmedReply } : {}),
        ...(website ? { website } : {}),
        formElapsedMs: elapsedMs,
      };
    }
    const trimmedLiked = liked.trim();
    const trimmedImprove = improve.trim();
    return {
      kind: 'general',
      mode: experienceMode,
      ...(rating !== null ? { rating } : {}),
      ...(trimmedLiked ? { liked: trimmedLiked } : {}),
      ...(trimmedImprove ? { improve: trimmedImprove } : {}),
      ...(trimmedReply ? { replyEmail: trimmedReply } : {}),
      appVersion: APP_VERSION,
      timestamp: new Date().toISOString(),
      ...(website ? { website } : {}),
      formElapsedMs: elapsedMs,
    };
  };

  const validateClientSide = (): string | null => {
    if (kind === 'general') {
      const trimmedLiked = liked.trim();
      const trimmedImprove = improve.trim();
      if (trimmedLiked.length > FEEDBACK_LIMITS.generalCommentMax) {
        return `"What did you like?" must be ${FEEDBACK_LIMITS.generalCommentMax} characters or fewer.`;
      }
      if (trimmedImprove.length > FEEDBACK_LIMITS.generalCommentMax) {
        return `"What could we improve?" must be ${FEEDBACK_LIMITS.generalCommentMax} characters or fewer.`;
      }
      const hasMeaningfulWritten =
        hasMeaningfulFeedbackText(trimmedLiked) || hasMeaningfulFeedbackText(trimmedImprove);
      if (rating === null && !hasMeaningfulWritten) {
        return 'Please select a star rating or enter meaningful written feedback before submitting.';
      }
      if (replyEmail.trim() && !SIMPLE_EMAIL_REGEX.test(replyEmail.trim())) {
        return 'Please enter a valid optional follow-up email address.';
      }
      return null;
    }

    const t = title.trim();
    const d = description.trim();
    if (t.length < FEEDBACK_LIMITS.titleMin) {
      return `Please enter a title of at least ${FEEDBACK_LIMITS.titleMin} characters.`;
    }
    if (t.length > FEEDBACK_LIMITS.titleMax) {
      return `Title must be ${FEEDBACK_LIMITS.titleMax} characters or fewer.`;
    }
    if (d.length < FEEDBACK_LIMITS.descriptionMin) {
      return `Please enter a description of at least ${FEEDBACK_LIMITS.descriptionMin} characters.`;
    }
    if (d.length > FEEDBACK_LIMITS.descriptionMax) {
      return `Description must be ${FEEDBACK_LIMITS.descriptionMax} characters or fewer.`;
    }
    if (kind === 'bug') {
      const steps = stepsToReproduce.trim();
      if (steps.length < FEEDBACK_LIMITS.stepsToReproduceMin) {
        return `Please provide steps to reproduce (at least ${FEEDBACK_LIMITS.stepsToReproduceMin} characters).`;
      }
      if (steps.length > FEEDBACK_LIMITS.stepsToReproduceMax) {
        return `Steps to reproduce must be ${FEEDBACK_LIMITS.stepsToReproduceMax} characters or fewer.`;
      }
      if (expectedBehavior.trim().length > FEEDBACK_LIMITS.expectedBehaviorMax) {
        return `Expected behavior must be ${FEEDBACK_LIMITS.expectedBehaviorMax} characters or fewer.`;
      }
      if (actualBehavior.trim().length > FEEDBACK_LIMITS.actualBehaviorMax) {
        return `Actual behavior must be ${FEEDBACK_LIMITS.actualBehaviorMax} characters or fewer.`;
      }
    } else {
      const useful = usefulness.trim();
      if (useful.length < FEEDBACK_LIMITS.usefulnessMin) {
        return `Please explain why this feature would be useful (at least ${FEEDBACK_LIMITS.usefulnessMin} characters).`;
      }
      if (useful.length > FEEDBACK_LIMITS.usefulnessMax) {
        return `Usefulness explanation must be ${FEEDBACK_LIMITS.usefulnessMax} characters or fewer.`;
      }
    }
    if (replyEmail.trim() && !SIMPLE_EMAIL_REGEX.test(replyEmail.trim())) {
      return 'Please enter a valid optional reply email address.';
    }
    return null;
  };

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (dailyLimitReached || submittingRef.current || submitting) return;
    setError(null);
    setFallbackPayload(null);

    const validationError = validateClientSide();
    if (validationError) {
      setError(validationError);
      return;
    }

    const payload = buildPayload();
    const fingerprint =
      payload.kind === 'general'
        ? JSON.stringify({
            kind: payload.kind,
            mode: payload.mode,
            rating: payload.rating ?? null,
            liked: payload.liked ?? '',
            improve: payload.improve ?? '',
            replyEmail: payload.replyEmail ?? '',
          })
        : JSON.stringify({
            kind: payload.kind,
            title: payload.title,
            description: payload.description,
            replyEmail: payload.replyEmail ?? '',
          });
    if (!pendingIdempotencyRef.current || pendingIdempotencyRef.current.fingerprint !== fingerprint) {
      pendingIdempotencyRef.current = {
        fingerprint,
        key: generateIdempotencyKey('fb'),
      };
    }
    const idempotencyKey = pendingIdempotencyRef.current.key;

    const opId = ++submitOpIdRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const token = user ? await getFreshToken().catch(() => null) : null;
      if (submitOpIdRef.current !== opId) return;
      const result = await submitFeedback(payload, token, { idempotencyKey });
      if (submitOpIdRef.current !== opId) return;

      if (result.ok && result.delivered) {
        pendingIdempotencyRef.current = null;
        setDeliveredReceipt({
          subject: result.subject || getFeedbackSubmissionSubject(payload),
          messageId: result.messageId,
        });
        return;
      }

      if (result.dailyLimitReached) {
        pendingIdempotencyRef.current = null;
        // Keep the user's completed form mounted and switch submission controls to mailto fallback.
        setDailyLimitReached(true);
        setDirectDeliveryEnabled(true);
        setFallbackPayload(null);
        setError(null);
        return;
      }

      if (result.fallbackMode === 'mailto') {
        setFallbackPayload({
          payload,
          reason: result.error,
          canRetry: result.status !== 503,
        });
        return;
      }

      setError(result.error);
    } finally {
      if (submitOpIdRef.current === opId) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleCopyFallback = async () => {
    if (!fallbackPlainText) return;
    try {
      await navigator.clipboard.writeText(`To: ${FEEDBACK_CONTACT_EMAIL}\nSubject: ${fallbackSubject}\n\n${fallbackPlainText}`);
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2500);
    } catch {
      setError('Unable to copy to clipboard automatically. Please use the Open in Email App link.');
    }
  };

  const headingId =
    kind === 'bug'
      ? 'feedback-bug-modal-title'
      : kind === 'feature'
        ? 'feedback-feature-modal-title'
        : 'feedback-general-modal-title';

  const modalTitle =
    kind === 'bug'
      ? 'Report a Bug'
      : kind === 'feature'
        ? 'Request a Feature'
        : 'Share Feedback';

  const deliveredTitle =
    kind === 'bug'
      ? 'Bug report delivered'
      : kind === 'feature'
        ? 'Feature request delivered'
        : 'Feedback delivered';

  const submitLabel =
    kind === 'bug'
      ? 'Submit Bug Report'
      : kind === 'feature'
        ? 'Submit Feature Request'
        : 'Send Feedback';

  const copyLabel = kind === 'general' ? 'Copy Feedback' : 'Copy Report';
  const displayedRating = hoveredRating ?? rating ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                kind === 'bug'
                  ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400'
                  : kind === 'feature'
                    ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-600 dark:text-amber-400'
                    : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {kind === 'bug' ? (
                <Bug className="w-4 h-4" aria-hidden="true" />
              ) : kind === 'feature' ? (
                <Lightbulb className="w-4 h-4" aria-hidden="true" />
              ) : (
                <MessageSquare className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2 id={headingId} className="text-base font-bold text-slate-900 dark:text-slate-100">
                {modalTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                Recipient: <span className="text-slate-700 dark:text-slate-300 font-medium">{FEEDBACK_CONTACT_EMAIL}</span> · Prefix:{' '}
                <span className="font-mono text-slate-700 dark:text-slate-300">{subjectPrefix}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 disabled:opacity-50"
            aria-label="Close feedback dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {deliveredReceipt ? (
            <div className="space-y-4 py-2" data-testid="feedback-success-panel">
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1.5 text-sm">
                  <p className="font-semibold text-emerald-900 dark:text-emerald-200">{deliveredTitle}</p>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {kind === 'general'
                      ? 'Thank you for sharing your feedback! Your message was delivered to '
                      : 'Your message was accepted by our email delivery service and sent to '}
                    <span className="font-medium text-slate-900 dark:text-slate-100">{FEEDBACK_CONTACT_EMAIL}</span>.
                  </p>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400 break-all">
                    Subject: {deliveredReceipt.subject}
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            </div>
          ) : fallbackPayload ? (
            <div className="space-y-4" data-testid="feedback-mailto-fallback">
              <div className="rounded-lg border border-amber-200 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 p-4 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">Send with your email application</p>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{fallbackPayload.reason}</p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3.5 space-y-2">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="text-slate-500">To:</span>{' '}
                  <span className="font-mono text-slate-800 dark:text-slate-200">{FEEDBACK_CONTACT_EMAIL}</span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 break-words">
                  <span className="text-slate-500">Subject:</span>{' '}
                  <span className="font-mono text-slate-800 dark:text-slate-200">{fallbackSubject}</span>
                </div>
                <pre className="text-xs font-mono text-slate-800 dark:text-slate-300 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-md p-3 max-h-52 overflow-auto whitespace-pre-wrap break-words">
                  {fallbackPlainText}
                </pre>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFallbackPayload(null)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    Back to Form
                  </button>
                  {fallbackPayload.canRetry && (
                    <button
                      type="button"
                      onClick={() => void handleSubmit()}
                      disabled={submitting}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Retry Direct Send
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyFallback()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    {copiedReport ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        {copyLabel}
                      </>
                    )}
                  </button>

                  <a
                    href={fallbackMailtoHref}
                    data-testid="feedback-mailto-link"
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    Open in Email App
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
              {/* Hidden honeypot field for spam protection */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="feedback-website-field">Website</label>
                <input
                  id="feedback-website-field"
                  type="text"
                  name="website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                />
              </div>

              {dailyLimitReached ? (
                <div
                  role="status"
                  data-testid="feedback-daily-limit-banner"
                  className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-100 flex items-start gap-2.5"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    Our daily feedback submission limit has been reached. Please try again tomorrow
                    or contact us directly at{' '}
                    <a
                      href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                      className="underline font-medium text-amber-950 dark:text-amber-200 hover:text-slate-950 dark:hover:text-white"
                    >
                      {FEEDBACK_CONTACT_EMAIL}
                    </a>
                    .
                  </p>
                </div>
              ) : (
                directDeliveryEnabled === false && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    Direct email delivery is not configured on this server. Submitting this form
                    will prepare a pre-filled email addressed to{' '}
                    <span className="font-mono text-slate-900 dark:text-slate-200">{FEEDBACK_CONTACT_EMAIL}</span>.
                  </div>
                )
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {kind === 'general' ? (
                <>
                  {/* Optional 1-5 Star Rating */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span
                        id="feedback-rating-label"
                        className="text-xs font-medium text-slate-800 dark:text-slate-200"
                      >
                        Overall experience rating{' '}
                        <span className="text-slate-500 font-normal">(optional)</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {rating !== null
                            ? `${rating}/5 ${rating === 1 ? 'star' : 'stars'}`
                            : 'Not rated'}
                        </span>
                        {rating !== null && (
                          <button
                            type="button"
                            onClick={() => setRating(null)}
                            className="text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-1"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    <div
                      role="radiogroup"
                      aria-labelledby="feedback-rating-label"
                      className="flex items-center gap-1.5"
                      onMouseLeave={() => setHoveredRating(null)}
                    >
                      {[1, 2, 3, 4, 5].map((star) => {
                        const isSelected = rating === star;
                        const isActive = star <= displayedRating;
                        return (
                          <button
                            key={star}
                            ref={star === 1 ? firstStarButtonRef : undefined}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            aria-label={`${star} ${star === 1 ? 'star' : 'stars'}`}
                            onMouseEnter={() => setHoveredRating(star)}
                            onClick={() => setRating((prev) => (prev === star ? null : star))}
                            className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 ${
                              isActive
                                ? 'border-amber-400 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-500 dark:text-amber-400'
                                : 'border-slate-300 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-400 dark:text-slate-500 hover:border-slate-400 dark:hover:border-slate-700 hover:text-slate-700 dark:hover:text-slate-300'
                            }`}
                          >
                            <Star
                              className={`w-5 h-5 ${isActive ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`}
                              aria-hidden="true"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mode Selection */}
                  <div>
                    <span
                      id="feedback-mode-label"
                      className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                    >
                      Mode
                    </span>
                    <div
                      role="radiogroup"
                      aria-labelledby="feedback-mode-label"
                      className="grid grid-cols-2 gap-2"
                    >
                      {FEEDBACK_EXPERIENCE_MODES.map((modeOption) => {
                        const selected = experienceMode === modeOption;
                        return (
                          <button
                            key={modeOption}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => setExperienceMode(modeOption)}
                            className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 ${
                              selected
                                ? 'border-sky-500 dark:border-sky-400/70 bg-sky-50 dark:bg-sky-500/15 text-sky-900 dark:text-sky-100'
                                : 'border-slate-300 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900'
                            }`}
                          >
                            {modeOption}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* What did you like? */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label htmlFor="feedback-liked" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        What did you like?
                      </label>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {liked.length}/{FEEDBACK_LIMITS.generalCommentMax}
                      </span>
                    </div>
                    <textarea
                      id="feedback-liked"
                      rows={2}
                      maxLength={FEEDBACK_LIMITS.generalCommentMax}
                      value={liked}
                      onChange={(e) => setLiked(e.target.value)}
                      placeholder="Share what worked well, stood out, or felt helpful."
                      className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                    />
                  </div>

                  {/* What could we improve? */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label htmlFor="feedback-improve" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        What could we improve?
                      </label>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {improve.length}/{FEEDBACK_LIMITS.generalCommentMax}
                      </span>
                    </div>
                    <textarea
                      id="feedback-improve"
                      rows={2}
                      maxLength={FEEDBACK_LIMITS.generalCommentMax}
                      value={improve}
                      onChange={(e) => setImprove(e.target.value)}
                      placeholder="Tell us anything that felt confusing, slow, or could be better."
                      className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                    />
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Select a star rating, add written feedback, or both before sending.
                  </p>
                </>
              ) : (
                <>
                  {/* Title */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label htmlFor="feedback-title" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        {kind === 'bug' ? 'Bug title' : 'Feature title'}{' '}
                        <span className="text-rose-600 dark:text-rose-400">*</span>
                      </label>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {title.length}/{FEEDBACK_LIMITS.titleMax}
                      </span>
                    </div>
                    <input
                      ref={titleInputRef}
                      id="feedback-title"
                      type="text"
                      required
                      maxLength={FEEDBACK_LIMITS.titleMax}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={
                        kind === 'bug'
                          ? 'e.g., Evidence filter resets when switching tabs'
                          : 'e.g., Export investigation notes as Markdown'
                      }
                      className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400"
                    />
                  </div>

                  {/* Description */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label htmlFor="feedback-description" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        {kind === 'bug' ? 'Description' : 'Feature description'}{' '}
                        <span className="text-rose-600 dark:text-rose-400">*</span>
                      </label>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {description.length}/{FEEDBACK_LIMITS.descriptionMax}
                      </span>
                    </div>
                    <textarea
                      id="feedback-description"
                      required
                      rows={3}
                      maxLength={FEEDBACK_LIMITS.descriptionMax}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={
                        kind === 'bug'
                          ? 'Describe what happened and where you encountered the issue.'
                          : 'Describe the feature and how you expect it to work.'
                      }
                      className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                    />
                  </div>

                  {kind === 'bug' ? (
                    <>
                      {/* Steps to Reproduce */}
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label htmlFor="feedback-steps" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            Steps to reproduce <span className="text-rose-600 dark:text-rose-400">*</span>
                          </label>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            {stepsToReproduce.length}/{FEEDBACK_LIMITS.stepsToReproduceMax}
                          </span>
                        </div>
                        <textarea
                          id="feedback-steps"
                          required
                          rows={3}
                          maxLength={FEEDBACK_LIMITS.stepsToReproduceMax}
                          value={stepsToReproduce}
                          onChange={(e) => setStepsToReproduce(e.target.value)}
                          placeholder={'1. Open Room 01\n2. Select an evidence artifact\n3. Click Submit'}
                          className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Expected Behavior */}
                        <div>
                          <label
                            htmlFor="feedback-expected"
                            className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                          >
                            Expected behavior
                          </label>
                          <textarea
                            id="feedback-expected"
                            rows={2}
                            maxLength={FEEDBACK_LIMITS.expectedBehaviorMax}
                            value={expectedBehavior}
                            onChange={(e) => setExpectedBehavior(e.target.value)}
                            placeholder="What should have happened?"
                            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                          />
                        </div>

                        {/* Actual Behavior */}
                        <div>
                          <label
                            htmlFor="feedback-actual"
                            className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                          >
                            Actual behavior
                          </label>
                          <textarea
                            id="feedback-actual"
                            rows={2}
                            maxLength={FEEDBACK_LIMITS.actualBehaviorMax}
                            value={actualBehavior}
                            onChange={(e) => setActualBehavior(e.target.value)}
                            placeholder="What happened instead?"
                            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                          />
                        </div>
                      </div>
                    </>
                  ) : (
                    /* Feature Usefulness */
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="feedback-usefulness" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          Why the feature would be useful <span className="text-rose-600 dark:text-rose-400">*</span>
                        </label>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {usefulness.length}/{FEEDBACK_LIMITS.usefulnessMax}
                        </span>
                      </div>
                      <textarea
                        id="feedback-usefulness"
                        required
                        rows={3}
                        maxLength={FEEDBACK_LIMITS.usefulnessMax}
                        value={usefulness}
                        onChange={(e) => setUsefulness(e.target.value)}
                        placeholder="Explain how this feature would improve training, investigation workflows, or usability."
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400 resize-y"
                      />
                    </div>
                  )}
                </>
              )}

              {/* Optional Reply Email */}
              <div>
                <label htmlFor="feedback-reply-email" className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1.5">
                  {kind === 'general' ? 'Optional email address for follow-up' : 'Optional reply email'}
                </label>
                <input
                  id="feedback-reply-email"
                  type="email"
                  maxLength={FEEDBACK_LIMITS.replyEmailMax}
                  value={replyEmail}
                  onChange={(e) => setReplyEmail(e.target.value)}
                  placeholder="you@example.com (only if you would like a response)"
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-1 focus:ring-sky-500 dark:focus:ring-sky-400"
                />
              </div>

              {/* Reviewable Non-Sensitive Diagnostics (Bug Reports) */}
              {kind === 'bug' && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowDiagnostics((prev) => !prev)}
                    aria-expanded={showDiagnostics}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900/70 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      <span>Diagnostic information included (review before submitting)</span>
                    </span>
                    {showDiagnostics ? (
                      <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {showDiagnostics && (
                    <div
                      data-testid="feedback-diagnostics-review"
                      className="px-3.5 pb-3 pt-1 border-t border-slate-200 dark:border-slate-800/80 space-y-2"
                    >
                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                        <div className="flex justify-between sm:block gap-2">
                          <dt className="text-slate-500">Application version</dt>
                          <dd className="font-mono text-slate-800 dark:text-slate-200">{diagnostics.appVersion}</dd>
                        </div>
                        <div className="flex justify-between sm:block gap-2">
                          <dt className="text-slate-500">Current page</dt>
                          <dd className="font-mono text-slate-800 dark:text-slate-200 break-words">{diagnostics.currentPage}</dd>
                        </div>
                        <div className="flex justify-between sm:block gap-2">
                          <dt className="text-slate-500">Mode</dt>
                          <dd className="font-mono text-slate-800 dark:text-slate-200">{diagnostics.mode}</dd>
                        </div>
                        <div className="flex justify-between sm:block gap-2">
                          <dt className="text-slate-500">Room / challenge ID</dt>
                          <dd className="font-mono text-slate-800 dark:text-slate-200 break-words">
                            {diagnostics.roomOrChallengeId}
                          </dd>
                        </div>
                        <div className="flex justify-between sm:block gap-2">
                          <dt className="text-slate-500">Browser &amp; OS</dt>
                          <dd className="font-mono text-slate-800 dark:text-slate-200">
                            {diagnostics.browser} · {diagnostics.os}
                          </dd>
                        </div>
                        <div className="flex justify-between sm:block gap-2">
                          <dt className="text-slate-500">Timestamp (UTC)</dt>
                          <dd className="font-mono text-slate-800 dark:text-slate-200 tabular-nums">{diagnostics.timestamp}</dd>
                        </div>
                      </dl>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Only non-sensitive runtime context is included. API keys, authentication tokens,
                        and private challenge solutions are never attached.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                {dailyLimitReached ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyFallback()}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                    >
                      {copiedReport ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          {copyLabel}
                        </>
                      )}
                    </button>

                    <a
                      href={fallbackMailtoHref}
                      data-testid="feedback-mailto-link"
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      Open in Email App
                    </a>
                  </div>
                ) : (
                  <div />
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={submitting}
                    className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || dailyLimitReached}
                    aria-disabled={submitting || dailyLimitReached}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-sky-500"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Sending...
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        {submitLabel}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
