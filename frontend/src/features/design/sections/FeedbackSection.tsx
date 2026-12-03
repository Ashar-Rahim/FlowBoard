import { Inbox, LayoutGrid, Plus, SearchX } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Section, Specimen } from '../Section';

function CardSkeleton() {
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3 shadow-sm">
      <div className="flex gap-1.5">
        <Skeleton className="h-1.5 w-10 rounded-full" />
        <Skeleton className="h-1.5 w-10 rounded-full" />
      </div>
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-1/2" />
      <div className="flex items-center justify-between pt-1">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="size-6 rounded-full" />
      </div>
    </div>
  );
}

export function FeedbackSection() {
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    window.setTimeout(() => setRetrying(false), 1500);
  };

  return (
    <Section
      id="states"
      title="Loading, empty & error states"
      description="Every data view designs all three. Skeletons mirror the content they replace — never a lone spinner."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Skeleton — board column" className="items-stretch">
          <div className="flex w-full max-w-[272px] flex-col gap-2 rounded-lg bg-surface-sunken p-2">
            <Skeleton className="mx-1 my-1.5 h-4 w-24" />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        </Specimen>
        <Specimen title="Skeleton — list rows" className="flex-col items-stretch gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-8 rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-3/5" />
              </div>
            </div>
          ))}
        </Specimen>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Specimen title="Empty — first run" className="justify-center p-0">
          <EmptyState
            icon={LayoutGrid}
            title="No boards yet"
            description="Boards organise your work into lists and cards."
            action={<Button><Plus />Create board</Button>}
            secondaryAction={<Button variant="ghost">Use a template</Button>}
          />
        </Specimen>
        <Specimen title="Empty — no results (small)" className="justify-center p-0">
          <EmptyState size="sm" icon={SearchX} title="No matching cards" description="Try a different keyword or clear filters." action={<Button size="sm" variant="outline">Clear filters</Button>} />
        </Specimen>
        <Specimen title="Empty — bordered region" className="justify-center">
          <EmptyState size="sm" bordered icon={Inbox} title="Nothing here" description="Drop cards into this list." className="w-full" />
        </Specimen>
      </div>

      <Specimen title="Error" className="justify-center p-0">
        <ErrorState onRetry={retry} retrying={retrying} details={'GET /api/v1/boards/ → 503 Service Unavailable\nrequest-id: 7f3a…c21'} />
      </Specimen>
    </Section>
  );
}
