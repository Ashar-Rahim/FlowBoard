import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { labelClasses, type LabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'inline-flex max-w-full items-center gap-1 truncate rounded-sm font-medium [&_svg]:size-3 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        neutral: 'bg-subtle text-secondary',
        brand: 'bg-brand-50 text-brand-900',
        success: 'bg-success-subtle text-success-text',
        warning: 'bg-warning-subtle text-warning-text',
        danger: 'bg-danger-subtle text-danger-text',
        info: 'bg-info-subtle text-info-text',
        outline: 'border border-border text-secondary',
      },
      size: { sm: 'h-5 px-1.5 text-xs', md: 'h-6 px-2 text-sm' },
    },
    defaultVariants: { variant: 'neutral', size: 'sm' },
  },
);

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  /** Use a label-palette colour instead of a semantic variant. */
  color?: LabelColor;
  /** Show a small coloured dot before the text. */
  dot?: boolean;
}

export function Badge({ className, variant, size, color, dot, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant, size }), color && labelClasses[color].subtle, className)} {...props}>
      {dot && <span className={cn('size-1.5 rounded-full bg-current', color && labelClasses[color].solid)} />}
      {children}
    </span>
  );
}
