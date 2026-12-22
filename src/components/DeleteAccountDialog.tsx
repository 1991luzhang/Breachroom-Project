import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCOUNT_DELETION_CONFIRMATION_TEXT,
  ACCOUNT_DELETION_IN_PROGRESS_MESSAGE,
  ACCOUNT_DELETION_SUPPORT_EMAIL,
  ACCOUNT_DELETION_UNAVAILABLE_MESSAGE,
  checkRequiresReauthentication,
  getSupportedReauthProviders,
  ReauthenticationError,
  requestAccountDeletion,
} from '../utils/accountDeletionClient';
import { soundFX } from '../utils/sound';

type DialogPhase =
  | 'confirm'
  | 'reauth_required'
  | 'reauthenticating'
  | 'deleting'
  | 'unavailable'
  | 'in_progress'
  | 'retryable_failure'
  | 'non_retryable_failure'
  | 'network_unknown';

interface StatusFeedbackState {
  message: string;
  mayHaveStarted?: boolean;
  retryable?: boolean;
  retryAfterSeconds?: number;
  authExpired?: boolean;
}

export interface DeleteAccountDialogProps {
  open: boolean;
  user: User;
  getIdToken?: (forceRefresh?: boolean) => Promise<string | null>;
  getAuthSessionEpoch?: () => number;
  exportBusy?: boolean;
  exportError?: string | null;
  onDownloadMyData?: () => Promise<void> | void;
  onOpenPrivacyPolicy?: () => void;
  reauthenticateWithGoogle?: () => Promise<string>;
  reauthenticateWithPassword?: (password: string) => Promise<string>;
  onAccountDeleted?: (deletedUid: string, epochAtStart?: number) => Promise<void>;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function DeleteAccountDialog({
  open,
  user,
  getIdToken,
  getAuthSessionEpoch,
  exportBusy = false,
  exportError = null,
  onDownloadMyData,
  onOpenPrivacyPolicy,
  reauthenticateWithGoogle,
  reauthenticateWithPassword,
  onAccountDeleted,
  onClose,
}: DeleteAccountDialogProps) {
  const [confirmationText, setConfirmationText] = useState('');
  const [phase, setPhase] = useState<DialogPhase>('confirm');
  const [reauthError, setReauthError] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<StatusFeedbackState | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const confirmInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const activeUidRef = useRef(user.uid);
  activeUidRef.current = user.uid;
  const freshReauthTokenRef = useRef<{ uid: string; token: string; obtainedAt: number } | null>(
    null
  );

  const isLockedBusy = phase === 'deleting' || phase === 'reauthenticating';
  const confirmationMatches = confirmationText === ACCOUNT_DELETION_CONFIRMATION_TEXT;
  const { hasGoogle, hasPassword } = getSupportedReauthProviders(user);
  const canUseGoogleReauth = hasGoogle && Boolean(reauthenticateWithGoogle);
  const canUsePasswordReauth = hasPassword && Boolean(reauthenticateWithPassword);

  const resetDialogState = useCallback(() => {
    setConfirmationText('');
    setPasswordInput('');
    setPhase('confirm');
    setReauthError(null);
    setStatusFeedback(null);
    freshReauthTokenRef.current = null;
    inFlightRef.current = false;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      freshReauthTokenRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      resetDialogState();
      return;
    }
    resetDialogState();
    const timer = window.setTimeout(() => {
      confirmInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, user.uid, resetDialogState]);

  const handleRequestClose = useCallback(() => {
    if (isLockedBusy || inFlightRef.current) return;
    soundFX.click();
    setPasswordInput('');
    onClose();
  }, [isLockedBusy, onClose]);

  // Keyboard focus trap + Escape handling
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!isLockedBusy && !inFlightRef.current) {
          handleRequestClose();
        }
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);

      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (!active || active === first || !dialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, isLockedBusy, handleRequestClose]);

  const executeDeletionRequest = useCallback(
    async (tokenOverride?: string | null) => {
      const targetUid = activeUidRef.current;
      const epochAtStart = getAuthSessionEpoch ? getAuthSessionEpoch() : undefined;

      const isSessionStillCurrent = () => {
        if (activeUidRef.current !== targetUid) return false;
        if (
          typeof epochAtStart === 'number' &&
          getAuthSessionEpoch &&
          getAuthSessionEpoch() !== epochAtStart
        ) {
          return false;
        }
        return true;
      };

      const resolveToken = getIdToken
        ? (forceRefresh?: boolean) => getIdToken(forceRefresh)
        : (forceRefresh?: boolean) => user.getIdToken(Boolean(forceRefresh));

      setPhase('deleting');
      setReauthError(null);
      setStatusFeedback(null);

      const result = await requestAccountDeletion({
        expectedUid: targetUid,
        getIdToken: resolveToken,
        tokenOverride,
        isSessionActive: isSessionStillCurrent,
      });

      if (!mountedRef.current || !isSessionStillCurrent() || result.outcome === 'stale_session') {
        inFlightRef.current = false;
        return;
      }

      if (result.outcome === 'completed') {
        freshReauthTokenRef.current = null;
        inFlightRef.current = false;
        if (onAccountDeleted) {
          await onAccountDeleted(targetUid, epochAtStart);
        } else {
          onClose();
        }
        return;
      }

      inFlightRef.current = false;

      if (result.outcome === 'recent_login_required') {
        freshReauthTokenRef.current = null;
        soundFX.error();
        setPhase('reauth_required');
        setReauthError(null);
        setStatusFeedback(null);
        return;
      }

      soundFX.error();

      if (result.outcome === 'unavailable') {
        setPhase('unavailable');
        setStatusFeedback({
          message: result.message,
          mayHaveStarted: result.mayHaveStarted,
          retryable: result.retryable,
        });
        return;
      }

      if (result.outcome === 'in_progress') {
        setPhase('in_progress');
        setStatusFeedback({
          message: result.message,
          mayHaveStarted: true,
          retryable: result.retryable,
          retryAfterSeconds: result.retryAfterSeconds,
        });
        return;
      }

      if (result.outcome === 'retryable_failure') {
        setPhase('retryable_failure');
        setStatusFeedback({
          message: result.message,
          mayHaveStarted: result.mayHaveStarted,
          retryable: true,
          retryAfterSeconds: result.retryAfterSeconds,
        });
        return;
      }

      if (result.outcome === 'non_retryable_failure') {
        setPhase('non_retryable_failure');
        setStatusFeedback({
          message: result.message,
          mayHaveStarted: result.mayHaveStarted,
          retryable: false,
          authExpired: result.authExpired,
        });
        return;
      }

      setPhase('network_unknown');
      setStatusFeedback({
        message: result.message,
        mayHaveStarted: true,
        retryable: true,
      });
    },
    [getAuthSessionEpoch, getIdToken, onAccountDeleted, onClose, user]
  );

  const handleStartDeletion = async () => {
    if (!confirmationMatches || inFlightRef.current || isLockedBusy || exportBusy) {
      return;
    }

    inFlightRef.current = true;
    soundFX.click();

    const cachedFresh = freshReauthTokenRef.current;
    const hasRecentDialogToken =
      cachedFresh &&
      cachedFresh.uid === user.uid &&
      Date.now() - cachedFresh.obtainedAt < 240_000;

    if (hasRecentDialogToken) {
      await executeDeletionRequest(cachedFresh.token);
      return;
    }

    const needsReauth = await checkRequiresReauthentication(user);
    if (!mountedRef.current || activeUidRef.current !== user.uid) {
      inFlightRef.current = false;
      return;
    }

    if (needsReauth) {
      inFlightRef.current = false;
      setPhase('reauth_required');
      setReauthError(null);
      setStatusFeedback(null);
      return;
    }

    await executeDeletionRequest(null);
  };

  const handleGoogleReauth = async () => {
    if (!canUseGoogleReauth || !reauthenticateWithGoogle || inFlightRef.current || isLockedBusy) {
      return;
    }
    if (!confirmationMatches) return;

    inFlightRef.current = true;
    soundFX.click();
    setPhase('reauthenticating');
    setReauthError(null);
    setStatusFeedback(null);

    try {
      const freshToken = await reauthenticateWithGoogle();
      if (!mountedRef.current || activeUidRef.current !== user.uid) {
        inFlightRef.current = false;
        return;
      }
      freshReauthTokenRef.current = {
        uid: user.uid,
        token: freshToken,
        obtainedAt: Date.now(),
      };
      await executeDeletionRequest(freshToken);
    } catch (err) {
      if (!mountedRef.current || activeUidRef.current !== user.uid) {
        inFlightRef.current = false;
        return;
      }
      inFlightRef.current = false;
      soundFX.error();
      setPhase('reauth_required');
      if (err instanceof ReauthenticationError) {
        setReauthError(err.message);
      } else {
        setReauthError(
          err instanceof Error && err.message
            ? err.message
            : 'Google verification did not complete. No account data was deleted.'
        );
      }
    }
  };

  const handlePasswordReauthSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canUsePasswordReauth ||
      !reauthenticateWithPassword ||
      inFlightRef.current ||
      isLockedBusy
    ) {
      return;
    }
    if (!confirmationMatches) return;

    const submittedPassword = passwordInput;
    // Clear password immediately from React state so credentials never linger in memory/DOM.
    setPasswordInput('');

    if (!submittedPassword) {
      soundFX.error();
      setReauthError('Enter your current password to verify your identity.');
      return;
    }

    inFlightRef.current = true;
    soundFX.click();
    setPhase('reauthenticating');
    setReauthError(null);
    setStatusFeedback(null);

    try {
      const freshToken = await reauthenticateWithPassword(submittedPassword);
      if (!mountedRef.current || activeUidRef.current !== user.uid) {
        inFlightRef.current = false;
        return;
      }
      freshReauthTokenRef.current = {
        uid: user.uid,
        token: freshToken,
        obtainedAt: Date.now(),
      };
      await executeDeletionRequest(freshToken);
    } catch (err) {
      if (!mountedRef.current || activeUidRef.current !== user.uid) {
        inFlightRef.current = false;
        return;
      }
      inFlightRef.current = false;
      soundFX.error();
      setPhase('reauth_required');
      if (err instanceof ReauthenticationError) {
        setReauthError(err.message);
      } else {
        setReauthError(
          err instanceof Error && err.message
            ? err.message
            : 'Password verification failed. No account data was deleted.'
        );
      }
    }
  };

  if (!open) return null;

  const showRetryButton =
    (phase === 'retryable_failure' ||
      phase === 'in_progress' ||
      phase === 'network_unknown') &&
    statusFeedback?.retryable === true;

  const showPrimaryDeleteButton =
    phase === 'confirm' ||
    phase === 'unavailable' ||
    phase === 'non_retryable_failure';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 dark:bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-dialog-title"
      aria-describedby="delete-account-dialog-description"
      data-testid="delete-account-dialog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isLockedBusy && !inFlightRef.current) {
          handleRequestClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-4 shadow-2xl break-words"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Permanent Account Removal</span>
            </div>
            <h2
              id="delete-account-dialog-title"
              className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100"
            >
              Permanently Delete Account
            </h2>
          </div>
          <button
            type="button"
            disabled={isLockedBusy}
            onClick={handleRequestClose}
            aria-label="Close delete account dialog"
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div id="delete-account-dialog-description" className="space-y-3 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            Deleting your Breachroom account is permanent and cannot be undone. Once completed, you
            will lose access to this account and the following data will be permanently removed:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600 dark:text-slate-300">
            <li>Your account profile, display name, and sign-in account</li>
            <li>Campaign Mode progress, completion records, drafts, and investigation notes</li>
            <li>Training Academy progress, attempts, and saved answers</li>
            <li>Saved Dynamic Challenges, replay drafts, and session history</li>
            <li>AI Assistant conversation history</li>
            <li>Saved account settings and preferences</li>
          </ul>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
            Anonymized security, rate-limit, or claimed-snapshot records, or records required to be
            retained by law, may remain as described in our Privacy Policy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3 py-2.5">
          {onDownloadMyData && (
            <button
              type="button"
              data-testid="delete-dialog-download-data-btn"
              disabled={isLockedBusy || exportBusy}
              aria-busy={exportBusy}
              onClick={() => void onDownloadMyData()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors"
            >
              {exportBusy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400" />
                  <span>Preparing download...</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Download My Data</span>
                </>
              )}
            </button>
          )}
          {onOpenPrivacyPolicy && (
            <button
              type="button"
              data-testid="delete-dialog-privacy-policy-btn"
              disabled={isLockedBusy}
              onClick={() => {
                soundFX.click();
                setPasswordInput('');
                onOpenPrivacyPolicy();
              }}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-700 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 hover:underline disabled:opacity-50"
            >
              <span>Privacy Policy</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Optional before deleting
          </span>
        </div>

        {exportError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
          >
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{exportError}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="delete-account-confirm-input"
            className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
          >
            Type <span className="font-mono text-rose-700 dark:text-rose-400">DELETE</span> to
            confirm permanent account deletion
          </label>
          <input
            ref={confirmInputRef}
            id="delete-account-confirm-input"
            data-testid="delete-account-confirm-input"
            type="text"
            value={confirmationText}
            disabled={isLockedBusy}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="DELETE"
            onChange={(event) => {
              setConfirmationText(event.target.value);
              if (
                phase === 'unavailable' ||
                phase === 'non_retryable_failure'
              ) {
                setPhase('confirm');
                setStatusFeedback(null);
              }
            }}
            className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-rose-500 focus:outline-none rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 disabled:opacity-60"
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Must match <span className="font-mono font-semibold">DELETE</span> in uppercase.
          </p>
        </div>

        {(phase === 'reauth_required' || phase === 'reauthenticating') && (
          <div
            data-testid="delete-account-reauth-panel"
            className="rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 space-y-3"
          >
            <div className="flex items-start gap-2">
              <KeyRound className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-amber-950 dark:text-amber-100">
                  Recent Sign-In Verification Required
                </p>
                <p className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                  For your security, verify your identity before deleting your account. Recent
                  authentication within the last 5 minutes is required.
                </p>
              </div>
            </div>

            {reauthError && (
              <div
                role="alert"
                data-testid="delete-account-reauth-error"
                className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <span>{reauthError}</span>
              </div>
            )}

            {phase === 'reauthenticating' && (
              <div
                role="status"
                aria-live="polite"
                data-testid="delete-account-reauthenticating-status"
                className="flex items-center gap-2 text-xs font-medium text-amber-950 dark:text-amber-200"
              >
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Verifying your identity...</span>
              </div>
            )}

            {canUseGoogleReauth && (
              <button
                type="button"
                data-testid="delete-reauth-google-btn"
                disabled={isLockedBusy || !confirmationMatches}
                onClick={() => void handleGoogleReauth()}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors"
              >
                <Lock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Verify with Google &amp; Delete Account</span>
              </button>
            )}

            {canUsePasswordReauth && (
              <form onSubmit={(event) => void handlePasswordReauthSubmit(event)} className="space-y-2">
                <label
                  htmlFor="delete-account-reauth-password"
                  className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
                  Confirm Current Password
                </label>
                <input
                  id="delete-account-reauth-password"
                  data-testid="delete-reauth-password-input"
                  type="password"
                  autoComplete="current-password"
                  value={passwordInput}
                  disabled={isLockedBusy}
                  onChange={(event) => {
                    setPasswordInput(event.target.value);
                    if (reauthError) setReauthError(null);
                  }}
                  placeholder="Enter your password"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-sky-500 focus:outline-none rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 disabled:opacity-60"
                />
                <button
                  type="submit"
                  data-testid="delete-reauth-password-btn"
                  disabled={isLockedBusy || !confirmationMatches || !passwordInput}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg transition-colors"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Verify Password &amp; Delete Account</span>
                </button>
              </form>
            )}

            {!canUseGoogleReauth && !canUsePasswordReauth && (
              <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                Please sign out and sign back in to refresh your authentication session, then return
                to Account Profile within 5 minutes to delete your account.
              </p>
            )}
          </div>
        )}

        {phase === 'deleting' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="delete-account-processing-banner"
            className="flex items-start gap-2.5 rounded-lg border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/40 px-3.5 py-3 text-xs text-sky-950 dark:text-sky-100"
          >
            <Loader2 className="w-4 h-4 animate-spin text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">{ACCOUNT_DELETION_IN_PROGRESS_MESSAGE}</p>
              <p className="text-[11px] text-sky-800 dark:text-sky-200/90">
                Closing or refreshing this page will not cancel a deletion request once it has
                started on the server.
              </p>
            </div>
          </div>
        )}

        {phase === 'unavailable' && statusFeedback && (
          <div
            role="alert"
            aria-live="assertive"
            data-testid="delete-account-unavailable-banner"
            className="flex items-start gap-2.5 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-3 text-xs text-amber-950 dark:text-amber-100"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="font-semibold">{ACCOUNT_DELETION_UNAVAILABLE_MESSAGE}</p>
              {statusFeedback.mayHaveStarted && (
                <p className="text-[11px] text-amber-900 dark:text-amber-200/90">
                  Deletion may have already started on the server, and account changes may remain
                  restricted until removal is completed.
                </p>
              )}
              <p className="text-[11px] text-amber-900 dark:text-amber-200/90">
                Need assistance? Contact support at{' '}
                <a
                  href={`mailto:${ACCOUNT_DELETION_SUPPORT_EMAIL}`}
                  className="font-semibold underline hover:text-amber-700 dark:hover:text-amber-100"
                >
                  {ACCOUNT_DELETION_SUPPORT_EMAIL}
                </a>
                .
              </p>
            </div>
          </div>
        )}

        {(phase === 'in_progress' ||
          phase === 'retryable_failure' ||
          phase === 'non_retryable_failure' ||
          phase === 'network_unknown') &&
          statusFeedback && (
            <div
              role="alert"
              aria-live="assertive"
              data-testid={`delete-account-status-${phase}`}
              className="flex items-start gap-2.5 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-3 text-xs text-rose-900 dark:text-rose-100"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="leading-relaxed">{statusFeedback.message}</p>
                <p className="text-[11px] text-rose-800/90 dark:text-rose-200/85">
                  If this continues, contact{' '}
                  <a
                    href={`mailto:${ACCOUNT_DELETION_SUPPORT_EMAIL}`}
                    className="font-semibold underline"
                  >
                    {ACCOUNT_DELETION_SUPPORT_EMAIL}
                  </a>
                  .
                </p>
              </div>
            </div>
          )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            data-testid="delete-account-cancel-btn"
            disabled={isLockedBusy}
            onClick={handleRequestClose}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 dark:text-slate-200 transition-colors"
          >
            Cancel
          </button>

          {showRetryButton && (
            <button
              type="button"
              data-testid="delete-account-retry-btn"
              disabled={!confirmationMatches || isLockedBusy || exportBusy}
              onClick={() => void handleStartDeletion()}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Account Deletion</span>
            </button>
          )}

          {showPrimaryDeleteButton && (
            <button
              type="button"
              data-testid="confirm-delete-account-btn"
              disabled={!confirmationMatches || isLockedBusy || exportBusy}
              onClick={() => void handleStartDeletion()}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Permanently Delete Account</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
