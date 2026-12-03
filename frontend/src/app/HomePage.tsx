import { LayoutGrid, Palette } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

/** Placeholder until the app shell lands. */
export function HomePage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6">
      <div className="absolute right-4 top-4">
        <ThemeSwitcher />
      </div>
      <EmptyState
        icon={LayoutGrid}
        title="FlowBoard"
        description="The app shell is coming next. Meanwhile, browse the design system."
        action={
          import.meta.env.DEV ? (
            <Button asChild>
              <Link to="/design">
                <Palette />
                Open design system
              </Link>
            </Button>
          ) : undefined
        }
      />
    </main>
  );
}
