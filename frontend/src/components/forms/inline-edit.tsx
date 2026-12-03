import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

interface InlineEditProps {
  value: string;
  onSave: (value: string) => void;
  /** Accessible name of the field ("Board title"). */
  label: string;
  disabled?: boolean;
  maxLength?: number;
  multiline?: boolean;
  className?: string;
  inputClassName?: string;
  /** Called when editing starts/ends (to broadcast "editing…"). */
  onEditingChange?: (editing: boolean) => void;
}

/**
 * Text that turns into an input on click/Enter. Enter (or blur) saves, Esc
 * cancels, an empty value is rejected.
 */
export function InlineEdit({ value, onSave, label, disabled, maxLength = 500, multiline, className, inputClassName, onEditingChange }: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  useEffect(() => {
    if (editing) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [editing]);

  const start = () => {
    if (disabled) return;
    setEditing(true);
    onEditingChange?.(true);
  };
  const stop = (save: boolean) => {
    setEditing(false);
    onEditingChange?.(false);
    const next = draft.trim();
    if (save && next && next !== value) onSave(next);
    else setDraft(value);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      stop(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stop(false);
    }
  };

  if (editing) {
    const shared = {
      ref,
      value: draft,
      maxLength,
      'aria-label': label,
      onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
      onBlur: () => stop(true),
      onKeyDown,
      className: cn(
        'w-full rounded-md border border-ring bg-surface px-1.5 py-0.5 text-primary shadow-sm outline-none ring-2 ring-ring/30',
        className,
        inputClassName,
      ),
    };
    return multiline ? <textarea {...shared} rows={2} className={cn(shared.className, 'resize-none')} /> : <input {...shared} />;
  }

  return (
    <button
      type="button"
      onClick={start}
      disabled={disabled}
      // The value stays the accessible name (it may be a heading's text); the action goes in the description.
      title={disabled ? undefined : `Edit ${label.toLowerCase()}`}
      className={cn(
        'min-w-0 max-w-full truncate rounded-md px-1.5 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !disabled && 'cursor-text hover:bg-black/5 dark:hover:bg-white/10',
        className,
      )}
    >
      {value}
    </button>
  );
}
