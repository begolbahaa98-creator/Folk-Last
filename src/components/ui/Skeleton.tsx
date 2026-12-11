import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'text' | 'rect' | 'circle';
}

export function Skeleton({ variant = 'rect', className, ...rest }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative overflow-hidden bg-[var(--surface-skeleton)]',
        variant === 'text' && 'h-4 w-full rounded-[var(--radius-xs)]',
        variant === 'rect' && 'h-24 w-full rounded-[var(--radius-md)]',
        variant === 'circle' && 'h-12 w-12 rounded-full',
        className,
      )}
      {...rest}
    >
      <div
        className="animate-ark-shimmer absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, var(--surface-skeleton-sheen) 50%, transparent 100%)',
        }}
      />
    </div>
  );
}
