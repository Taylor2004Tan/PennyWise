import React, { useEffect, useState } from 'react';
import { ShieldCheck, AlertTriangle, Loader2, ArrowLeft, KeyRound, MailCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { isSupabaseConfigured } from '../services/supabase';
import { BrandLogo } from '../components/BrandLogo';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';

export function AuthPage() {
  const {
    session,
    signIn,
    signUp,
    requestPasswordReset,
    updatePassword,
    signOut,
    isPasswordRecovery,
    authError,
    clearAuthError,
  } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState<AuthMode>(
    isPasswordRecovery && session ? 'reset' : authError ? 'forgot' : 'signin',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(authError);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (authError) {
      setError(authError);
      setMode('forgot');
    } else if (isPasswordRecovery && session) {
      setMode('reset');
      setError(null);
      setInfo(null);
    } else if (isPasswordRecovery && !session) {
      setMode('forgot');
      setError(
        'This reset link has expired or did not include a valid session. Please request a fresh reset link below.',
      );
    }
  }, [isPasswordRecovery, session, authError]);

  const switchMode = (next: AuthMode) => {
    clearAuthError();
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (mode === 'forgot') {
      if (!email.trim()) {
        setError('Enter your registered email address.');
        return;
      }
      setBusy(true);
      try {
        const res = await requestPasswordReset(email.trim());
        if (res.error) {
          setError(res.error);
        } else {
          setInfo(
            'Password reset link sent! Check your email inbox (and spam folder) and click the link to set a new password.',
          );
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === 'reset') {
      if (password.length < 6) {
        setError('Your new password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setBusy(true);
      try {
        const res = await updatePassword(password);
        if (res.error) {
          setError(res.error);
        } else {
          setPassword('');
          setConfirmPassword('');
          showToast('Password updated! You are now signed in.');
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!email.trim() || password.length < 6) {
      setError('Enter a valid email and a password of at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        const res = await signIn(email.trim(), password);
        if (res.error) setError(res.error);
      } else {
        const res = await signUp(email.trim(), password, fullName.trim());
        if (res.error) {
          setError(res.error);
        } else if (res.needsConfirmation) {
          setInfo(
            'Account created! Please check your email inbox and click the confirmation link before signing in.',
          );
          setMode('signin');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <BrandLogo size="lg" className="mb-4" />
          <h1 className="text-3xl font-extrabold tracking-tight">PennyWise</h1>
          <p className="mt-1.5 text-sm text-sage-500 dark:text-sage-400">
            Your money. Your habits. Your control.
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="mb-5 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 backdrop-blur-md dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-bold">Supabase environment variables missing</p>
              <p className="mt-1 opacity-90">
                Copy <code>frontend/.env.example</code> to <code>frontend/.env</code> and add your{' '}
                <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then restart
                the Vite dev server.
              </p>
            </div>
          </div>
        )}

        <div className="pw-card p-6 sm:p-8">
          {(mode === 'signin' || mode === 'signup') && (
            <div className="pw-glass-pill mb-6 grid grid-cols-2 rounded-full p-1">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className={`rounded-full py-2 text-sm font-bold transition-all ${
                  mode === 'signin'
                    ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                    : 'text-sage-500 dark:text-sage-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`rounded-full py-2 text-sm font-bold transition-all ${
                  mode === 'signup'
                    ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                    : 'text-sage-500 dark:text-sage-400'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {mode === 'forgot' && (
            <div className="mb-5 space-y-1.5">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-mint-500 hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
              </button>
              <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
                <MailCheck className="h-5 w-5 text-mint-400" />
                Reset Password
              </h2>
              <p className="text-xs text-sage-500 dark:text-sage-400">
                Enter your account email and we&apos;ll send you a secure reset link via Supabase Auth.
              </p>
            </div>
          )}

          {mode === 'reset' && (
            <div className="mb-5 space-y-1.5">
              <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
                <KeyRound className="h-5 w-5 text-mint-400" />
                Set New Password
              </h2>
              <p className="text-xs text-sage-500 dark:text-sage-400">
                Choose a new password (at least 6 characters) to regain access to your account.
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="pw-label">Full Name</label>
                <input
                  type="text"
                  className="pw-input"
                  placeholder="Your name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
            )}

            {mode !== 'reset' && (
              <div>
                <label className="pw-label">Email</label>
                <input
                  type="email"
                  className="pw-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
            )}

            {(mode === 'signin' || mode === 'signup' || mode === 'reset') && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="pw-label mb-0">
                    {mode === 'reset' ? 'New Password' : 'Password'}
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] font-semibold text-emerald-600 hover:underline dark:text-mint-400"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  className="pw-input"
                  placeholder="Minimum 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                />
              </div>
            )}

            {mode === 'reset' && (
              <div>
                <label className="pw-label">Confirm New Password</label>
                <input
                  type="password"
                  className="pw-input"
                  placeholder="Re-enter your new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                />
              </div>
            )}

            {error && (
              <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
                {error}
              </p>
            )}
            {info && (
              <p className="rounded-xl border border-mint-400/30 bg-mint-400/10 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-mint-300">
                {info}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || !isSupabaseConfigured}
              className="pw-btn-primary w-full py-3"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === 'signin' && 'Sign In to PennyWise'}
              {mode === 'signup' && 'Create My Account'}
              {mode === 'forgot' && 'Send Reset Link'}
              {mode === 'reset' && 'Update Password'}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  switchMode('signin');
                }}
                className="pw-btn-secondary w-full py-2.5 text-xs"
              >
                Cancel &amp; Back to Sign In
              </button>
            )}
          </form>

          <div className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-sage-500 dark:text-sage-400">
            <ShieldCheck className="h-3.5 w-3.5 text-mint-500" />
            Protected by Supabase Auth &amp; Row Level Security
          </div>
        </div>
      </div>
    </div>
  );
}
