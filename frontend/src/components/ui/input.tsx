import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { fieldBase } from './field-styles';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Icon rendered inside the field on the left (e.g. a search glass). */
  leadingIcon?: ReactNode;
  inputSize?: 'sm' | 'md' | 'lg';
}

const heights = { sm: 'h-7 text-sm', md: 'h-8', lg: 'h-10' } as const;

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', leadingIcon, inputSize = 'md', ...props }, ref) => {
    const input = (
      <input
        ref={ref}
        type={type}
        className={cn(
          fieldBase,
          heights[inputSize],
          'px-2.5 file:border-0 file:bg-transparent file:text-sm file:font-medium',
          leadingIcon && 'pl-8',
          className,
        )}
        {...props}
      />
    );
    if (!leadingIcon) return input;
    return (
      <div className="relative w-full">
        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-muted [&_svg]:size-4">
          {leadingIcon}
        </span>
        {input}
      </div>
    );
  },
);
Input.displayName = 'Input';
