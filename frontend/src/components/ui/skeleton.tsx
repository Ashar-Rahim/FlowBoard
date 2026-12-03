import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Shimmering placeholder. Size it like the content it replaces. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'rounded-md bg-subtle-strong/70 bg-[linear-gradient(90deg,transparent_0%,rgb(var(--surface)/0.5)_50%,transparent_100%)] bg-[length:200%_100%] animate-shimmer',
        className,
      )}
      {...props}
    />
  );
}
