import React from 'react';
import { Loader2 } from 'lucide-react';

export function LoadingSpinner({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-sage-500 dark:text-sage-400">
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-mint-400/25 bg-mint-400/10 pw-glow-ring">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600 dark:text-mint-400" />
      </div>
      <p className="text-xs font-semibold tracking-wide">{label}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[22px] border border-dashed border-emerald-900/20 bg-white/30 px-6 py-11 text-center dark:border-mint-300/20 dark:bg-obsidian-950/35">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-mint-400/20 bg-mint-400/10 text-emerald-600 dark:text-mint-400">
        {icon}
      </div>
      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-xs text-xs text-sage-500 dark:text-sage-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
