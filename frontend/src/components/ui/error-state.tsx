import { AlertTriangle, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

interface ErrorStateProps {
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  /** Technical detail (error message, request id) shown in a collapsible block. */
  details?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  description = 'We couldn’t load this. Check your connection and try again.',
  onRetry,
  retrying,
  details,
  size = 'md',
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'md' ? 'gap-4 px-6 py-12' : 'gap-3 px-4 py-6',
        className,
      )}
    >
      <div className={cn('grid place-items-center rounded-lg bg-danger-subtle text-danger-text', size === 'md' ? 'size-12' : 'size-9')}>
        <AlertTriangle className={size === 'md' ? 'size-5' : 'size-4'} aria-hidden />
      </div>
      <div className="flex max-w-sm flex-col gap-1">
        <h3 className={cn('font-semibold text-primary', size === 'md' ? 'text-lg' : 'text-base')}>{title}</h3>
        {description && <p className="text-base text-secondary">{description}</p>}
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} loading={retrying}>
          <RotateCw />
          Try again
        </Button>
      )}
      {details && (
        <details className="w-full max-w-sm text-left">
          <summary className="cursor-pointer rounded-sm text-center text-sm text-muted hover:text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Technical details
          </summary>
          <pre className="mt-2 overflow-x-auto rounded-md bg-surface-sunken p-3 font-mono text-xs text-secondary">
            {details}
          </pre>
        </details>
      )}
    </div>
  );
}
