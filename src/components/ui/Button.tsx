import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  loading?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--color-brass)] text-[var(--text-on-brass)] border border-[rgba(107,52,28,0.32)] shadow-[var(--shadow-brass)] hover:bg-[var(--color-brass-hover)] active:translate-y-[1px]',
  secondary:
    'bg-[var(--color-wood-dark)] text-[var(--color-cream)] border border-[var(--border-cream-hairline)] shadow-[var(--shadow-wood)] hover:bg-[var(--color-wood-mid)] active:translate-y-[1px]',
  outline:
    'bg-[var(--surface-card-alt)] text-[var(--text-accent-wood)] border border-[var(--border-wood-hairline)] hover:bg-[var(--surface-cream-muted)] active:translate-y-[1px]',
  ghost:
    'bg-transparent text-[var(--text-primary)] border border-transparent hover:bg-[var(--surface-ghost-hover)] active:translate-y-[1px]',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] px-4 py-2 text-sm gap-1.5',
  md: 'min-h-[44px] px-5 py-2.5 text-sm sm:text-base gap-2',
  lg: 'min-h-[48px] px-7 py-3 text-base gap-2.5',
};

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={cn(
        'inline-flex items-center justify-center rounded-[var(--radius-md)] font-semibold whitespace-nowrap shrink-0 cursor-pointer select-none',
        'transition-[background-color,transform,box-shadow,opacity,color] duration-[var(--duration-fast)] ease-[var(--ease-ark)]',
        'disabled:cursor-not-allowed disabled:opacity-55 disabled:transform-none',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...rest}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : (
        icon && <span className="inline-flex shrink-0 items-center">{icon}</span>
      )}
      <span>{children}</span>
    </button>
  );
}
