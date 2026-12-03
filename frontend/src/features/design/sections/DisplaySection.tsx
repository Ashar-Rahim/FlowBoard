import { CheckCircle2, Columns3, List, CalendarDays } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { AvatarGroup } from '@/components/ui/avatar-group';
import { Badge } from '@/components/ui/badge';
import { Kbd } from '@/components/ui/kbd';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Section, Specimen } from '../Section';

export const DEMO_USERS = [
  'Maya Chen', 'Jonas Weber', 'Priya Natarajan', 'Leo Martins', 'Amara Okafor', 'Sofia Rossi', 'Kenji Watanabe',
].map((name, i) => ({ id: i, name }));

const activity = Array.from({ length: 20 }, (_, i) => ({
  id: i,
  who: DEMO_USERS[i % DEMO_USERS.length]!.name,
  what: ['moved a card to Done', 'commented on “Pricing page”', 'added the label Design', 'set a due date'][i % 4]!,
}));

export function DisplaySection() {
  return (
    <Section id="display" title="Data display" description="Tabs, avatars, badges, keyboard hints, separators and scroll areas.">
      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Tabs — segmented & underline" className="flex-col items-stretch gap-6">
          <Tabs defaultValue="board">
            <TabsList>
              <TabsTrigger value="board"><Columns3 />Board</TabsTrigger>
              <TabsTrigger value="list"><List />List</TabsTrigger>
              <TabsTrigger value="calendar"><CalendarDays />Calendar</TabsTrigger>
              <TabsTrigger value="map" disabled>Map</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs defaultValue="comments">
            <TabsList variant="underline">
              <TabsTrigger value="comments">Comments</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
            <TabsContent value="comments" className="text-secondary">No comments yet.</TabsContent>
            <TabsContent value="activity" className="text-secondary">12 events this week.</TabsContent>
            <TabsContent value="history" className="text-secondary">Created 3 days ago.</TabsContent>
          </Tabs>
        </Specimen>

        <Specimen title="Avatar & AvatarGroup" className="flex-col items-start gap-5">
          <div className="flex items-end gap-3">
            {(['xs', 'sm', 'md', 'lg', 'xl'] as const).map((s, i) => (
              <Avatar key={s} size={s} name={DEMO_USERS[i]!.name} />
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Avatar name="Maya Chen" status="online" />
            <Avatar name="Jonas Weber" status="away" />
            <Avatar name="Leo Martins" status="offline" />
            <Avatar name="Broken Image" src="/does-not-exist.png" />
          </div>
          <div className="flex items-center gap-6">
            <AvatarGroup users={DEMO_USERS} max={4} />
            <AvatarGroup users={DEMO_USERS.slice(0, 3)} size="md" />
          </div>
        </Specimen>

        <Specimen title="Badge" className="flex-col items-start gap-3">
          <div className="flex flex-wrap gap-2">
            <Badge>Neutral</Badge>
            <Badge variant="brand">Brand</Badge>
            <Badge variant="success"><CheckCircle2 />Done</Badge>
            <Badge variant="warning">Due soon</Badge>
            <Badge variant="danger">Overdue</Badge>
            <Badge variant="info">Info</Badge>
            <Badge variant="outline">Outline</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge size="md" variant="brand" dot>Pro feature</Badge>
            <Badge size="md" color="pink" dot>Design</Badge>
            <Badge size="md" color="sky">Frontend</Badge>
          </div>
        </Specimen>

        <Specimen title="Kbd & Separator" className="flex-col items-start gap-4">
          <div className="flex flex-wrap items-center gap-3 text-sm text-secondary">
            <span className="flex items-center gap-1.5">Command palette <Kbd keys={['⌘', 'K']} /></span>
            <span className="flex items-center gap-1.5">New card <Kbd>C</Kbd></span>
            <span className="flex items-center gap-1.5">Close <Kbd>Esc</Kbd></span>
          </div>
          <Separator />
          <div className="flex h-5 items-center gap-3 text-sm text-secondary">
            <span>Board</span><Separator orientation="vertical" /><span>List</span><Separator orientation="vertical" /><span>Calendar</span>
          </div>
        </Specimen>
      </div>

      <Specimen title="ScrollArea">
        <ScrollArea className="h-56 w-full max-w-md rounded-md border border-border">
          <ul className="divide-y divide-border">
            {activity.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2.5">
                <Avatar size="sm" name={a.who} />
                <span className="text-sm text-secondary"><span className="font-medium text-primary">{a.who}</span> {a.what}</span>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </Specimen>
    </Section>
  );
}
