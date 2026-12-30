import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User as SupabaseUser } from '@supabase/supabase-js';
import { supabase } from '../services/supabase';
import { api } from '../services/api';
import type { UserProfile } from '../types/finance';

interface AuthContextValue {
  session: Session | null;
  authUser: SupabaseUser | null;
  profile: UserProfile | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  authError: string | null;
  clearAuthError: () => void;
  dataVersion: number;
  bumpDataVersion: () => void;
  refreshProfile: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
  ) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  requestPasswordReset: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function parseRecoveryErrorFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = (window.location.hash || '').replace(/^#/, '');
  const search = (window.location.search || '').replace(/^\?/, '');
  const hashParams = new URLSearchParams(hash);
  const searchParams = new URLSearchParams(search);
  const errCode = hashParams.get('error_code') || searchParams.get('error_code');
  const errDesc = hashParams.get('error_description') || searchParams.get('error_description');
  const err = hashParams.get('error') || searchParams.get('error');
  if (!err && !errCode && !errDesc) return null;
  if (errCode === 'otp_expired') {
    return 'This reset link has expired or was already used (some email apps pre-open links). Please request a new reset link.';
  }
  return (errDesc || err || 'Invalid or expired authentication link.').replace(/\+/g, ' ');
}

function urlLooksLikeRecovery(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname || '';
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  // Don't treat an explicit error redirect as a valid recovery session
  if (hash.includes('error=') || search.includes('error=')) return false;
  return (
    path === '/reset-password' ||
    hash.includes('type=recovery') ||
    search.includes('type=recovery')
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(parseRecoveryErrorFromUrl);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(urlLooksLikeRecovery);
  const [dataVersion, setDataVersion] = useState(0);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const p = await api.getProfile();
      setProfile(p);
    } catch {
      // Backend might be offline temporarily; keep auth session alive
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const searchParams = new URLSearchParams(window.location.search);
    const pkceCode = searchParams.get('code');

    const init = async () => {
      if (pkceCode) {
        const { error } = await supabase.auth.exchangeCodeForSession(pkceCode);
        if (error && mounted) {
          setAuthError(
            'This reset link has expired or could not be verified in this browser. Please request a new reset link.',
          );
          setIsPasswordRecovery(false);
        }
      }
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      setSession(data.session);
      if (data.session) {
        api
          .getProfile()
          .then((p) => mounted && setProfile(p))
          .catch(() => undefined)
          .finally(() => mounted && setLoading(false));
      } else {
        setLoading(false);
      }
    };

    init();

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setAuthError(null);
        setIsPasswordRecovery(true);
      }
      setSession(nextSession);
      if (nextSession) {
        api
          .getProfile()
          .then((p) => mounted && setProfile(p))
          .catch(() => undefined);
      } else {
        setProfile(null);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? error.message : null };
  };

  const signUp = async (email: string, password: string, fullName: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName } },
    });
    if (error) return { error: error.message, needsConfirmation: false };
    return { error: null, needsConfirmation: !data.session };
  };

  const requestPasswordReset = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error: error ? error.message : null };
  };

  const updatePassword = async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { error: error.message };
    setIsPasswordRecovery(false);
    setAuthError(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, document.title, '/');
    }
    return { error: null };
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setIsPasswordRecovery(false);
    setAuthError(null);
    setProfile(null);
    if (typeof window !== 'undefined' && window.location.pathname === '/reset-password') {
      window.history.replaceState({}, document.title, '/');
    }
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        authUser: session?.user ?? null,
        profile,
        loading,
        isPasswordRecovery,
        authError,
        clearAuthError,
        dataVersion,
        bumpDataVersion,
        refreshProfile,
        signIn,
        signUp,
        requestPasswordReset,
        updatePassword,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
