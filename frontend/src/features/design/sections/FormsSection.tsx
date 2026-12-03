import { Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Calendar } from '@/components/ui/calendar';
import { Section, Specimen } from '../Section';

function Field({ id, label, hint, error, children }: {
  id: string; label: string; hint?: string; error?: string; children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-text">{error}</p>
      ) : hint ? (
        <p className="text-sm text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function FormsSection() {
  const [due, setDue] = useState<Date | null>(null);
  const [day, setDay] = useState<Date | undefined>(new Date());
  const [checked, setChecked] = useState<boolean | 'indeterminate'>('indeterminate');

  return (
    <Section id="forms" title="Form controls" description="Inputs share one field style: hover, focus ring, invalid and disabled states.">
      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Text inputs" className="grid grid-cols-1 gap-4">
          <Field id="f-title" label="Card title" hint="Shown on the board.">
            <Input id="f-title" placeholder="e.g. Write release notes" />
          </Field>
          <Field id="f-search" label="Search">
            <Input id="f-search" leadingIcon={<Search />} placeholder="Search cards…" />
          </Field>
          <Field id="f-email" label="Email" error="Enter a valid email address.">
            <Input id="f-email" defaultValue="sam@" aria-invalid aria-describedby="f-email-error" />
          </Field>
          <Field id="f-disabled" label="Workspace URL">
            <Input id="f-disabled" value="flowboard.app/acme" disabled readOnly />
          </Field>
          <div className="flex items-center gap-2">
            <Input inputSize="sm" placeholder="Small" />
            <Input placeholder="Medium" />
            <Input inputSize="lg" placeholder="Large" />
          </div>
        </Specimen>

        <Specimen title="Textarea, select, date" className="grid grid-cols-1 gap-4">
          <Field id="f-desc" label="Description">
            <Textarea id="f-desc" placeholder="Add more detail…" />
          </Field>
          <Field id="f-priority" label="Priority">
            <Select defaultValue="medium">
              <SelectTrigger id="f-priority">
                <SelectValue placeholder="Choose priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Priority</SelectLabel>
                  <SelectItem value="urgent">Urgent</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                </SelectGroup>
                <SelectSeparator />
                <SelectItem value="none" disabled>No priority (disabled)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field id="f-due" label="Due date" hint="Quick picks at the top of the popover.">
            <DatePicker id="f-due" value={due} onChange={setDue} />
          </Field>
          <Field id="f-due-disabled" label="Start date (disabled)">
            <DatePicker id="f-due-disabled" value={null} onChange={() => {}} disabled />
          </Field>
        </Specimen>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Checkbox & switch" className="grid grid-cols-1 gap-3">
          <div className="flex items-center gap-2">
            <Checkbox id="c1" checked={checked} onCheckedChange={setChecked} />
            <Label htmlFor="c1">Select all (indeterminate → click)</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="c2" defaultChecked />
            <Label htmlFor="c2">Watch this card</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="c3" disabled />
            <Label htmlFor="c3">Disabled</Label>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
            <div>
              <Label htmlFor="s1">Email notifications</Label>
              <p className="text-sm text-muted">Get a digest of activity on your boards.</p>
            </div>
            <Switch id="s1" defaultChecked />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="s2" disabled />
            <Label htmlFor="s2">Disabled switch</Label>
          </div>
        </Specimen>

        <Specimen title="Calendar (inline)">
          <Calendar mode="single" selected={day} onSelect={setDay} className="rounded-md border border-border" />
        </Specimen>
      </div>
    </Section>
  );
}
