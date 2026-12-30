import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatMonthLabel, shiftMonth } from '../utils/format';

interface MonthPickerProps {
  month: string;
  onChange: (next: string) => void;
}

export function MonthPicker({ month, onChange }: MonthPickerProps) {
  return (
    <div className="pw-glass-pill inline-flex items-center gap-1 rounded-full p-1">
      <button
        type="button"
        onClick={() => onChange(shiftMonth(month, -1))}
        className="rounded-full p-1.5 text-sage-500 hover:bg-white/50 hover:text-slate-900 dark:text-sage-400 dark:hover:bg-white/10 dark:hover:text-mint-300 transition-colors"
        aria-label="Previous month"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="min-w-[126px] text-center text-xs font-bold tracking-wide">
        {formatMonthLabel(month)}
      </span>
      <button
        type="button"
        onClick={() => onChange(shiftMonth(month, 1))}
        className="rounded-full p-1.5 text-sage-500 hover:bg-white/50 hover:text-slate-900 dark:text-sage-400 dark:hover:bg-white/10 dark:hover:text-mint-300 transition-colors"
        aria-label="Next month"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}
