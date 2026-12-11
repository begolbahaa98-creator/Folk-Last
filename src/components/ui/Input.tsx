import { forwardRef, useId } from 'react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leadingIcon?: ReactNode;
  trailingElement?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, helperText, error, leadingIcon, trailingElement, id, className, ...rest },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;

  return (
    <div className="flex w-full flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="text-sm font-semibold text-[var(--text-primary)]">
          {label}
        </label>
      )}
      <div
        className={cn(
          'flex min-h-[44px] items-center gap-2.5 rounded-[var(--radius-md)] border bg-[var(--surface-card-alt)] px-3.5 text-[var(--text-primary)]',
          'transition-[border-color,box-shadow,background-color] duration-[var(--duration-fast)]',
          error
            ? 'border-[var(--color-danger)] ring-1 ring-[var(--color-danger)]'
            : 'border-[var(--border-wood-hairline)] focus-within:border-[var(--color-brass)] focus-within:ring-2 focus-within:ring-[var(--color-brass-soft)]',
        )}
      >
        {leadingIcon && (
          <span className="inline-flex shrink-0 items-center text-[var(--text-accent-mid)]">
            {leadingIcon}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={error || helperText ? messageId : undefined}
          className={cn(
            'w-full bg-transparent py-2 text-sm sm:text-base text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/75 focus:outline-none',
            className,
          )}
          {...rest}
        />
        {trailingElement && (
          <span className="inline-flex shrink-0 items-center">{trailingElement}</span>
        )}
      </div>
      {(error || helperText) && (
        <p
          id={messageId}
          className={cn(
            'text-xs font-medium',
            error ? 'text-[var(--color-danger)]' : 'text-[var(--text-secondary)]',
          )}
        >
          {error ?? helperText}
        </p>
      )}
    </div>
  );
});
