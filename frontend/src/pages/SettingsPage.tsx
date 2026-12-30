import React, { useEffect, useState } from 'react';
import { Sun, Moon, LogOut, Save, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';

export function SettingsPage() {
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

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight">Settings</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Account: {authUser?.email} • INR (₹) • Asia/Kolkata
        </p>
      </div>

      <form onSubmit={handleSave} className="pw-card space-y-5 p-5 sm:p-6">
        <h3 className="text-sm font-bold">Profile & Financial Defaults</h3>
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
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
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

        <button type="submit" disabled={saving} className="pw-btn-primary">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Preferences
        </button>
      </form>

      <div className="pw-card flex items-center justify-between p-5">
        <div>
          <h3 className="text-sm font-bold">Appearance</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Currently using {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`pw-btn-secondary py-2 text-xs ${theme === 'dark' ? 'border-emerald-500 text-emerald-500' : ''}`}
          >
            <Moon className="h-3.5 w-3.5" /> Dark
          </button>
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`pw-btn-secondary py-2 text-xs ${theme === 'light' ? 'border-emerald-500 text-emerald-500' : ''}`}
          >
            <Sun className="h-3.5 w-3.5" /> Light
          </button>
        </div>
      </div>

      <div className="pw-card flex items-center justify-between p-5">
        <div>
          <h3 className="text-sm font-bold">Session</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Sign out of PennyWise on this device.</p>
        </div>
        <button type="button" onClick={signOut} className="pw-btn-danger py-2 text-xs">
          <LogOut className="h-3.5 w-3.5" /> Sign Out
        </button>
      </div>
    </div>
  );
}
