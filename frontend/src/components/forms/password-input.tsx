import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, useState } from 'react';
import { Input, type InputProps } from '@/components/ui/input';
import { passwordStrength } from '@/lib/password-strength';
import { cn } from '@/lib/utils';

/** Password field with a show/hide toggle (a real button, reachable by keyboard). */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(({ className, ...props }, ref) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input ref={ref} type={visible ? 'text' : 'password'} className={cn('pr-10', className)} {...props} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-md text-muted transition-colors duration-fast hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
});
PasswordInput.displayName = 'PasswordInput';

const BAR = ['bg-danger', 'bg-danger', 'bg-warning', 'bg-success', 'bg-success'] as const;
const TEXT = ['text-danger-text', 'text-danger-text', 'text-warning-text', 'text-success-text', 'text-success-text'] as const;

/** Four-segment meter under a new-password field. */
export function PasswordStrengthMeter({ password, context, id }: { password: string; context?: string[]; id?: string }) {
  const { score, label, tip } = passwordStrength(password, context);
  const empty = !password;
  return (
    <div id={id} className="flex flex-col gap-1.5" data-score={score}>
      <div className="grid grid-cols-4 gap-1" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className={cn(
              'h-1 rounded-full transition-colors duration-300',
              !empty && (score >= i || (i === 1 && score === 0)) ? BAR[score] : 'bg-subtle-strong',
            )}
          />
        ))}
      </div>
      <p className="flex flex-wrap justify-between gap-x-2 text-xs" aria-live="polite">
        <span className={empty ? 'text-muted' : TEXT[score]}>{empty ? 'Use 8 or more characters.' : `Strength: ${label}`}</span>
        {!empty && tip && <span className="text-muted">{tip}</span>}
      </p>
    </div>
  );
}
