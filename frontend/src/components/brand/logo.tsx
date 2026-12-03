import { cn } from '@/lib/utils';

/** The FlowBoard mark: three columns of different heights in a rounded tile. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7 shrink-0', className)} aria-hidden>
      <rect width={32} height={32} rx={8} className="fill-brand-600" />
      <rect x={7} y={7} width={5} height={18} rx={2} className="fill-white" />
      <rect x={13.5} y={7} width={5} height={12} rx={2} className="fill-white/80" />
      <rect x={20} y={7} width={5} height={15} rx={2} className="fill-white/60" />
    </svg>
  );
}

export function Logo({ className, showName = true }: { className?: string; showName?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark />
      {showName && <span className="text-lg font-semibold tracking-tight text-primary">FlowBoard</span>}
    </span>
  );
}
