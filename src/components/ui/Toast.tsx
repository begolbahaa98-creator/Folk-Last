import { AnimatePresence, motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { ARK_EASE } from '../../lib/motion';
import { CheckIcon, CloseIcon } from '../icons';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  tone?: ToastTone;
  icon?: ReactNode;
}

interface ToastProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

const toneBorders: Record<ToastTone, string> = {
  info: 'border-[var(--border-brass)]',
  success: 'border-[rgba(43,107,82,0.45)]',
  warning: 'border-[rgba(201,154,62,0.5)]',
  danger: 'border-[rgba(148,50,43,0.48)]',
};

const toneAccentIcon: Record<ToastTone, string> = {
  info: 'bg-[var(--color-brass-soft)] text-[var(--color-brass)]',
  success: 'bg-[var(--color-success-bg)] text-[var(--color-success)]',
  warning: 'bg-[var(--color-warning-bg)] text-[var(--color-warning)]',
  danger: 'bg-[var(--color-danger-bg)] text-[var(--color-danger)]',
};

export function Toast({ toast, onDismiss }: ToastProps) {
  const tone = toast.tone ?? 'info';

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.2, ease: ARK_EASE }}
      role="status"
      aria-live="polite"
      className={cn(
        'surface-cream-card flex w-full max-w-sm items-start gap-3 rounded-[var(--radius-lg)] border p-4 shadow-[var(--shadow-elevated)]',
        toneBorders[tone],
      )}
    >
      <span
        className={cn(
          'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)]',
          toneAccentIcon[tone],
        )}
      >
        {toast.icon ?? <CheckIcon size={17} />}
      </span>

      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-bold text-[var(--text-primary)]">{toast.title}</p>
        {toast.message && (
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{toast.message}</p>
        )}
      </div>

      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="إخفاء التنبيه"
        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-cream-muted)] hover:text-[var(--text-primary)]"
      >
        <CloseIcon size={16} />
      </button>
    </motion.div>
  );
}

interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  return (
    <div
      aria-label="التنبيهات"
      className="pointer-events-none fixed bottom-[calc(var(--verse-bar-height)+1rem)] left-4 right-4 z-[var(--z-toast)] flex flex-col items-end gap-2.5 sm:left-6 sm:right-auto"
    >
      <AnimatePresence mode="popLayout">
        {toasts.map((item) => (
          <div key={item.id} className="pointer-events-auto w-full sm:w-auto">
            <Toast toast={item} onDismiss={onDismiss} />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}
