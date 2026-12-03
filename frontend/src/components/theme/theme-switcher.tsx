import * as RadioGroup from '@radix-ui/react-radio-group';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useTheme, type Theme } from './theme-provider';

const OPTIONS: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export function ThemeSwitcher({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  return (
    <RadioGroup.Root
      value={theme}
      onValueChange={(v) => setTheme(v as Theme)}
      aria-label="Theme"
      orientation="horizontal"
      className={cn('inline-flex h-8 items-center gap-0.5 rounded-md bg-subtle p-0.5', className)}
    >
      {OPTIONS.map(({ value, label, Icon }) => (
        <Tooltip key={value} content={label} side="bottom">
          <RadioGroup.Item
            value={value}
            aria-label={label}
            className={cn(
              'grid h-full w-8 place-items-center rounded-sm text-muted transition-colors duration-fast hover:text-primary',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              'data-[state=checked]:bg-surface data-[state=checked]:text-primary data-[state=checked]:shadow-sm',
            )}
          >
            <Icon className="size-4" />
          </RadioGroup.Item>
        </Tooltip>
      ))}
    </RadioGroup.Root>
  );
}
