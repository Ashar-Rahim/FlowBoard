import { Section, Specimen } from '../Section';

const type = [
  ['text-3xl font-semibold', '3xl · 28/36 · Page titles'],
  ['text-2xl font-semibold', '2xl · 22/30 · Section titles'],
  ['text-xl font-semibold', 'xl · 18/28 · Dialog titles'],
  ['text-lg font-medium', 'lg · 16/24 · Card detail title'],
  ['text-base', 'base · 14/20 · Body (default)'],
  ['text-sm', 'sm · 13/20 · Secondary UI'],
  ['text-xs', 'xs · 12/16 · Metadata'],
  ['text-2xs font-medium uppercase tracking-wide', '2xs · 11/16 · Overlines'],
] as const;

const radii = [['rounded-sm', 'sm · 6px'], ['rounded-md', 'md · 8px'], ['rounded-lg', 'lg · 12px'], ['rounded-full', 'full']] as const;
const shadows = [['shadow-sm', 'sm · resting'], ['shadow-md', 'md · card hover'], ['shadow-lg', 'lg · modals, popovers']] as const;
const zIndex = [
  ['raised', 10], ['sticky', 20], ['header', 30], ['overlay', 40],
  ['modal', 50], ['popover', 60], ['toast', 70], ['tooltip', 80],
] as const;
const spacing = [4, 8, 12, 16, 24, 32, 48, 64] as const;
const spacingClass: Record<(typeof spacing)[number], string> = {
  4: 'w-1', 8: 'w-2', 12: 'w-3', 16: 'w-4', 24: 'w-6', 32: 'w-8', 48: 'w-12', 64: 'w-16',
};

export function FoundationsSection() {
  return (
    <Section id="foundations" title="Foundations" description="Inter, 14px base, 8px spacing grid, three radii, three elevations.">
      <Specimen title="Type scale" className="flex-col items-start gap-3">
        {type.map(([cls, note]) => (
          <div key={note} className="flex w-full flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-6">
            <span className="w-56 shrink-0 font-mono text-xs text-muted">{note}</span>
            <span className={`${cls} text-primary`}>Ship the roadmap by Friday</span>
          </div>
        ))}
      </Specimen>

      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Radius" className="gap-6">
          {radii.map(([cls, name]) => (
            <div key={name} className="flex flex-col items-center gap-2">
              <div className={`size-16 border border-border-strong bg-brand-50 ${cls}`} />
              <span className="font-mono text-xs text-secondary">{name}</span>
            </div>
          ))}
        </Specimen>
        <Specimen title="Elevation" className="gap-6 bg-background">
          {shadows.map(([cls, name]) => (
            <div key={name} className="flex flex-col items-center gap-2">
              <div className={`size-16 rounded-md border border-border bg-surface ${cls}`} />
              <span className="font-mono text-xs text-secondary">{name}</span>
            </div>
          ))}
        </Specimen>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Spacing (8px grid, 4px half-step)" className="flex-col items-start gap-2">
          {spacing.map((px) => (
            <div key={px} className="flex items-center gap-3">
              <span className="w-10 font-mono text-xs text-muted">{px}px</span>
              <div className={`h-3 rounded-sm bg-brand-400 ${spacingClass[px]}`} />
            </div>
          ))}
        </Specimen>
        <Specimen title="Z-index scale" className="grid grid-cols-2 gap-2">
          {zIndex.map(([name, z]) => (
            <div key={name} className="flex items-center justify-between rounded-sm bg-surface-sunken px-3 py-1.5 font-mono text-xs">
              <span className="text-primary">z-{name}</span>
              <span className="text-muted">{z}</span>
            </div>
          ))}
        </Specimen>
      </div>
    </Section>
  );
}
