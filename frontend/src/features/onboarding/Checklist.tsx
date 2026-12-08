import { Check, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useBoards } from '@/features/boards/api';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { ONBOARDING_STEPS, useOnboarding, type OnboardingStep } from './store';

const COPY: Record<OnboardingStep, { title: string; hint: string }> = {
  board: { title: 'Create a board', hint: 'Boards hold your lists and cards.' },
  invite: { title: 'Invite a teammate', hint: 'Work together in real time.' },
  card: { title: 'Add a card', hint: 'Open a board and click “Add a card”.' },
  view: { title: 'Try another view', hint: 'Switch a board to Table, Calendar or Timeline.' },
  rule: { title: 'Create an automation rule', hint: 'Board header → Automation → Rules.' },
};

/** First-run checklist on Home. Hidden once every step is done or it's dismissed. */
export function OnboardingChecklist() {
  const { done, dismissed, dismiss } = useOnboarding();
  const openDialog = useUiStore((s) => s.openDialog);
  const boards = useBoards();
  const firstBoard = boards.data?.[0];
  const isDone = (step: OnboardingStep) => !!done[step] || (step === 'board' && !!boards.data?.length);
  const finished = ONBOARDING_STEPS.filter(isDone).length;

  if (dismissed || finished === ONBOARDING_STEPS.length) return null;

  const action = (step: OnboardingStep) => {
    switch (step) {
      case 'board':
        return <Button size="sm" variant="secondary" onClick={() => openDialog('create-board')}>Create</Button>;
      case 'invite':
        return <Button size="sm" variant="secondary" onClick={() => openDialog('invite')}>Invite</Button>;
      case 'card':
        return firstBoard ? (
          <Button size="sm" variant="secondary" asChild>
            <Link to={`/b/${firstBoard.id}`}>Open board</Link>
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => openDialog('create-card')}>Add</Button>
        );
      case 'view':
      case 'rule':
        return firstBoard ? (
          <Button size="sm" variant="secondary" asChild>
            <Link to={`/b/${firstBoard.id}`}>Open board</Link>
          </Button>
        ) : null;
    }
  };

  return (
    <section aria-labelledby="onboarding-title" className="rounded-lg border border-border bg-surface p-4 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="onboarding-title" className="text-base font-semibold text-primary">
            Get started with FlowBoard
          </h2>
          <p className="text-sm text-secondary">
            {finished} of {ONBOARDING_STEPS.length} done
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss the getting-started checklist" onClick={dismiss}>
          <X />
        </Button>
      </div>
      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-subtle"
        role="progressbar"
        aria-label="Getting started progress"
        aria-valuemin={0}
        aria-valuemax={ONBOARDING_STEPS.length}
        aria-valuenow={finished}
      >
        <div className="h-full rounded-full bg-brand-500 transition-[width] duration-normal" style={{ width: `${(finished / ONBOARDING_STEPS.length) * 100}%` }} />
      </div>
      <ol className="mt-3 flex flex-col">
        {ONBOARDING_STEPS.map((step) => {
          const ok = isDone(step);
          return (
            <li key={step} className="flex min-h-11 items-center gap-3 border-b border-border py-2 last:border-0">
              <span
                className={cn('grid size-6 shrink-0 place-items-center rounded-full border', ok ? 'border-success bg-success text-on-brand' : 'border-border-strong text-transparent')}
                aria-hidden
              >
                <Check className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm font-medium', ok ? 'text-muted line-through' : 'text-primary')}>
                  {COPY[step].title}
                  <span className="sr-only">{ok ? ' (done)' : ' (to do)'}</span>
                </span>
                {!ok && <span className="block text-xs text-secondary">{COPY[step].hint}</span>}
              </span>
              {!ok && action(step)}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
