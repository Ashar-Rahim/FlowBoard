import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  /** Primary call to action, usually a <Button>. */
  action?: ReactNode;
  secondaryAction?: ReactNode;
  size?: 'sm' | 'md';
  /** Dashed outline, for empty regions inside a page (e.g. an empty column). */
  bordered?: boolean;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  size = 'md',
  bordered,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'md' ? 'gap-4 px-6 py-12' : 'gap-3 px-4 py-6',
        bordered && 'rounded-lg border border-dashed border-border-strong',
        className,
      )}
    >
      <div
        className={cn(
          'grid place-items-center rounded-lg border border-border bg-surface text-muted shadow-sm',
          size === 'md' ? 'size-12' : 'size-9',
        )}
      >
        <Icon className={size === 'md' ? 'size-5' : 'size-4'} aria-hidden />
      </div>
      <div className="flex max-w-sm flex-col gap-1">
        <h3 className={cn('font-semibold text-primary', size === 'md' ? 'text-lg' : 'text-base')}>{title}</h3>
        {description && <p className="text-base text-secondary">{description}</p>}
      </div>
      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
