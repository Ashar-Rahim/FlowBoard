import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ComponentProps } from 'react';
import { DayPicker } from 'react-day-picker';
import { cn } from '@/lib/utils';
import { buttonVariants } from './button';

export type CalendarProps = ComponentProps<typeof DayPicker>;

export function Calendar({ className, classNames, showOutsideDays = true, ...props }: CalendarProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      weekStartsOn={1}
      className={cn('relative p-1', className)}
      classNames={{
        months: 'relative flex flex-col gap-4 sm:flex-row',
        month: 'flex flex-col gap-2',
        month_caption: 'flex h-8 items-center px-1.5',
        caption_label: 'text-base font-semibold text-primary',
        nav: 'absolute right-0 top-0 z-raised flex items-center gap-0.5',
        button_previous: cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'disabled:opacity-30'),
        button_next: cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'disabled:opacity-30'),
        month_grid: 'w-full border-collapse',
        weekdays: 'flex',
        weekday: 'w-9 pb-1 text-center text-xs font-medium text-muted',
        week: 'mt-0.5 flex w-full',
        day: 'relative size-9 p-0 text-center',
        day_button: cn(
          'inline-flex size-9 items-center justify-center rounded-md text-base text-primary transition-colors duration-fast',
          'hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        ),
        today: '[&:not([data-selected])>button]:font-semibold [&:not([data-selected])>button]:text-brand-text [&:not([data-selected])>button]:bg-brand-50',
        selected: '[&>button]:bg-brand-600 [&>button]:font-medium [&>button]:text-on-brand [&>button:hover]:bg-brand-700',
        range_middle: '[&>button]:!bg-brand-100 [&>button]:!text-brand-900 [&>button]:rounded-none',
        range_start: '[&>button]:rounded-r-none',
        range_end: '[&>button]:rounded-l-none',
        outside: '[&>button]:text-muted [&>button]:opacity-60',
        disabled: '[&>button]:pointer-events-none [&>button]:opacity-40',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />,
      }}
      {...props}
    />
  );
}
