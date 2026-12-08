import { useMutation } from '@tanstack/react-query';
import { ArrowRight, Bot, Check, LayoutGrid, Minus, Radio, Sparkles, Users } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage } from '@/api/errors';
import { Logo } from '@/components/brand/logo';
import { ThemeSwitcher } from '@/components/theme/theme-switcher';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { authApi } from '@/features/auth/api';
import { cn } from '@/lib/utils';

const FEATURES = [
  {
    icon: Radio,
    title: 'Real-time',
    body: 'See teammates’ cursors, drags and edits as they happen. Every change syncs over WebSockets in milliseconds, with no refresh.',
  },
  {
    icon: LayoutGrid,
    title: 'Views',
    body: 'Board, Table, Calendar, Timeline, Dashboard and Map. One set of cards, six ways to look at them.',
  },
  {
    icon: Bot,
    title: 'Automation',
    body: 'Rules that read like a sentence, card and board buttons, scheduled and due-date commands, with a full run log.',
  },
  {
    icon: Sparkles,
    title: 'Free forever',
    body: 'Unlimited boards, members, automation runs and power-ups. No per-seat pricing and no upgrade nags.',
  },
] as const;

type Cell = boolean | string;
const COMPARISON: { feature: string; us: Cell; standard: Cell; premium: Cell }[] = [
  { feature: 'Unlimited boards', us: true, standard: true, premium: true },
  { feature: 'Table, Calendar, Timeline, Dashboard and Map views', us: true, standard: false, premium: true },
  { feature: 'Custom fields with formulas', us: true, standard: 'No formulas', premium: 'No formulas' },
  { feature: 'Automation runs', us: 'Unlimited', standard: '1,000 / month', premium: 'Unlimited' },
  { feature: 'Workspace admin, audit log and data export', us: true, standard: false, premium: true },
  { feature: 'Live cursors and presence', us: true, standard: false, premium: false },
  { feature: 'Price per user', us: '$0', standard: 'Paid', premium: 'Paid' },
];

function CellValue({ value, label }: { value: Cell; label: string }) {
  if (value === true)
    return (
      <>
        <Check className="mx-auto size-5 text-success-text" aria-hidden />
        <span className="sr-only">{label}: included</span>
      </>
    );
  if (value === false)
    return (
      <>
        <Minus className="mx-auto size-5 text-muted" aria-hidden />
        <span className="sr-only">{label}: not included</span>
      </>
    );
  return <span className="text-sm text-secondary">{value}</span>;
}

/** The public page at / for signed-out visitors. */
export function LandingPage() {
  const navigate = useNavigate();
  const demo = useMutation({
    mutationFn: authApi.demo,
    onSuccess: () => navigate('/', { replace: true }),
    onError: (error) => toast.error(errorMessage(error, 'The demo isn’t available right now. Create a free account instead.')),
  });

  useEffect(() => {
    const before = document.title;
    document.title = 'FlowBoard: free real-time Kanban for teams';
    return () => {
      document.title = before;
    };
  }, []);

  const tryDemo = (
    <Button size="lg" onClick={() => demo.mutate()} loading={demo.isPending}>
      Try the live demo
      <ArrowRight />
    </Button>
  );

  return (
    <div className="min-h-dvh bg-background text-primary">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg">
        Skip to content
      </a>
      <header className="sticky top-0 z-sticky border-b border-border bg-background/80 backdrop-blur">
        <nav className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6" aria-label="Main">
          <Link to="/" className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="FlowBoard home">
            <Logo />
          </Link>
          <div className="ml-auto flex items-center gap-2">
            <ThemeSwitcher />
            <Button asChild variant="ghost" className="hidden sm:inline-flex">
              <Link to="/login">Sign in</Link>
            </Button>
            <Button asChild>
              <Link to="/register">Get started</Link>
            </Button>
          </div>
        </nav>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:py-24">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-sm text-secondary">
              <span className="size-2 animate-pulse rounded-full bg-success" aria-hidden />
              Open source · free forever
            </p>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight sm:text-5xl">
              The Kanban board your whole team edits <span className="text-brand-text">at the same time</span>.
            </h1>
            <p className="mt-4 max-w-xl text-lg text-secondary">
              FlowBoard is a fast, real-time board for planning anything: live cursors, six views, rules that run themselves, and a workspace admin console. Everything a paid plan gives you, for free.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {tryDemo}
              <Button asChild size="lg" variant="outline">
                <Link to="/register">Create a free account</Link>
              </Button>
            </div>
            <p className="mt-3 text-sm text-muted">No sign-up needed for the demo. Open it in two windows to watch changes sync.</p>
          </div>
          <ProductShot />
        </section>

        <section aria-labelledby="features" className="border-t border-border bg-surface-sunken/50">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 id="features" className="text-3xl font-semibold tracking-tight">
              Built for teams that move fast
            </h2>
            <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((f) => (
                <li key={f.title} className="rounded-lg border border-border bg-surface p-6 shadow-sm transition-[transform,box-shadow] duration-fast hover:-translate-y-0.5 hover:shadow-md">
                  <span className="grid size-10 place-items-center rounded-md bg-brand-50 text-brand-text">
                    <f.icon className="size-5" aria-hidden />
                  </span>
                  <h3 className="mt-4 text-lg font-semibold">{f.title}</h3>
                  <p className="mt-2 text-sm text-secondary">{f.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="compare" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 id="compare" className="text-3xl font-semibold tracking-tight">
            FlowBoard vs Trello’s paid plans
          </h2>
          <p className="mt-2 text-secondary">Plan details as published by Trello; check their pricing page for the latest.</p>
          <div className="mt-8 overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
            <table className="w-full min-w-[560px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border text-sm">
                  <th scope="col" className="p-4 font-medium text-secondary">
                    Feature
                  </th>
                  <th scope="col" className="bg-brand-50/60 p-4 text-center font-semibold text-brand-text">
                    FlowBoard
                  </th>
                  <th scope="col" className="p-4 text-center font-medium text-secondary">
                    Trello Standard
                  </th>
                  <th scope="col" className="p-4 text-center font-medium text-secondary">
                    Trello Premium
                  </th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON.map((row) => (
                  <tr key={row.feature} className="border-b border-border last:border-0">
                    <th scope="row" className="p-4 text-sm font-medium">
                      {row.feature}
                    </th>
                    <td className="bg-brand-50/60 p-4 text-center">
                      <CellValue value={row.us} label="FlowBoard" />
                    </td>
                    <td className="p-4 text-center">
                      <CellValue value={row.standard} label="Trello Standard" />
                    </td>
                    <td className="p-4 text-center">
                      <CellValue value={row.premium} label="Trello Premium" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="flex flex-col items-center gap-4 rounded-xl bg-brand-600 px-6 py-12 text-center text-on-brand shadow-lg">
            <Users className="size-8" aria-hidden />
            <h2 className="text-3xl font-semibold tracking-tight">See it sync in under 10 seconds</h2>
            <p className="max-w-lg text-on-brand/90">Open the demo in two browser windows and drag a card in one. It moves in the other before you let go.</p>
            <Button size="lg" variant="secondary" onClick={() => demo.mutate()} loading={demo.isPending}>
              Try the live demo
              <ArrowRight />
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-secondary sm:flex-row sm:items-center sm:px-6">
          <Logo className="opacity-80" />
          <p className="sm:ml-4">Real-time Kanban for teams. Free forever.</p>
          <nav aria-label="Footer" className="flex gap-4 sm:ml-auto">
            <Link to="/login" className="hover:text-primary">
              Sign in
            </Link>
            <Link to="/register" className="hover:text-primary">
              Create account
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

/** A looping, CSS-only mock of the board: a card travels from Doing to Done while a cursor follows it. */
function ProductShot() {
  const col = 'flex w-36 shrink-0 flex-col gap-2 rounded-lg bg-surface-sunken p-2 sm:w-40';
  const card = 'rounded-md border border-border bg-surface p-2 text-xs shadow-sm';
  const bar = (c: string) => <span className={cn('mb-1.5 block h-1.5 w-8 rounded-full', c)} />;
  return (
    <figure className="relative" aria-label="FlowBoard board with a card moving between lists in real time">
      <div className="overflow-hidden rounded-xl border border-border bg-gradient-to-br from-brand-500 to-brand-800 p-3 shadow-xl" aria-hidden>
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          Product launch
          <span className="ml-auto flex -space-x-1.5">
            {['bg-label-pink', 'bg-label-sky', 'bg-label-lime'].map((c) => (
              <span key={c} className={cn('size-5 rounded-full ring-2 ring-white/80', c)} />
            ))}
          </span>
        </div>
        <div className="relative flex gap-3 overflow-hidden">
          <div className={col}>
            <span className="px-1 text-xs font-semibold text-primary">To do</span>
            <div className={card}>
              {bar('bg-label-purple')}Write launch post
            </div>
            <div className={card}>
              {bar('bg-label-yellow')}Record demo GIF
            </div>
          </div>
          <div className={col}>
            <span className="px-1 text-xs font-semibold text-primary">Doing</span>
            <div className={card}>
              {bar('bg-label-blue')}Pricing page
            </div>
            <div className="h-[58px]" />
          </div>
          <div className={col}>
            <span className="px-1 text-xs font-semibold text-primary">Done</span>
            <div className={card}>
              {bar('bg-label-green')}Beta feedback
            </div>
            <div className="h-[58px]" />
          </div>
          {/* The travelling card + a teammate's cursor. */}
          <div className="absolute left-[calc(9rem+0.75rem)] top-[104px] w-36 animate-[landing-move_6s_ease-in-out_infinite] sm:left-[calc(10rem+0.75rem)] sm:w-40">
            <div className={cn(card, 'rotate-1 shadow-lg ring-2 ring-label-pink')}>
              {bar('bg-label-red')}Ship v1.0
            </div>
            <span className="absolute -bottom-5 right-2 flex items-center gap-1">
              <svg viewBox="0 0 16 16" className="size-4 fill-label-pink drop-shadow">
                <path d="M1 1l5 14 2-6 6-2z" />
              </svg>
              <span className="rounded-full bg-label-pink px-1.5 text-[10px] font-semibold text-black">Maya</span>
            </span>
          </div>
        </div>
      </div>
    </figure>
  );
}
