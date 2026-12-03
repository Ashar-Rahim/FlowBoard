import * as RadioGroup from '@radix-ui/react-radio-group';
import { Check } from 'lucide-react';
import { LABEL_COLORS, LABEL_COLOR_NAMES, labelClasses, type LabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { Tooltip } from './tooltip';

interface ColorPickerProps {
  value: LabelColor | null;
  onChange: (color: LabelColor) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** Label-palette picker. Arrow keys move between swatches (radio-group semantics). */
export function ColorPicker({
  value,
  onChange,
  size = 'md',
  disabled,
  className,
  'aria-label': ariaLabel = 'Colour',
}: ColorPickerProps) {
  return (
    <RadioGroup.Root
      value={value ?? ''}
      onValueChange={(v) => onChange(v as LabelColor)}
      disabled={disabled}
      aria-label={ariaLabel}
      orientation="horizontal"
      loop
      className={cn('grid grid-cols-5 gap-2', className)}
    >
      {LABEL_COLORS.map((color) => (
        <Tooltip key={color} content={LABEL_COLOR_NAMES[color]}>
          <RadioGroup.Item
            value={color}
            aria-label={LABEL_COLOR_NAMES[color]}
            className={cn(
              'group grid place-items-center rounded-md transition-[transform,box-shadow] duration-fast',
              'hover:scale-105 active:scale-95 disabled:pointer-events-none disabled:opacity-50',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised',
              'data-[state=checked]:ring-2 data-[state=checked]:ring-offset-2 data-[state=checked]:ring-offset-surface-raised',
              size === 'md' ? 'h-8 w-full min-w-8' : 'size-6',
              labelClasses[color].solid,
              labelClasses[color].ring,
            )}
          >
            <RadioGroup.Indicator>
              <Check className="size-4 text-on-brand drop-shadow-[0_1px_1px_rgb(0_0_0/0.35)]" strokeWidth={3} />
            </RadioGroup.Indicator>
          </RadioGroup.Item>
        </Tooltip>
      ))}
    </RadioGroup.Root>
  );
}
