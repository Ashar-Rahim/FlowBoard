import { Section, Specimen, Swatch } from '../Section';

const surfaces = [
  ['bg-background', 'background', 'App canvas'],
  ['bg-surface', 'surface', 'Cards, panels'],
  ['bg-surface-raised', 'surface-raised', 'Popovers, modals'],
  ['bg-surface-sunken', 'surface-sunken', 'Columns, wells'],
  ['bg-subtle', 'subtle', 'Hover'],
  ['bg-subtle-strong', 'subtle-strong', 'Pressed'],
  ['bg-border', 'border', 'Dividers'],
  ['bg-border-strong', 'border-strong', 'Inputs'],
] as const;

const brand = [
  ['bg-brand-50', '50'], ['bg-brand-100', '100'], ['bg-brand-200', '200'], ['bg-brand-300', '300'],
  ['bg-brand-400', '400'], ['bg-brand-500', '500'], ['bg-brand-600', '600'], ['bg-brand-700', '700'],
  ['bg-brand-800', '800'], ['bg-brand-900', '900'],
] as const;

const semantic = [
  ['success', 'bg-success', 'bg-success-subtle text-success-text'],
  ['warning', 'bg-warning', 'bg-warning-subtle text-warning-text'],
  ['danger', 'bg-danger', 'bg-danger-subtle text-danger-text'],
  ['info', 'bg-info', 'bg-info-subtle text-info-text'],
] as const;

export function ColorsSection() {
  return (
    <Section
      id="colors"
      title="Colour"
      description="Neutral gray UI, one indigo accent, semantic colours for status. Every token switches with the theme — components never use raw colour values."
    >
      <Specimen title="Surfaces & borders" className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
        {surfaces.map(([cls, name, note]) => (
          <Swatch key={name} className={cls} name={name} note={note} />
        ))}
      </Specimen>

      <Specimen title="Text" className="flex-col items-start gap-2">
        <p className="text-lg text-primary">text-primary — titles and body copy</p>
        <p className="text-lg text-secondary">text-secondary — supporting text, descriptions</p>
        <p className="text-lg text-muted">text-muted — placeholders, metadata, timestamps</p>
        <p className="text-lg text-brand-text">text-brand-text — links and accents</p>
      </Specimen>

      <Specimen title="Brand (indigo) — semantic scale, same role per step in both themes" className="grid grid-cols-5 gap-3 sm:grid-cols-10">
        {brand.map(([cls, step]) => (
          <Swatch key={step} className={cls} name={step} />
        ))}
      </Specimen>

      <Specimen title="Semantic" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {semantic.map(([name, solid, subtle]) => (
          <div key={name} className="flex flex-col gap-2">
            <div className={`h-10 rounded-md ${solid}`} />
            <div className={`rounded-md px-3 py-2 text-sm font-medium ${subtle}`}>{name} message</div>
          </div>
        ))}
      </Specimen>
    </Section>
  );
}
