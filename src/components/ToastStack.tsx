import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import type { ToastMessage } from '../types/project';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0 pointer-events-none"
    >
      {toasts.map((toast) => {
        const icon =
          toast.variant === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0 mt-0.5" />
          ) : toast.variant === 'warning' || toast.variant === 'error' ? (
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                toast.variant === 'error' ? 'text-[#F43F5E]' : 'text-[#F59E0B]'
              }`}
            />
          ) : (
            <Info className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
          );

        return (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto flex items-start gap-3 rounded-lg border border-[#343946] bg-[#1A1D23] px-4 py-3 text-sm text-[#F4F4F5] shadow-lg shadow-black/40"
          >
            {icon}
            <div className="min-w-0 flex-1">
              <p className="font-medium leading-snug text-[#F4F4F5]">{toast.title}</p>
              {toast.description ? (
                <p className="mt-0.5 text-xs leading-relaxed text-[#A1A1AA]">{toast.description}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="rounded p-1 text-[#71717A] transition-colors hover:bg-[#262A33] hover:text-[#F4F4F5]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
