import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Kbd } from './kbd';

export const TooltipProvider = TooltipPrimitive.Provider;
export const TooltipRoot = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export const TooltipContent = forwardRef<
  ElementRef<typeof TooltipPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={8}
      className={cn(
        'z-tooltip flex items-center gap-2 rounded-sm border border-border bg-surface-raised px-2 py-1 text-sm font-medium text-primary shadow-md',
        'animate-in fade-in-0 zoom-in-95 duration-100 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = 'TooltipContent';

interface TooltipProps {
  content: ReactNode;
  /** Optional keyboard shortcut shown after the label, e.g. ['⌘', 'K']. */
  shortcut?: string[];
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactNode;
}

/** Convenience wrapper: <Tooltip content="Archive" shortcut={['E']}><Button/></Tooltip>. */
export function Tooltip({ content, shortcut, side = 'top', children }: TooltipProps) {
  return (
    <TooltipRoot>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>
        {content}
        {shortcut && <Kbd keys={shortcut} />}
      </TooltipContent>
    </TooltipRoot>
  );
}
