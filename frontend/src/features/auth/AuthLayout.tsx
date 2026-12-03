import { CheckCircle2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Logo } from '@/components/brand/logo';
import { BoardIllustration } from '@/components/illustrations';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';

/**
 * Split screen: the form on the left (a card, max 400px), the brand panel on the
 * right. The panel is hidden below 1024px so small screens get the form alone.
 */
export function AuthLayout() {
  return (
    <div className="flex min-h-dvh bg-background">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between px-4 sm:px-8">
          <Link to="/" className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Logo />
          </Link>
          <ThemeSwitcher />
        </header>
        <main className="flex flex-1 items-center justify-center px-4 py-8 sm:px-8">
          <div className="w-full max-w-[400px] sm:rounded-xl sm:border sm:border-border sm:bg-surface sm:p-8 sm:shadow-md">
            <Outlet />
          </div>
        </main>
        <footer className="px-4 pb-6 text-center text-xs text-muted sm:px-8">© {new Date().getFullYear()} FlowBoard</footer>
      </div>
      <BrandPanel />
    </div>
  );
}

function BrandPanel() {
  return (
    <aside
      aria-hidden
      className="relative hidden w-[46%] max-w-[720px] shrink-0 flex-col justify-center overflow-hidden bg-gradient-to-br from-brand-600 via-brand-700 to-brand-900 p-12 text-white lg:flex dark:from-brand-200 dark:via-brand-100 dark:to-background"
    >
      {/* soft light blobs */}
      <div className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-white/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -left-16 size-96 rounded-full bg-brand-400/30 blur-3xl" />

      <div className="relative mx-auto w-full max-w-[460px]">
        <BoardIllustration className="drop-shadow-2xl" />
        <h2 className="mt-10 text-3xl font-semibold leading-tight tracking-tight">
          Plan the work, see it move, ship it together.
        </h2>
        <ul className="mt-6 flex flex-col gap-2.5 text-base text-white/85">
          <Point>Boards that update live for everyone on them</Point>
          <Point>Automations that handle the busywork</Point>
          <Point>Calendar, timeline and reports from the same cards</Point>
        </ul>
      </div>
    </aside>
  );
}

function Point({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5">
      <CheckCircle2 className="size-4 shrink-0 text-white/70" />
      {children}
    </li>
  );
}

/** Heading block every auth page starts with. */
export function AuthHeading({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-1.5">
      <h1 className="text-2xl font-semibold tracking-tight text-primary">{title}</h1>
      {description && <p className="text-base text-secondary">{description}</p>}
    </div>
  );
}
