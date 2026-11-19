import { X } from 'lucide-react';
import type { ToastItem } from '../types/git';

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  const variantClasses: Record<ToastItem['variant'], string> = {
    info: 'border-slate-700 bg-slate-900 text-slate-200',
    success: 'border-emerald-700/70 bg-slate-900 text-emerald-300',
    warning: 'border-amber-700/70 bg-slate-900 text-amber-300',
    error: 'border-rose-700/70 bg-slate-900 text-rose-300',
  };

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`pointer-events-auto border rounded-xl px-4 py-3 shadow-lg flex items-start justify-between gap-3 text-xs leading-relaxed ${variantClasses[toast.variant]}`}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="text-slate-400 hover:text-white shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
