import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type BadgeTone = 'neutral' | 'brass' | 'success' | 'warning' | 'danger' | 'wood';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  icon?: ReactNode;
  children: ReactNode;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral:
    'bg-[var(--surface-cream-muted)]/75 text-[var(--text-primary)] border-[var(--border-wood-hairline)]',
  brass: 'bg-[var(--color-brass-soft)] text-[var(--text-accent-wood)] border-[var(--border-brass)]',
  success: 'bg-[var(--color-success-bg)] text-[var(--color-success)] border-[rgba(43,107,82,0.34)]',
  warning:
    'bg-[var(--color-warning-bg)] text-[var(--color-warning)] border-[rgba(201,154,62,0.38)]',
  danger: 'bg-[var(--color-danger-bg)] text-[var(--color-danger)] border-[rgba(148,50,43,0.38)]',
  wood: 'bg-[var(--color-wood-dark)] text-[var(--color-cream)] border-[var(--border-cream-hairline)]',
};

export function Badge({ tone = 'neutral', icon, children, className, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums',
        toneClasses[tone],
        className,
      )}
      {...rest}
    >
      {icon && <span className="inline-flex shrink-0 items-center">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}
