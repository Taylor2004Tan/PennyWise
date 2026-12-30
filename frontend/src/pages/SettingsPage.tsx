import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sun, Moon, LogOut, Save, Loader2, ChevronLeft } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';

export function SettingsPage() {
  const navigate = useNavigate();
  const { profile, authUser, refreshProfile, bumpDataVersion, signOut } = useAuth();
  const { theme, setTheme } = useTheme();
  const { showToast } = useToast();

  const [fullName, setFullName] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0.00');
  const [monthlySalary, setMonthlySalary] = useState('0.00');
  const [salaryDay, setSalaryDay] = useState('1');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setOpeningBalance(profile.opening_balance);
      setMonthlySalary(profile.default_monthly_salary);
      setSalaryDay(profile.salary_day ? String(profile.salary_day) : '1');
    }
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateProfile({
        full_name: fullName.trim() || null,
        opening_balance: Number(openingBalance || '0').toFixed(2),
        default_monthly_salary: Number(monthlySalary || '0').toFixed(2),
        salary_day: salaryDay ? Number(salaryDay) : null,
        theme,
      });
      await refreshProfile();
      bumpDataVersion();
      showToast('Profile & preferences saved!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const displayName = fullName || profile?.full_name || authUser?.email?.split('@')[0] || 'P';

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('/account')}
          className="pw-glass-pill flex h-10 w-10 items-center justify-center rounded-full"
          aria-label="Back to Account"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Edit Profile</h2>
          <p className="text-xs text-sage-500 dark:text-sage-400">
            {authUser?.email} • INR (₹) • Asia/Kolkata
          </p>
        </div>
      </div>

      {/* Centered Avatar Glass Header (matching layout reference Edit Profile) */}
      <div className="pw-glass-strong flex flex-col items-center gap-2 p-6 text-center text-white">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-obsidian-950/75 text-3xl font-extrabold text-mint-300 ring-2 ring-mint-400/60 pw-glow-ring">
          {displayName.slice(0, 1).toUpperCase()}
        </div>
        <p className="mt-1 text-base font-extrabold">{displayName}</p>
        <p className="text-xs text-sage-400">{authUser?.email}</p>
      </div>

      <form onSubmit={handleSave} className="pw-card space-y-5 p-5 sm:p-6">
        <h3 className="text-sm font-bold">Profile &amp; Financial Defaults</h3>
        <div>
          <label className="pw-label">Full Name</label>
          <input className="pw-input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="pw-label">Opening Balance (₹)</label>
            <input
              type="number"
              step="0.01"
              className="pw-input tabular-nums"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
            />
            <p className="mt-1 text-[11px] text-sage-500 dark:text-sage-400">
              Starting cash before your first PennyWise transaction.
            </p>
          </div>
          <div>
            <label className="pw-label">Default Monthly Salary (₹)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="pw-input tabular-nums"
              value={monthlySalary}
              onChange={(e) => setMonthlySalary(e.target.value)}
            />
          </div>
        </div>

        <div className="max-w-[180px]">
          <label className="pw-label">Salary Credit Day (1–31)</label>
          <input
            type="number"
            min="1"
            max="31"
            className="pw-input"
            value={salaryDay}
            onChange={(e) => setSalaryDay(e.target.value)}
          />
        </div>

        <button type="submit" disabled={saving} className="pw-btn-primary w-full py-3 sm:w-auto">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Preferences
        </button>
      </form>

      <div className="pw-card flex items-center justify-between gap-3 p-5">
        <div>
          <h3 className="text-sm font-bold">Appearance</h3>
          <p className="text-xs text-sage-500 dark:text-sage-400">
            {theme === 'dark' ? 'Obsidian-emerald dark glass' : 'Soft sage frosted light glass'}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`pw-btn-secondary py-2 text-xs ${theme === 'dark' ? 'border-mint-400 text-mint-400' : ''}`}
          >
            <Moon className="h-3.5 w-3.5" /> Dark
          </button>
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`pw-btn-secondary py-2 text-xs ${theme === 'light' ? 'border-mint-400 text-emerald-700' : ''}`}
          >
            <Sun className="h-3.5 w-3.5" /> Light
          </button>
        </div>
      </div>

      <div className="pw-card flex items-center justify-between gap-3 p-5">
        <div>
          <h3 className="text-sm font-bold">Session</h3>
          <p className="text-xs text-sage-500 dark:text-sage-400">Sign out of PennyWise on this device.</p>
        </div>
        <button type="button" onClick={signOut} className="pw-btn-danger py-2 text-xs">
          <LogOut className="h-3.5 w-3.5" /> Sign Out
        </button>
      </div>
    </div>
  );
}
