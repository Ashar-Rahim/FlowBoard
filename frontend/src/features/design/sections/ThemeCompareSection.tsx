import { Calendar, MessageSquare, Paperclip } from 'lucide-react';
import { AvatarGroup } from '@/components/ui/avatar-group';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { LABEL_COLORS, LABEL_COLOR_NAMES } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { Section } from '../Section';
import { DEMO_USERS } from './DisplaySection';

/** Static composition rendered inside a theme-scoped wrapper (.light / .dark). */
function Preview({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <div className={cn(theme, 'flex flex-col gap-4 rounded-lg border border-border bg-background p-5 text-primary')}>
      <div className="text-2xs font-medium uppercase tracking-wide text-muted">{theme} theme</div>
      <div className="rounded-lg bg-surface-sunken p-2">
        <div className="px-1 pb-2 text-sm font-semibold">In progress <span className="font-normal text-muted">3</span></div>
        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3 shadow-sm transition-shadow hover:shadow-md">
          <div className="flex flex-wrap gap-1">
            <Badge color="purple">Design</Badge>
            <Badge color="green">Frontend</Badge>
          </div>
          <div className="text-base font-medium">Redesign onboarding flow</div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 text-xs text-muted">
              <span className="flex items-center gap-1"><Calendar className="size-3.5" />Dec 12</span>
              <span className="flex items-center gap-1"><MessageSquare className="size-3.5" />4</span>
              <span className="flex items-center gap-1"><Paperclip className="size-3.5" />2</span>
            </div>
            <AvatarGroup users={DEMO_USERS} max={2} size="xs" />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {LABEL_COLORS.map((c) => <Badge key={c} color={c}>{LABEL_COLOR_NAMES[c]}</Badge>)}
      </div>
      <Input placeholder="Add a card…" />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm">Primary</Button>
        <Button size="sm" variant="secondary">Secondary</Button>
        <Button size="sm" variant="outline">Outline</Button>
        <Button size="sm" variant="danger">Danger</Button>
        <Checkbox defaultChecked aria-label="Example checkbox" />
        <Switch defaultChecked aria-label="Example switch" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="success">Done</Badge>
        <Badge variant="warning">Due soon</Badge>
        <Badge variant="danger">Overdue</Badge>
        <Badge variant="info">Info</Badge>
      </div>
    </div>
  );
}

export function ThemeCompareSection() {
  return (
    <Section id="compare" title="Light vs dark" description="The same components, side by side. Tokens are scoped, so any subtree can force a theme.">
      <div className="grid gap-4 md:grid-cols-2">
        <Preview theme="light" />
        <Preview theme="dark" />
      </div>
    </Section>
  );
}
