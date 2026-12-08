import { formatDistanceToNowStrict } from 'date-fns';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** A section's card: heading, optional actions, body. */
export function AdminCard({ title, description, actions, children, tone, className }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; tone?: 'danger'; className?: string }) {
  return (
    <section className={cn('rounded-lg border bg-surface shadow-sm', tone === 'danger' ? 'border-danger/40' : 'border-border', className)}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className={cn('text-base font-semibold', tone === 'danger' ? 'text-danger-text' : 'text-primary')}>{title}</h2>
          {description && <p className="text-sm text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A native select in the app's field style (accessible and mobile friendly). */
export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-8 rounded-md border border-border-strong bg-surface px-2 text-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
        className,
      )}
      {...props}
    />
  );
}

export const ago = (iso: string | null | undefined, never = 'Never') => (iso ? `${formatDistanceToNowStrict(new Date(iso))} ago` : never);

/** Table header cell / cell styles shared by the admin tables. */
export const th = 'px-4 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted';
export const td = 'px-4 py-3 align-middle text-sm';
