import { AnimatePresence, motion } from 'framer-motion';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { modalBackdropVariants, modalPanelVariants } from '../../lib/motion';
import { CloseIcon } from '../icons';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ark-modal-title"
          className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-4"
        >
          <motion.div
            variants={modalBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={onClose}
            className="fixed inset-0 bg-[var(--surface-modal-backdrop)] backdrop-blur-[2px]"
          />

          <motion.div
            variants={modalPanelVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn(
              'surface-cream-card relative z-10 w-full max-w-lg rounded-[var(--radius-xl)] p-6 shadow-[var(--shadow-elevated)]',
              className,
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-wood-hairline)] pb-4">
              <div className="space-y-1">
                <h2
                  id="ark-modal-title"
                  className="font-display text-xl font-bold text-[var(--text-primary)]"
                >
                  {title}
                </h2>
                {description && (
                  <p className="text-sm text-[var(--text-secondary)]">{description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق النافذة"
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-cream-muted)]"
              >
                <CloseIcon size={18} />
              </button>
            </div>

            <div className="py-5 text-sm sm:text-base text-[var(--text-primary)]">{children}</div>

            {footer && (
              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border-wood-hairline)] pt-4">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
