import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Called once all digits are filled (typing or pasting). */
  onComplete?: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  'aria-describedby'?: string;
}

/**
 * One box per digit. Typing advances, Backspace goes back, arrows move, and a
 * pasted (or autofilled) code spreads across the boxes from wherever it lands.
 */
export function OtpInput({ value, onChange, onComplete, length = 6, disabled, invalid, autoFocus, ...aria }: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  const focus = (i: number) => {
    const el = refs.current[Math.max(0, Math.min(length - 1, i))];
    el?.focus();
    el?.select();
  };

  const commit = (next: string[]) => {
    const joined = next.join('').slice(0, length);
    onChange(joined);
    if (joined.length === length && !next.includes('')) onComplete?.(joined);
  };

  /** Put `text`'s digits into the boxes starting at `start`. */
  const fill = (start: number, text: string) => {
    const incoming = text.replace(/\D/g, '').split('');
    if (!incoming.length) return;
    const next = [...digits];
    // A full code always fills from the first box, wherever it was pasted.
    const from = incoming.length >= length ? 0 : start;
    incoming.slice(0, length - from).forEach((d, k) => (next[from + k] = d));
    commit(next);
    focus(Math.min(from + incoming.length, length - 1));
  };

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = [...digits];
      if (next[i]) {
        next[i] = '';
      } else if (i > 0) {
        next[i - 1] = '';
        focus(i - 1);
      }
      commit(next);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focus(i - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focus(i + 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focus(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focus(length - 1);
    }
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    fill(i, e.clipboardData.getData('text'));
  };

  return (
    <div role="group" aria-label="Verification code" className="flex justify-between gap-2" {...aria}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          value={d}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          autoFocus={autoFocus && i === 0}
          disabled={disabled}
          aria-label={`Digit ${i + 1} of ${length}`}
          aria-invalid={invalid || undefined}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => onKeyDown(i, e)}
          onPaste={(e) => onPaste(i, e)}
          onChange={(e) => {
            // Typing replaces the digit; autofill may drop the whole code into one box.
            const typed = e.target.value.replace(/\D/g, '');
            if (!typed) return;
            // One new keystroke next to the old digit ("3" + "4"): keep only the new one.
            if (typed.length === 2 && d) fill(i, typed.startsWith(d) ? typed[1]! : typed[0]!);
            else fill(i, typed);
          }}
          className={cn(
            'h-12 w-full min-w-0 max-w-12 rounded-md border border-input bg-surface text-center text-xl font-semibold tabular-nums text-primary shadow-sm',
            'transition-[border-color,box-shadow] duration-fast caret-brand-500',
            'focus-visible:border-brand-400 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/25',
            'disabled:cursor-not-allowed disabled:opacity-60',
            'aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:ring-danger/25',
          )}
        />
      ))}
    </div>
  );
}
