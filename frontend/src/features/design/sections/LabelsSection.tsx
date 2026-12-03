import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { ColorPicker } from '@/components/ui/color-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LABEL_COLORS, LABEL_COLOR_NAMES, labelClasses, type LabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { Section, Specimen } from '../Section';

export function LabelsSection() {
  const [color, setColor] = useState<LabelColor>('purple');
  const [name, setName] = useState('Design review');

  return (
    <Section
      id="labels"
      title="Label palette"
      description="Ten colours, each with a subtle background and strong text that pass WCAG AA in both themes (enforced by tokens.test.ts), plus a solid swatch for card covers."
    >
      <Specimen title="Subtle chips" className="gap-2">
        {LABEL_COLORS.map((c) => (
          <Badge key={c} color={c} size="md">
            {LABEL_COLOR_NAMES[c]}
          </Badge>
        ))}
      </Specimen>

      <Specimen title="Solid swatches & card-cover strips" className="grid grid-cols-5 gap-3 sm:grid-cols-10">
        {LABEL_COLORS.map((c) => (
          <div key={c} className="flex flex-col gap-1.5">
            <div className={cn('h-8 rounded-md', labelClasses[c].solid)} />
            <div className={cn('h-1.5 w-10 rounded-full', labelClasses[c].solid)} />
          </div>
        ))}
      </Specimen>

      <Specimen title="ColorPicker — try arrow keys" className="items-start gap-8">
        <div className="flex w-64 flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="label-name">Label name</Label>
            <Input id="label-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <ColorPicker value={color} onChange={setColor} aria-label="Label colour" />
          <ColorPicker value={color} onChange={setColor} size="sm" aria-label="Label colour (compact)" />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm text-muted">Preview</span>
          <Badge color={color} size="md" dot>
            {name || 'Untitled'}
          </Badge>
        </div>
      </Specimen>
    </Section>
  );
}
