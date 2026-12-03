import * as RadioGroup from '@radix-ui/react-radio-group';
import { Check, ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { toast } from '@/components/ui/sonner';
import { GRADIENT_KEYS, GRADIENTS, SOLID_COLORS, type BackgroundChoice } from '@/lib/backgrounds';
import { cn } from '@/lib/utils';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

export function choiceValue(choice: BackgroundChoice): string {
  if (choice.kind === 'gradient') return `g:${choice.key}`;
  if (choice.kind === 'color') return `c:${choice.value}`;
  return 'image';
}

function Swatch({ value, label, style, className }: { value: string; label: string; style: CSSProperties; className?: string }) {
  return (
    <RadioGroup.Item
      value={value}
      aria-label={label}
      title={label}
      style={style}
      className={cn(
        'group relative grid place-items-center overflow-hidden rounded-md shadow-sm outline-none ring-offset-2 ring-offset-surface-raised transition-transform duration-fast hover:scale-[1.04]',
        'focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:ring-2 data-[state=checked]:ring-brand-500',
        className,
      )}
    >
      <RadioGroup.Indicator className="grid size-5 place-items-center rounded-full bg-black/35 text-white">
        <Check className="size-3.5" strokeWidth={3} />
      </RadioGroup.Indicator>
    </RadioGroup.Item>
  );
}

interface BackgroundPickerProps {
  value: BackgroundChoice;
  onChange: (choice: BackgroundChoice) => void;
}

/** 12 gradients, 8 colours and an image upload, as one keyboard-navigable radio group. */
export function BackgroundPicker({ value, onChange }: BackgroundPickerProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  // Remember the uploaded image while another swatch is selected, so it can be picked again.
  const [lastImage, setLastImage] = useState<Extract<BackgroundChoice, { kind: 'image' }> | null>(value.kind === 'image' ? value : null);
  const image = value.kind === 'image' ? value : lastImage;

  // Free the preview's object URL when it is replaced or the picker goes away.
  useEffect(() => {
    const url = lastImage?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [lastImage]);

  const pick = (v: string) => {
    if (v === 'image') {
      if (image) onChange(image);
    } else if (v.startsWith('g:')) {
      onChange({ kind: 'gradient', key: v.slice(2) as keyof typeof GRADIENTS });
    } else {
      onChange({ kind: 'color', value: v.slice(2) });
    }
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      toast.error('Use a JPEG, PNG, GIF or WebP image.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error('That image is larger than 10 MB.');
      return;
    }
    const next = { kind: 'image' as const, file, previewUrl: URL.createObjectURL(file) };
    setLastImage(next);
    onChange(next);
  };

  return (
    <RadioGroup.Root value={choiceValue(value)} onValueChange={pick} aria-label="Board background" className="flex flex-col gap-3" loop>
      <div>
        <div className="mb-1.5 text-xs font-medium text-muted">Gradients</div>
        <div className="grid grid-cols-6 gap-2">
          {GRADIENT_KEYS.map((key) => (
            <Swatch key={key} value={`g:${key}`} label={`${GRADIENTS[key].name} gradient`} style={{ backgroundImage: GRADIENTS[key].css }} className="aspect-[4/3]" />
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-xs font-medium text-muted">Colors</div>
        <div className="grid grid-cols-8 gap-2">
          {SOLID_COLORS.map((c) => (
            <Swatch key={c.value} value={`c:${c.value}`} label={c.name} style={{ backgroundColor: c.value }} className="aspect-square" />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {image ? (
          <Swatch
            value="image"
            label={`Image: ${image.file.name}`}
            style={{ backgroundImage: `url("${image.previewUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' }}
            className="h-10 w-16"
          />
        ) : (
          // Not a radio until there is an image: arrowing onto it must not open a file dialog.
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label="Upload an image"
            className="grid h-10 w-16 place-items-center rounded-md border border-dashed border-border-strong bg-surface-sunken text-muted transition-colors duration-fast hover:border-brand-400 hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ImagePlus className="size-4" />
          </button>
        )}
        <div className="min-w-0 text-sm">
          {image ? (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="rounded-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Choose another image
            </button>
          ) : (
            <div className="font-medium text-secondary">Upload an image</div>
          )}
          <div className="truncate text-xs text-muted">{image ? image.file.name : 'JPEG, PNG, GIF or WebP, up to 10 MB'}</div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
    </RadioGroup.Root>
  );
}

/** A miniature board with the chosen background and title. */
export function BoardPreview({ style, title }: { style: CSSProperties; title: string }) {
  return (
    <div className="relative aspect-[16/9] w-full overflow-hidden rounded-lg shadow-md" style={style} aria-hidden>
      <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-transparent" />
      <div className="relative flex h-full flex-col p-3">
        <div className="truncate text-sm font-semibold text-white drop-shadow">{title || 'Untitled board'}</div>
        <div className="mt-2 flex flex-1 gap-2">
          {[3, 2, 1].map((cards, i) => (
            <div key={i} className="flex w-1/4 flex-col gap-1.5 self-start rounded-md bg-white/80 p-1.5 backdrop-blur-sm dark:bg-black/45">
              <div className="h-1.5 w-1/2 rounded-full bg-black/20 dark:bg-white/30" />
              {Array.from({ length: cards }).map((_, j) => (
                <div key={j} className="h-4 rounded-[3px] bg-white shadow-sm dark:bg-white/15" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
