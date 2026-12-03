import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One titled card in a settings page. */
export function SettingsCard({ title, description, children, aside, tone, id }: { title: string; description?: ReactNode; children?: ReactNode; aside?: ReactNode; tone?: 'danger'; id?: string }) {
  const headingId = id ?? `s-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <section aria-labelledby={headingId} className={cn('rounded-lg border bg-surface p-5 shadow-sm', tone === 'danger' ? 'border-danger/40' : 'border-border')}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className={cn('text-lg font-semibold', tone === 'danger' ? 'text-danger-text' : 'text-primary')}>
            {title}
          </h2>
          {description && <p className="mt-1 text-sm text-secondary">{description}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A label/description on the left, a control on the right; stacks on narrow screens. */
export function SettingRow({ label, description, children, htmlFor }: { label: ReactNode; description?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-medium text-primary">
            {label}
          </label>
        ) : (
          <div className="font-medium text-primary">{label}</div>
        )}
        {description && <p className="text-sm text-secondary">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
