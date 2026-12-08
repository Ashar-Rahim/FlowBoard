import * as AvatarPrimitive from '@radix-ui/react-avatar';
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react';
import { colorForKey, labelClasses } from '@/lib/labels';
import { cn, initials } from '@/lib/utils';

export const avatarVariants = cva(
  'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-medium',
  {
    variants: {
      size: {
        xs: 'size-5 text-[9px]',
        sm: 'size-6 text-[10px]',
        md: 'size-8 text-xs',
        lg: 'size-10 text-sm',
        xl: 'size-14 text-lg',
      },
    },
    defaultVariants: { size: 'md' },
  },
);

export interface AvatarProps
  extends Omit<ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>, 'children'>,
    VariantProps<typeof avatarVariants> {
  name: string;
  src?: string | null;
  /** Optional presence dot. */
  status?: 'online' | 'away' | 'offline';
}

const statusClass = { online: 'bg-success', away: 'bg-warning', offline: 'bg-border-strong' } as const;

export const Avatar = forwardRef<ElementRef<typeof AvatarPrimitive.Root>, AvatarProps>(
  ({ name, src, size, status, className, ...props }, ref) => (
    <span className="relative inline-flex">
      <AvatarPrimitive.Root
        ref={ref}
        className={cn(avatarVariants({ size }), className)}
        title={name}
        {...props}
      >
        {src && <AvatarPrimitive.Image src={src} alt={name} className="size-full object-cover" />}
        <AvatarPrimitive.Fallback
          delayMs={src ? 300 : 0}
          className={cn('flex size-full items-center justify-center', labelClasses[colorForKey(name)].subtle)}
        >
          {initials(name)}
        </AvatarPrimitive.Fallback>
      </AvatarPrimitive.Root>
      {status && (
        <span
          role="img"
          aria-label={status}
          className={cn(
            'absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-surface',
            statusClass[status],
          )}
        />
      )}
    </span>
  ),
);
Avatar.displayName = 'Avatar';
