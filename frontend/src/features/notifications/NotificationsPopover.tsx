import { format, formatDistanceToNowStrict, isToday, isYesterday } from 'date-fns';
import { AtSign, Bell, BellOff, CheckCheck, Inbox } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Notification } from '@/api/types';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { cn, slugify } from '@/lib/utils';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from './api';
import { useNotificationPulse } from './use-user-socket';

type Tab = 'all' | 'unread' | 'mentions';

function dayLabel(date: Date) {
  if (isToday(date)) return 'Today';
  if (isYesterday(date)) return 'Yesterday';
  return format(date, 'EEEE, MMM d');
}

/** Bold the actor's name and quoted titles inside the server's plain sentence. */
export function RichMessage({ message, actor }: { message: string; actor?: string | null }) {
  const parts: ReactNode[] = [];
  let rest = message;
  if (actor && rest.startsWith(actor)) {
    parts.push(
      <strong key="actor" className="font-semibold text-primary">
        {actor}
      </strong>,
    );
    rest = rest.slice(actor.length);
  }
  // Card and board names arrive in quotes: “Title” or "Title".
  rest.split(/([“"][^”"]+[”"])/).forEach((chunk, i) => {
    if (/^[“"].+[”"]$/.test(chunk)) {
      parts.push(
        <span key={i} className="font-medium text-primary">
          {chunk.slice(1, -1)}
        </span>,
      );
    } else if (chunk) parts.push(chunk);
  });
  return <>{parts}</>;
}

/** Where a notification leads: its card over its board, else the board. */
function targetOf(n: Notification): string | null {
  if (n.board_id && n.card_id) return `/b/${n.board_id}/c/${n.card_id}`;
  if (n.board_id) return `/b/${n.board_id}/${slugify(String(n.data?.board ?? 'board'))}`;
  return null;
}

export function NotificationsPopover() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const { data: unread = 0 } = useUnreadCount();
  const pulseAt = useNotificationPulse((s) => s.at);
  const [pulsing, setPulsing] = useState(false);

  useEffect(() => {
    if (!pulseAt) return;
    setPulsing(true);
    const id = setTimeout(() => setPulsing(false), 1600);
    return () => clearTimeout(id);
  }, [pulseAt]);

  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="Notifications">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={label} className="relative">
            <Bell className={cn(pulsing && 'animate-[bell-ring_0.8s_ease-in-out]')} />
            {unread > 0 && (
              <span
                className={cn(
                  'absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-on-brand ring-2 ring-surface',
                  pulsing && 'animate-[badge-pulse_1.6s_ease-out]',
                )}
                aria-hidden
              >
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="flex max-h-[min(560px,80dvh)] w-[min(400px,calc(100vw-16px))] flex-col p-0">
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
          <h2 className="text-base font-semibold text-primary">Notifications</h2>
          <MarkAllRead disabled={!unread} />
        </div>
        <div className="px-4 pb-2">
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList className="w-full">
              <TabsTrigger value="all" className="flex-1" aria-controls="notifications-panel">
                All
              </TabsTrigger>
              <TabsTrigger value="unread" className="flex-1" aria-controls="notifications-panel">
                Unread{unread ? ` (${unread > 99 ? '99+' : unread})` : ''}
              </TabsTrigger>
              <TabsTrigger value="mentions" className="flex-1" aria-controls="notifications-panel">
                Mentions
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div id="notifications-panel" role="tabpanel" aria-label={`${tab === 'all' ? 'All' : tab === 'unread' ? 'Unread' : 'Mentions'} notifications`}>
          {open && <NotificationList tab={tab} onNavigate={() => setOpen(false)} />}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MarkAllRead({ disabled }: { disabled: boolean }) {
  const markAll = useMarkAllRead();
  return (
    <Button variant="ghost" size="sm" disabled={disabled} loading={markAll.isPending} onClick={() => markAll.mutate()}>
      <CheckCheck />
      Mark all read
    </Button>
  );
}

function NotificationList({ tab, onNavigate }: { tab: Tab; onNavigate: () => void }) {
  const query = useNotifications(tab === 'unread' ? 'unread' : 'all');
  const markRead = useMarkRead();
  const navigate = useNavigate();

  const items = useMemo(() => {
    const all = query.data?.pages.flatMap((p) => p.results) ?? [];
    return tab === 'mentions' ? all.filter((n) => n.type === 'mentioned') : all;
  }, [query.data, tab]);

  const groups = useMemo(() => {
    const out: { label: string; items: Notification[] }[] = [];
    for (const n of items) {
      const label = dayLabel(new Date(n.created_at));
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  }, [items]);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3 px-4 py-3" aria-busy>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-11/12" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState size="sm" onRetry={() => void query.refetch()} retrying={query.isFetching} />;

  if (!items.length) {
    const empty = {
      all: { icon: Inbox, title: 'You’re all caught up', text: 'Assignments, mentions and due dates will show up here.' },
      unread: { icon: BellOff, title: 'No unread notifications', text: 'Nice — you’ve seen everything.' },
      mentions: { icon: AtSign, title: 'No mentions yet', text: 'When someone @mentions you, it lands here.' },
    }[tab];
    const Icon = empty.icon;
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
        <div className="grid size-10 place-items-center rounded-full bg-subtle text-muted">
          <Icon className="size-5" />
        </div>
        <p className="font-medium text-primary">{empty.title}</p>
        <p className="text-sm text-secondary">{empty.text}</p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-2">
      {groups.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h3 className="sticky top-0 z-raised bg-surface-raised/95 px-4 py-1.5 text-xs font-medium text-muted backdrop-blur">{g.label}</h3>
          <ul>
            {g.items.map((n) => {
              const actor = n.actor?.full_name || n.actor?.email || 'FlowBot';
              const target = targetOf(n);
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.is_read) markRead.mutate(n.id);
                      if (target) {
                        onNavigate();
                        navigate(target);
                      }
                    }}
                    className={cn(
                      'relative flex w-full gap-3 px-4 py-2.5 text-left text-sm text-secondary transition-colors duration-fast hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none',
                      !n.is_read && 'bg-brand-50/50',
                    )}
                  >
                    <Avatar name={actor} src={n.actor?.avatar_url} size="md" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="line-clamp-3">
                        <RichMessage message={n.message} actor={n.actor?.full_name} />
                      </span>
                      <time dateTime={n.created_at} className="text-xs text-muted" title={format(new Date(n.created_at), 'PPpp')}>
                        {formatDistanceToNowStrict(new Date(n.created_at), { addSuffix: true })}
                      </time>
                    </span>
                    {!n.is_read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-500" aria-label="Unread" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {query.hasNextPage && (
        <div className="px-4 pt-2">
          <Button variant="ghost" size="sm" className="w-full" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            Load older
          </Button>
        </div>
      )}
    </div>
  );
}
