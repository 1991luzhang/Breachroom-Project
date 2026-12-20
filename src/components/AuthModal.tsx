import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Lock, Mail, Shield, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { soundFX } from '../utils/sound';

interface Props {
  open: boolean;
  onClose: () => void;
  initialMode?: 'signin' | 'register';
}

type AuthModalMode = 'signin' | 'register' | 'reset';

const EMAIL_FORMAT_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const PASSWORD_RESET_NEUTRAL_CONFIRMATION =
  'If an account exists for this email address, a password reset link will be sent.';

export function AuthModal({ open, onClose, initialMode = 'signin' }: Props) {
  const { signInWithGoogle, signInWithEmail, registerWithEmail, requestPasswordReset } = useAuth();
  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const submitInFlightRef = useRef(false);

  useEffect(() => {
    if (!open) {
      submitInFlightRef.current = false;
      setBusy(false);
      return;
    }
    submitInFlightRef.current = false;
    setMode(initialMode);
    setError(null);
    setNotice(null);
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !submitInFlightRef.current) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleClose = () => {
    if (busy || submitInFlightRef.current) return;
    onClose();
  };

  const handleGoogle = async () => {
    if (busy || submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    soundFX.click();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithGoogle();
      onClose();
    } catch (err) {
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      submitInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || submitInFlightRef.current) return;
    if (!email.trim() || password.length < 6) {
      soundFX.error();
      setError('Enter a valid email and a password with at least 6 characters.');
      return;
    }
    submitInFlightRef.current = true;
    soundFX.click();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'register') {
        await registerWithEmail(email, password);
        setNotice('Account created. A verification email has been sent—verify your inbox to enable cloud sync.');
      } else {
        await signInWithEmail(email, password);
        onClose();
      }
    } catch (err) {
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      submitInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || submitInFlightRef.current) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !EMAIL_FORMAT_PATTERN.test(trimmedEmail)) {
      soundFX.error();
      setNotice(null);
      setError('Enter a valid email address.');
      return;
    }

    if (!requestPasswordReset) {
      soundFX.error();
      setNotice(null);
      setError('Password recovery is currently unavailable. Please try again later.');
      return;
    }

    submitInFlightRef.current = true;
    soundFX.click();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await requestPasswordReset(trimmedEmail);
      setNotice(PASSWORD_RESET_NEUTRAL_CONFIRMATION);
    } catch (err) {
      soundFX.error();
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to send a password reset link right now. Please try again.'
      );
    } finally {
      submitInFlightRef.current = false;
      setBusy(false);
    }
  };

  const openPasswordRecovery = () => {
    if (busy || submitInFlightRef.current) return;
    soundFX.click();
    setMode('reset');
    setError(null);
    setNotice(null);
  };

  const returnToSignIn = () => {
    if (busy || submitInFlightRef.current) return;
    soundFX.click();
    setMode('signin');
    setError(null);
    setNotice(null);
  };

  const modalTitle =
    mode === 'reset'
      ? 'Reset Your Password'
      : mode === 'signin'
        ? 'Sign In to Sync & Verify'
        : 'Create Operator Account';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy && !submitInFlightRef.current) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5 shadow-2xl my-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-700 dark:text-sky-400">
              <Shield className="w-4 h-4 shrink-0" />
              <span>Breachroom Operator Account</span>
            </div>
            <h2 id="auth-modal-title" className="text-xl font-bold text-slate-900 dark:text-slate-100">
              {modalTitle}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleClose}
            aria-label="Close sign in dialog"
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'reset' ? (
          <>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Enter your account email address and we will send a secure password reset link. Your saved challenges, scores, and progress remain intact.
            </p>

            <form onSubmit={handlePasswordResetSubmit} noValidate className="space-y-4">
              <div className="space-y-1">
                <label
                  htmlFor="auth-reset-email"
                  className="text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  Email Address
                </label>
                <input
                  id="auth-reset-email"
                  type="email"
                  autoComplete="email"
                  disabled={busy}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="analyst@company.com"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  data-testid="auth-modal-error"
                  className="flex items-start gap-2 p-3 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-xs"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {notice && (
                <div
                  role="status"
                  data-testid="auth-reset-confirmation"
                  className="flex items-start gap-2 p-3 rounded-lg border bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 text-xs"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="auth-send-reset-btn"
                  className="w-full py-2.5 px-4 text-sm font-semibold bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-800 dark:border-slate-700 text-white dark:text-slate-100 rounded-lg transition-colors"
                >
                  {busy ? 'Sending reset link...' : 'Send reset link'}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={returnToSignIn}
                  data-testid="auth-back-to-signin-btn"
                  className="w-full py-2 px-4 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to sign in</span>
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Signed-in accounts unlock Dynamic Challenges, higher daily/monthly quotas, cross-device progress sync, and verified Global Leaderboard rankings.
            </p>

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors"
            >
              Continue with Google
            </button>

            <div className="relative flex items-center justify-center">
              <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
              <span className="bg-white dark:bg-slate-900 px-3 text-xs text-slate-500 shrink-0">or email</span>
              <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMode('signin');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-1.5 font-medium rounded-md transition-colors ${
                  mode === 'signin'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs dark:shadow-none'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-1.5 font-medium rounded-md transition-colors ${
                  mode === 'register'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs dark:shadow-none'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Register
              </button>
            </div>

            <form onSubmit={handleEmailSubmit} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="auth-email" className="text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  disabled={busy}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="analyst@company.com"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="auth-password" className="text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  disabled={busy}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60"
                />
                {mode === 'signin' && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={openPasswordRecovery}
                      data-testid="auth-forgot-password-btn"
                      className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 hover:underline disabled:opacity-50 transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  data-testid="auth-modal-error"
                  className="flex items-start gap-2 p-3 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-xs"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {notice && (
                <div
                  role="status"
                  className="flex items-start gap-2 p-3 rounded-lg border bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 text-xs"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-800 dark:border-slate-700 text-white dark:text-slate-100 rounded-lg transition-colors"
              >
                {busy ? 'Please wait...' : mode === 'signin' ? 'Sign In with Email' : 'Create Account'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
