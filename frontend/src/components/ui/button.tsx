import { Slot, Slottable } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { Spinner } from './spinner';

export const buttonVariants = cva(
  [
    'relative inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium',
    'transition-[background-color,border-color,color,box-shadow,transform] duration-fast',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
    'active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-wait',
    '[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        primary: 'bg-brand-600 text-on-brand shadow-sm hover:bg-brand-700 active:bg-brand-800',
        secondary: 'bg-subtle text-primary hover:bg-subtle-strong active:bg-subtle-strong',
        outline:
          'border border-border-strong bg-surface text-primary shadow-sm hover:bg-subtle active:bg-subtle-strong',
        ghost: 'text-secondary hover:bg-subtle hover:text-primary active:bg-subtle-strong',
        danger: 'bg-danger text-on-brand shadow-sm hover:bg-danger-hover active:bg-danger-hover',
        link: 'h-auto px-0 text-brand-text underline-offset-4 hover:underline active:translate-y-0',
      },
      size: {
        sm: 'h-7 px-2.5 text-sm',
        md: 'h-8 px-3 text-base',
        lg: 'h-10 px-4 text-base',
        'icon-sm': 'size-7',
        icon: 'size-8',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner, keeps the button's width, and blocks clicks. */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...(!asChild && { type: props.type ?? 'button' })}
        {...props}
      >
        {loading && (
          <span className="absolute inset-0 flex items-center justify-center">
            <Spinner label="Loading" />
          </span>
        )}
        {asChild ? (
          <Slottable>{children}</Slottable>
        ) : (
          // `contents` lets children take part in the button's own flex layout
          // (so justify-between etc. work); `invisible` keeps width while loading.
          <span className={cn('contents', loading && 'invisible')}>{children}</span>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';
