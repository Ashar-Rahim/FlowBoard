import { Archive, Copy, MoreHorizontal, Plus, Settings, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { Label } from '@/components/ui/label';
import { Section, Specimen } from '../Section';

const variants: NonNullable<ButtonProps['variant']>[] = ['primary', 'secondary', 'outline', 'ghost', 'danger', 'link'];
const sizes = ['sm', 'md', 'lg'] as const;

export function ButtonsSection() {
  const [loading, setLoading] = useState(false);

  const simulate = () => {
    setLoading(true);
    window.setTimeout(() => setLoading(false), 1500);
  };

  return (
    <Section
      id="buttons"
      title="Button"
      description="Five variants plus link, three sizes, icon-only sizes. Hover, focus-visible (Tab to see the ring), pressed, disabled and loading are built in."
    >
      <Specimen title="Variants × sizes" className="flex-col items-start gap-4">
        {variants.map((variant) => (
          <div key={variant} className="flex flex-wrap items-center gap-3">
            <span className="w-20 font-mono text-xs text-muted">{variant}</span>
            {sizes.map((size) => (
              <Button key={size} variant={variant} size={size}>
                {variant === 'danger' ? 'Delete board' : 'New card'}
              </Button>
            ))}
            <Button variant={variant} disabled>
              Disabled
            </Button>
          </div>
        ))}
      </Specimen>

      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="With icons">
          <Button>
            <Plus />
            Add card
          </Button>
          <Button variant="outline">
            <Copy />
            Duplicate
          </Button>
          <Button variant="danger">
            <Trash2 />
            Delete
          </Button>
        </Specimen>

        <Specimen title="Icon-only (always with a tooltip + aria-label)">
          <Tooltip content="Settings" shortcut={['G', 'S']}>
            <Button variant="ghost" size="icon" aria-label="Settings">
              <Settings />
            </Button>
          </Tooltip>
          <Tooltip content="Archive" shortcut={['E']}>
            <Button variant="outline" size="icon" aria-label="Archive">
              <Archive />
            </Button>
          </Tooltip>
          <Tooltip content="More actions">
            <Button variant="secondary" size="icon-sm" aria-label="More actions">
              <MoreHorizontal />
            </Button>
          </Tooltip>
          <Tooltip content="Add">
            <Button size="icon-lg" aria-label="Add">
              <Plus />
            </Button>
          </Tooltip>
        </Specimen>
      </div>

      <Specimen title="Loading — width is preserved, clicks are blocked" className="gap-4">
        <div className="flex items-center gap-2">
          <Switch id="btn-loading" checked={loading} onCheckedChange={setLoading} />
          <Label htmlFor="btn-loading">Loading</Label>
        </div>
        <Button loading={loading} onClick={simulate}>
          Save changes
        </Button>
        <Button variant="outline" loading={loading} onClick={simulate}>
          Invite members
        </Button>
        <Button variant="danger" size="sm" loading={loading} onClick={simulate}>
          Delete
        </Button>
      </Specimen>
    </Section>
  );
}
