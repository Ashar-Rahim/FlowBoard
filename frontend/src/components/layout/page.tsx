import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Standard page body: centred, max width, comfortable padding. */
export function Page({ children, className, wide }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn('mx-auto w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-8', wide ? 'max-w-[1600px]' : 'max-w-6xl', className)}>{children}</div>;
}

export function PageHeader({ title, description, actions, leading }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; leading?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-center gap-4">
      {leading}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-2xl font-semibold tracking-tight text-primary">{title}</h1>
        {description && <p className="mt-0.5 text-base text-secondary">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, aside, id }: { children: ReactNode; aside?: ReactNode; id?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-4">
      <h2 id={id} className="text-lg font-semibold text-primary">
        {children}
      </h2>
      {aside}
    </div>
  );
}
