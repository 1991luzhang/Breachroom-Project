import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  LogOut,
  RotateCcw,
  Shield,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { downloadPersonalDataExport } from '../utils/accountDataExport';
import {
  ACCOUNT_DISPLAY_NAME_MAX_LENGTH,
  ACCOUNT_DISPLAY_NAME_MIN_LENGTH,
  type AccountDisplayNameSource,
  sanitizeAccountDisplayName,
  validateAccountDisplayName,
} from '../utils/accountProfile';
import { soundFX } from '../utils/sound';

interface AccountProfileModalProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  resolvedDisplayName: string;
  displayNameSource: AccountDisplayNameSource;
  providerDisplayName: string | null;
  campaignCallsign: string;
  getIdToken?: (forceRefresh?: boolean) => Promise<string | null>;
  getAuthSessionEpoch?: () => number;
  onSaveDisplayName?: (nextDisplayName: string) => Promise<string>;
  onResetToProvider?: () => Promise<string>;
  onOpenAdminActivity?: () => void;
  onOpenPrivacyPolicy?: () => void;
  reauthenticateWithGoogle?: () => Promise<string>;
  reauthenticateWithPassword?: (password: string) => Promise<string>;
  onAccountDeleted?: (deletedUid: string, epochAtStart?: number) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AccountProfileModal({
  open,
  onClose,
  user,
  resolvedDisplayName,
  displayNameSource,
  providerDisplayName,
  campaignCallsign,
  getIdToken,
  getAuthSessionEpoch,
  onSaveDisplayName,
  onResetToProvider,
  onOpenAdminActivity,
  onOpenPrivacyPolicy,
  reauthenticateWithGoogle,
  reauthenticateWithPassword,
  onAccountDeleted,
  onSignOut,
}: AccountProfileModalProps) {
  const [draftName, setDraftName] = useState(resolvedDisplayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const opIdRef = useRef(0);
  const exportInFlightRef = useRef(false);
  const exportAbortRef = useRef<AbortController | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeUidRef = useRef<string | null>(user?.uid ?? null);
  activeUidRef.current = user?.uid ?? null;

  // Reset form state and cancel any in-flight export whenever modal opens/closes or UID changes
  useEffect(() => {
    opIdRef.current += 1;
    if (exportAbortRef.current) {
      exportAbortRef.current.abort();
      exportAbortRef.current = null;
    }
    exportInFlightRef.current = false;
    setDraftName(resolvedDisplayName);
    setBusy(false);
    setError(null);
    setNotice(null);
    setExportBusy(false);
    setExportError(null);
    setDeleteDialogOpen(false);
  }, [open, user?.uid]);

  useEffect(() => {
    return () => {
      if (exportAbortRef.current) {
        exportAbortRef.current.abort();
        exportAbortRef.current = null;
      }
      exportInFlightRef.current = false;
    };
  }, []);

  // Keep draft aligned if profile finishes syncing before user starts typing
  useEffect(() => {
    if (!open || busy) return;
    setDraftName((prev) => (prev === '' ? resolvedDisplayName : prev));
  }, [open, busy, resolvedDisplayName]);

  const anyOperationBusy = busy || exportBusy;

  useEffect(() => {
    if (!open || deleteDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !anyOperationBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, deleteDialogOpen, anyOperationBusy, onClose]);

  if (!open || !user) return null;

  const targetUid = user.uid;
  const sanitizedDraft = sanitizeAccountDisplayName(draftName);
  const hasChanges = sanitizedDraft !== sanitizeAccountDisplayName(resolvedDisplayName);
  const canResetToProvider =
    Boolean(onResetToProvider) &&
    displayNameSource === 'custom' &&
    Boolean(providerDisplayName) &&
    sanitizeAccountDisplayName(providerDisplayName) !== sanitizeAccountDisplayName(resolvedDisplayName);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onSaveDisplayName) {
      setError('Display name editing is currently unavailable.');
      return;
    }

    const validation = validateAccountDisplayName(draftName);
    if (!validation.valid) {
      soundFX.error();
      setNotice(null);
      setError(validation.error || 'Enter a valid display name.');
      return;
    }

    soundFX.click();
    const opId = ++opIdRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const savedName = await onSaveDisplayName(validation.value);
      if (opIdRef.current !== opId || activeUidRef.current !== targetUid) return;
      setDraftName(savedName);
      setNotice('Account display name updated.');
      soundFX.achievement();
    } catch (err) {
      if (opIdRef.current !== opId || activeUidRef.current !== targetUid) return;
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Unable to update account display name.');
    } finally {
      if (opIdRef.current === opId && activeUidRef.current === targetUid) {
        setBusy(false);
      }
    }
  };

  const handleResetToProvider = async () => {
    if (!onResetToProvider || !providerDisplayName) return;

    soundFX.click();
    const opId = ++opIdRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const restoredName = await onResetToProvider();
      if (opIdRef.current !== opId || activeUidRef.current !== targetUid) return;
      setDraftName(restoredName);
      setNotice(`Synced display name back to "${restoredName}".`);
      soundFX.achievement();
    } catch (err) {
      if (opIdRef.current !== opId || activeUidRef.current !== targetUid) return;
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Unable to sync provider display name.');
    } finally {
      if (opIdRef.current === opId && activeUidRef.current === targetUid) {
        setBusy(false);
      }
    }
  };

  const handleDownloadPersonalData = async () => {
    if (exportInFlightRef.current || busy) return;
    exportInFlightRef.current = true;
    soundFX.click();

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportBusy(true);
    setExportError(null);

    try {
      const resolveToken = getIdToken
        ? () => getIdToken()
        : () => user.getIdToken();
      await downloadPersonalDataExport({
        expectedUid: targetUid,
        getIdToken: resolveToken,
        isSessionActive: () => activeUidRef.current === targetUid,
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted || activeUidRef.current !== targetUid) return;
      soundFX.error();
      setExportError(
        err instanceof Error
          ? err.message
          : 'Unable to prepare your personal data export right now. Please try again.'
      );
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
      }
      exportInFlightRef.current = false;
      if (activeUidRef.current === targetUid) {
        setExportBusy(false);
      }
    }
  };

  const handleSignOut = async () => {
    soundFX.click();
    opIdRef.current += 1;
    if (exportAbortRef.current) {
      exportAbortRef.current.abort();
      exportAbortRef.current = null;
    }
    exportInFlightRef.current = false;
    onClose();
    await onSignOut();
  };

  return (
    <>
    <div
      className={`fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4${
        deleteDialogOpen ? ' pointer-events-none invisible' : ''
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-profile-modal-title"
      aria-hidden={deleteDialogOpen || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !anyOperationBusy && !deleteDialogOpen) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <UserCheck className="w-4 h-4" />
              <span>Operator Account</span>
            </div>
            <h2 id="account-profile-modal-title" className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Account Profile
            </h2>
          </div>
          <button
            type="button"
            disabled={anyOperationBusy}
            onClick={onClose}
            aria-label="Close account profile dialog"
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-0.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Signed-In Email
          </div>
          <div className="text-sm text-slate-800 dark:text-slate-200 truncate">
            {user.email || 'Authenticated account'}
          </div>
          {!user.emailVerified && (
            <p className="text-xs text-amber-700 dark:text-amber-300 pt-1">
              Verify your email to enable cross-device Firestore synchronization.
            </p>
          )}
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="account-display-name-input"
              className="text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              Account Display Name
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {sanitizedDraft.length}/{ACCOUNT_DISPLAY_NAME_MAX_LENGTH}
            </span>
          </div>

          <input
            id="account-display-name-input"
            type="text"
            value={draftName}
            disabled={anyOperationBusy}
            minLength={ACCOUNT_DISPLAY_NAME_MIN_LENGTH}
            maxLength={ACCOUNT_DISPLAY_NAME_MAX_LENGTH}
            onChange={(event) => {
              setDraftName(event.target.value);
              if (error) setError(null);
              if (notice) setNotice(null);
            }}
            placeholder="Enter your display name"
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-sky-500 focus:outline-none rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />

          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Shown in your account navigation bar and synced to this account only. Changing this does
            not alter your Campaign leaderboard callsign.
          </p>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/35 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={anyOperationBusy || !hasChanges}
              className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 rounded-lg transition-colors"
            >
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Display Name'
              )}
            </button>

            {canResetToProvider && providerDisplayName && (
              <button
                type="button"
                disabled={anyOperationBusy}
                onClick={() => void handleResetToProvider()}
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Use Profile Name
              </button>
            )}
          </div>
        </form>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800/90 px-3.5 py-3 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Shield className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              Campaign Leaderboard Callsign
            </span>
            <span className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate max-w-[160px]">
              {campaignCallsign.trim() || 'Not set'}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
            Your Campaign leaderboard callsign is managed separately in Campaign Mode and never
            overwrites your account display name.
          </p>
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800/90 px-3.5 py-3 space-y-2.5">
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Download a copy of your account information, saved progress, challenges, and AI Assistant conversations.
          </p>

          {exportError && (
            <div
              role="alert"
              data-testid="account-data-export-error"
              className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{exportError}</span>
            </div>
          )}

          <button
            type="button"
            data-testid="download-my-data-btn"
            disabled={anyOperationBusy}
            aria-busy={exportBusy}
            onClick={() => void handleDownloadPersonalData()}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors"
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
        </div>

        <div
          data-testid="account-delete-section"
          className="rounded-lg bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-900/60 px-3.5 py-3 space-y-2.5"
        >
          <div className="space-y-1">
            <h3 className="text-xs font-semibold text-rose-900 dark:text-rose-200">
              Delete Account
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Permanently delete your Breachroom account and associated data. This action cannot be
              undone.
            </p>
          </div>
          <button
            ref={deleteTriggerRef}
            type="button"
            data-testid="open-delete-account-btn"
            disabled={anyOperationBusy}
            onClick={() => {
              soundFX.click();
              setDeleteDialogOpen(true);
            }}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/60 disabled:opacity-50 disabled:cursor-not-allowed border border-rose-300 dark:border-rose-800/80 rounded-lg transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
            <span>Delete Account</span>
          </button>
        </div>

        {onOpenAdminActivity && (
          <button
            type="button"
            disabled={anyOperationBusy}
            onClick={() => {
              soundFX.click();
              onClose();
              onOpenAdminActivity();
            }}
            className="w-full min-h-[40px] flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold rounded-lg border border-sky-300/70 dark:border-sky-800/80 bg-sky-50 dark:bg-sky-950/30 hover:bg-sky-100 dark:hover:bg-sky-950/60 text-sky-900 dark:text-sky-200 transition-colors"
          >
            <span>Open Admin Activity</span>
            <span className="text-[11px] font-normal text-sky-700 dark:text-sky-400">
              Admin only
            </span>
          </button>
        )}

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={anyOperationBusy}
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:text-rose-800 dark:hover:text-rose-200 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
          <button
            type="button"
            disabled={anyOperationBusy}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>

    <DeleteAccountDialog
      open={deleteDialogOpen}
      user={user}
      getIdToken={getIdToken}
      getAuthSessionEpoch={getAuthSessionEpoch}
      exportBusy={exportBusy}
      exportError={exportError}
      onDownloadMyData={handleDownloadPersonalData}
      onOpenPrivacyPolicy={
        onOpenPrivacyPolicy
          ? () => {
              setDeleteDialogOpen(false);
              onClose();
              onOpenPrivacyPolicy();
            }
          : undefined
      }
      reauthenticateWithGoogle={reauthenticateWithGoogle}
      reauthenticateWithPassword={reauthenticateWithPassword}
      onAccountDeleted={
        onAccountDeleted
          ? async (deletedUid, epochAtStart) => {
              setDeleteDialogOpen(false);
              await onAccountDeleted(deletedUid, epochAtStart);
            }
          : undefined
      }
      onClose={() => {
        setDeleteDialogOpen(false);
        window.setTimeout(() => {
          deleteTriggerRef.current?.focus();
        }, 0);
      }}
    />
    </>
  );
}

