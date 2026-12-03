/**
 * `await confirm({...})` → true/false. One dialog for every destructive action, mounted once
 * (<ConfirmHost/> in AppProviders). `typed` asks the person to type a phrase (e.g. the
 * workspace name) before the button unlocks.
 */
import { useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Button } from './button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Input } from './input';
import { Label } from './label';

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Destructive actions get a red button. Default true. */
  danger?: boolean;
  /** The exact text to type before confirming. */
  typed?: string;
}

interface ConfirmState {
  current: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null;
}

const useConfirmStore = create<ConfirmState>(() => ({ current: null }));

export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirmStore.getState().current?.resolve(false);
    useConfirmStore.setState({ current: { ...options, resolve } });
  });
}

export function ConfirmHost() {
  const current = useConfirmStore((s) => s.current);
  const [typed, setTyped] = useState('');
  const close = (ok: boolean) => {
    current?.resolve(ok);
    useConfirmStore.setState({ current: null });
    setTyped('');
  };
  const locked = !!current?.typed && typed.trim() !== current.typed;
  return (
    <Dialog open={!!current} onOpenChange={(o) => !o && close(false)}>
      <DialogContent className="max-w-md" role="alertdialog">
        {current && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!locked) close(true);
            }}
          >
            <DialogHeader>
              <DialogTitle>{current.title}</DialogTitle>
              {current.description && <DialogDescription>{current.description}</DialogDescription>}
            </DialogHeader>
            {current.typed && (
              <DialogBody className="flex flex-col gap-1.5">
                <Label htmlFor="confirm-typed">
                  Type <strong className="font-semibold text-primary">{current.typed}</strong> to confirm
                </Label>
                <Input id="confirm-typed" autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
              </DialogBody>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)} autoFocus={!current.typed}>
                {current.cancelLabel ?? 'Cancel'}
              </Button>
              <Button type="submit" variant={current.danger === false ? 'primary' : 'danger'} disabled={locked}>
                {current.confirmLabel ?? 'Delete'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
