import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  /** Render several keys as a chord, e.g. ['⌘', 'K']. */
  keys?: string[];
}

const keyClass =
  'inline-flex h-5 min-w-5 items-center justify-center rounded-[4px] border border-border bg-surface-sunken px-1 font-sans text-2xs font-medium text-secondary shadow-[inset_0_-1px_0_rgb(var(--border-strong))]';

export function Kbd({ keys, className, children, ...props }: KbdProps) {
  if (keys) {
    return (
      <span className={cn('inline-flex items-center gap-0.5', className)}>
        {keys.map((k, i) => (
          <kbd key={`${k}-${i}`} className={keyClass} {...props}>
            {k}
          </kbd>
        ))}
      </span>
    );
  }
  return (
    <kbd className={cn(keyClass, className)} {...props}>
      {children}
    </kbd>
  );
}
