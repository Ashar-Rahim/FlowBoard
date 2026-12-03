import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Section({ id, title, description, children }: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20 border-b border-border py-10 last:border-0">
      <header className="mb-6 flex flex-col gap-1">
        <h2 className="text-2xl font-semibold text-primary">{title}</h2>
        {description && <p className="max-w-2xl text-base text-secondary">{description}</p>}
      </header>
      <div className="flex flex-col gap-6">{children}</div>
    </section>
  );
}

/** A titled box that holds one component's examples. */
export function Specimen({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="border-b border-border bg-surface-sunken px-4 py-2 text-sm font-medium text-secondary">{title}</div>
      <div className={cn('flex flex-wrap items-center gap-3 p-5', className)}>{children}</div>
    </div>
  );
}

export function Swatch({ className, name, note }: { className: string; name: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className={cn('h-12 rounded-md border border-border', className)} />
      <div className="min-w-0">
        <div className="truncate font-mono text-xs text-primary">{name}</div>
        {note && <div className="truncate text-xs text-muted">{note}</div>}
      </div>
    </div>
  );
}
