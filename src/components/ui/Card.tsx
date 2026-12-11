import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type CardVariant = 'cream' | 'wood';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  interactive?: boolean;
  padding?: 'default' | 'none';
  children: ReactNode;
}

export function Card({
  variant = 'cream',
  interactive = false,
  padding = 'default',
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        'rounded-[var(--radius-lg)]',
        padding === 'default' && 'p-5 sm:p-6',
        variant === 'cream'
          ? 'surface-cream-card text-[var(--text-primary)]'
          : 'surface-wood-panel',
        interactive &&
          'transition-[transform,box-shadow] duration-[var(--duration-normal)] ease-[var(--ease-ark)] hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}
