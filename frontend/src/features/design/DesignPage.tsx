import { ArrowLeft, Palette } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { ButtonsSection } from './sections/ButtonsSection';
import { ColorsSection } from './sections/ColorsSection';
import { DisplaySection } from './sections/DisplaySection';
import { FeedbackSection } from './sections/FeedbackSection';
import { FormsSection } from './sections/FormsSection';
import { FoundationsSection } from './sections/FoundationsSection';
import { LabelsSection } from './sections/LabelsSection';
import { OverlaysSection } from './sections/OverlaysSection';
import { ThemeCompareSection } from './sections/ThemeCompareSection';

const NAV = [
  { id: 'colors', label: 'Colour' },
  { id: 'foundations', label: 'Foundations' },
  { id: 'labels', label: 'Label palette' },
  { id: 'buttons', label: 'Button' },
  { id: 'forms', label: 'Form controls' },
  { id: 'overlays', label: 'Overlays' },
  { id: 'display', label: 'Data display' },
  { id: 'states', label: 'States' },
  { id: 'compare', label: 'Light vs dark' },
] as const;

function useActiveSection(): string {
  const [active, setActive] = useState<string>(NAV[0].id);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-80px 0px -70% 0px' },
    );
    NAV.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);
  return active;
}

export function DesignPage() {
  const active = useActiveSection();

  useEffect(() => {
    document.title = 'Design system · FlowBoard';
  }, []);

  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-header border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-4 sm:px-6">
          <Tooltip content="Back to app">
            <Button asChild variant="ghost" size="icon" aria-label="Back to app">
              <Link to="/"><ArrowLeft /></Link>
            </Button>
          </Tooltip>
          <div className="grid size-7 place-items-center rounded-md bg-brand-600 text-on-brand">
            <Palette className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold">FlowBoard design system</h1>
            <p className="hidden text-xs text-muted sm:block">Living style guide · dev only</p>
          </div>
          <ThemeSwitcher />
        </div>
      </header>

      <div className="mx-auto flex max-w-[1440px] gap-10 px-4 sm:px-6">
        <nav aria-label="Sections" className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-48 shrink-0 py-10 lg:block">
          <ul className="flex flex-col gap-0.5">
            {NAV.map(({ id, label }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  aria-current={active === id ? 'location' : undefined}
                  className={cn(
                    'block rounded-sm px-2.5 py-1.5 text-sm text-secondary transition-colors duration-fast hover:bg-subtle hover:text-primary',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active === id && 'bg-subtle font-medium text-primary',
                  )}
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <main className="min-w-0 flex-1 pb-24">
          <ColorsSection />
          <FoundationsSection />
          <LabelsSection />
          <ButtonsSection />
          <FormsSection />
          <OverlaysSection />
          <DisplaySection />
          <FeedbackSection />
          <ThemeCompareSection />
        </main>
      </div>
    </div>
  );
}
