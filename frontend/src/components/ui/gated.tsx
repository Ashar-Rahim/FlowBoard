/**
 * A control the current person can't use right now, still visible but disabled, with a
 * tooltip that says why ("Observers can’t edit this board"). Disabled buttons don't get
 * pointer or focus events, so the tooltip hangs off a focusable wrapper instead, and the
 * reason is also exposed to screen readers through `aria-describedby`.
 */
import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import { TooltipContent, TooltipRoot, TooltipTrigger } from './tooltip';

interface GatedProps {
  /** When true the child renders untouched. */
  allowed: boolean;
  /** Why it's disabled, in plain words. */
  reason: ReactNode;
  children: ReactElement<{ disabled?: boolean; 'aria-describedby'?: string; tabIndex?: number }>;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}

export function Gated({ allowed, reason, children, side = 'top', className }: GatedProps) {
  const id = useId();
  if (allowed) return children;
  const child = Children.only(children);
  if (!isValidElement(child)) return null;
  return (
    <TooltipRoot>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={className ?? 'inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'} aria-describedby={id} data-gated="">
          {cloneElement(child, { disabled: true, tabIndex: -1, 'aria-describedby': id })}
        </span>
      </TooltipTrigger>
      <TooltipContent side={side} aria-hidden>
        {reason}
      </TooltipContent>
      <span id={id} className="sr-only">
        {reason}
      </span>
    </TooltipRoot>
  );
}

/** Why someone can't edit the open board, or null when they can. */
export function readOnlyReason(board: { my_role?: string | null; closed_at?: string | null } | null | undefined): string | null {
  if (!board) return null;
  if (board.closed_at) return 'This board is closed. Reopen it to make changes.';
  if (board.my_role === 'observer') return 'You’re an observer on this board, so you can look but not change things.';
  if (!board.my_role) return 'You aren’t a member of this board. Ask an admin to add you.';
  return null;
}

/** Reason for admin-only things, or null for admins (on an open board). */
export function adminOnlyReason(board: { my_role?: string | null; closed_at?: string | null } | null | undefined): string | null {
  return readOnlyReason(board) ?? (board?.my_role === 'admin' ? null : 'Only board admins can change this.');
}
