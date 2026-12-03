import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';

/** A designed placeholder for sections that a later step builds out. */
export function ComingSoon({ icon: Icon, title, description, children }: { icon: LucideIcon; title: string; description: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-border-strong bg-surface px-6 py-14 text-center">
      <div className="grid size-12 place-items-center rounded-lg bg-brand-50 text-brand-text">
        <Icon className="size-5" aria-hidden />
      </div>
      <Badge variant="brand" className="mt-4">
        Coming soon
      </Badge>
      <h2 className="mt-2 text-xl font-semibold text-primary">{title}</h2>
      <p className="mt-1 max-w-md text-base text-secondary">{description}</p>
      {children && <div className="mt-6">{children}</div>}
    </div>
  );
}
