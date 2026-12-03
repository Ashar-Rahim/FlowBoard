import { addDays, format, isSameDay, nextMonday, startOfToday } from 'date-fns';
import { CalendarDays, X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Calendar } from './calendar';
import { fieldBase } from './field-styles';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

interface DatePickerProps {
  value: Date | null;
  onChange: (date: Date | null) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Show quick picks (Today, Tomorrow, Next week). */
  presets?: boolean;
  className?: string;
  id?: string;
  'aria-invalid'?: boolean;
}

const PRESETS = [
  { label: 'Today', get: () => startOfToday() },
  { label: 'Tomorrow', get: () => addDays(startOfToday(), 1) },
  { label: 'Next week', get: () => nextMonday(startOfToday()) },
];

export function DatePicker({
  value,
  onChange,
  placeholder = 'Pick a date',
  disabled,
  presets = true,
  className,
  ...rest
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const select = (d: Date | null) => {
    onChange(d);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('relative w-full', className)}>
        <PopoverTrigger
          disabled={disabled}
          className={cn(fieldBase, 'flex h-8 items-center gap-2 px-2.5 text-left', !value && 'text-muted', value && 'pr-8')}
          {...rest}
        >
          <CalendarDays className="size-4 shrink-0 text-muted" />
          <span className="truncate">{value ? format(value, 'MMM d, yyyy') : placeholder}</span>
        </PopoverTrigger>
        {value && !disabled && (
          <button
            type="button"
            aria-label="Clear date"
            onClick={() => onChange(null)}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted transition-colors duration-fast hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <PopoverContent className="w-auto p-2">
        {presets && (
          <div className="mb-2 flex gap-1 border-b border-border pb-2">
            {PRESETS.map((p) => {
              const d = p.get();
              const active = value ? isSameDay(value, d) : false;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => select(d)}
                  className={cn(
                    'rounded-sm px-2 py-1 text-sm font-medium text-secondary transition-colors duration-fast hover:bg-subtle hover:text-primary',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active && 'bg-brand-50 text-brand-900',
                  )}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        )}
        <Calendar
          mode="single"
          selected={value ?? undefined}
          onSelect={(d) => select(d ?? null)}
          defaultMonth={value ?? undefined}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
