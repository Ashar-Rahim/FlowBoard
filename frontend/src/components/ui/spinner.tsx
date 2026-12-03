import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Inline loading glyph. Pair with a label or skeleton — never use alone for a data view. */
export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return <Loader2 role="status" aria-label={label} className={cn('size-4 animate-spin', className)} />;
}
