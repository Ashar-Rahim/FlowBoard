import * as TabsPrimitive from '@radix-ui/react-tabs';
import { createContext, forwardRef, useContext, type ComponentPropsWithoutRef, type ElementRef } from 'react';
import { cn } from '@/lib/utils';

type TabsVariant = 'segmented' | 'underline';
const VariantContext = createContext<TabsVariant>('segmented');

export const Tabs = TabsPrimitive.Root;

export const TabsList = forwardRef<
  ElementRef<typeof TabsPrimitive.List>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { variant?: TabsVariant }
>(({ className, variant = 'segmented', ...props }, ref) => (
  <VariantContext.Provider value={variant}>
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        'inline-flex items-center',
        variant === 'segmented' && 'h-8 gap-0.5 rounded-md bg-subtle p-0.5',
        variant === 'underline' && 'h-10 w-full gap-4 border-b border-border',
        className,
      )}
      {...props}
    />
  </VariantContext.Provider>
));
TabsList.displayName = 'TabsList';

export const TabsTrigger = forwardRef<
  ElementRef<typeof TabsPrimitive.Trigger>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => {
  const variant = useContext(VariantContext);
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-base font-medium text-secondary',
        'transition-[color,background-color,box-shadow] duration-fast hover:text-primary',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
        '[&_svg]:size-4',
        variant === 'segmented' &&
          'h-full rounded-sm px-3 data-[state=active]:bg-surface data-[state=active]:text-primary data-[state=active]:shadow-sm',
        variant === 'underline' &&
          'relative -mb-px h-full border-b-2 border-transparent px-0.5 data-[state=active]:border-brand-600 data-[state=active]:text-primary',
        className,
      )}
      {...props}
    />
  );
});
TabsTrigger.displayName = 'TabsTrigger';

export const TabsContent = forwardRef<
  ElementRef<typeof TabsPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn('mt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
    {...props}
  />
));
TabsContent.displayName = 'TabsContent';
