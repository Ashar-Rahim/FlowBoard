/**
 * Product illustrations drawn with SVG and theme tokens (fill-surface, stroke-border…),
 * so they follow light and dark themes without separate assets.
 */
import { cn } from '@/lib/utils';

interface IllustrationProps {
  className?: string;
}

/** One card in a column: a cover strip, two text lines, avatar dot. */
function MiniCard({ x, y, w = 92, cover, lines = 2, avatar }: { x: number; y: number; w?: number; cover?: string; lines?: 1 | 2; avatar?: string }) {
  const h = cover ? 50 : 38;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={6} className="fill-surface stroke-border" strokeWidth={1} />
      {cover && <rect x={x} y={y} width={w} height={10} rx={6} className={cover} />}
      {cover && <rect x={x} y={y + 5} width={w} height={6} className={cover} />}
      <rect x={x + 8} y={y + (cover ? 18 : 10)} width={w * 0.62} height={5} rx={2.5} className="fill-subtle-strong" />
      {lines === 2 && <rect x={x + 8} y={y + (cover ? 28 : 20)} width={w * 0.4} height={5} rx={2.5} className="fill-subtle" />}
      {avatar && <circle cx={x + w - 12} cy={y + h - 10} r={5} className={avatar} />}
    </g>
  );
}

/** A stylised board with three columns, for the auth brand panel. */
export function BoardIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 360 260" className={cn('h-auto w-full', className)} role="img" aria-label="A FlowBoard board with cards in three columns">
      <defs>
        <linearGradient id="fb-board-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" className="[stop-color:rgb(var(--brand-500))]" />
          <stop offset="100%" className="[stop-color:rgb(var(--brand-700))]" />
        </linearGradient>
      </defs>
      {/* window */}
      <rect x={4} y={4} width={352} height={252} rx={14} fill="url(#fb-board-bg)" />
      <rect x={4} y={4} width={352} height={30} rx={14} className="fill-black/10" />
      <circle cx={22} cy={19} r={4} className="fill-white/50" />
      <circle cx={36} cy={19} r={4} className="fill-white/35" />
      <circle cx={50} cy={19} r={4} className="fill-white/25" />
      <rect x={70} y={14} width={90} height={10} rx={5} className="fill-white/30" />

      {/* columns */}
      {[0, 1, 2].map((i) => (
        <rect key={i} x={16 + i * 114} y={46} width={108} height={i === 1 ? 196 : i === 0 ? 168 : 128} rx={10} className="fill-surface-sunken/90" />
      ))}
      {[0, 1, 2].map((i) => (
        <rect key={`t${i}`} x={26 + i * 114} y={56} width={44} height={6} rx={3} className="fill-subtle-strong" />
      ))}

      <MiniCard x={24} y={70} cover="fill-label-green" avatar="fill-label-blue" />
      <MiniCard x={24} y={126} lines={1} avatar="fill-label-pink" />
      <MiniCard x={24} y={170} />

      <MiniCard x={138} y={70} avatar="fill-label-orange" />
      {/* the card being dragged */}
      <g className="origin-center" transform="rotate(-4 184 150)">
        <rect x={142} y={118} width={92} height={52} rx={6} className="fill-black/10" transform="translate(3 5)" />
        <MiniCard x={142} y={116} cover="fill-label-purple" avatar="fill-label-green" />
      </g>
      <rect x={138} y={176} width={92} height={40} rx={6} className="fill-brand-100 stroke-brand-300" strokeDasharray="4 3" />

      <MiniCard x={252} y={70} cover="fill-label-sky" />
      <MiniCard x={252} y={126} lines={1} avatar="fill-label-yellow" />

      {/* cursor */}
      <path d="M232 160 l0 18 l5 -5 l4 9 l4 -2 l-4 -9 l7 0 z" className="fill-white stroke-black/40" strokeWidth={1} />
    </svg>
  );
}

/** 404: a board column with a dashed gap where a card used to be. */
export function LostCardIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 280 200" className={cn('h-auto w-full', className)} aria-hidden>
      <ellipse cx={140} cy={188} rx={110} ry={8} className="fill-subtle" />
      <rect x={30} y={20} width={104} height={160} rx={12} className="fill-surface-sunken stroke-border" />
      <rect x={42} y={32} width={40} height={6} rx={3} className="fill-subtle-strong" />
      <MiniCard x={40} y={48} w={84} cover="fill-label-blue" avatar="fill-label-pink" />
      <rect x={40} y={106} width={84} height={50} rx={6} className="fill-transparent stroke-border-strong" strokeDasharray="5 4" />
      <text x={82} y={137} textAnchor="middle" className="fill-subtle-strong text-[22px] font-semibold">?</text>

      {/* the lost card, drifting away */}
      <g transform="rotate(12 205 92)">
        <rect x={160} y={60} width={92} height={56} rx={8} className="fill-surface stroke-border" />
        <rect x={160} y={60} width={92} height={10} rx={6} className="fill-brand-400" />
        <rect x={160} y={65} width={92} height={6} className="fill-brand-400" />
        <rect x={170} y={80} width={56} height={5} rx={2.5} className="fill-subtle-strong" />
        <rect x={170} y={92} width={36} height={5} rx={2.5} className="fill-subtle" />
      </g>
      <path d="M150 128 q 14 -6 22 -24" className="fill-none stroke-border-strong" strokeWidth={1.5} strokeDasharray="3 4" strokeLinecap="round" />
    </svg>
  );
}

/** Error boundary: a card with a broken corner and a warning badge. */
export function BrokenCardIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 240 180" className={cn('h-auto w-full', className)} aria-hidden>
      <ellipse cx={120} cy={168} rx={90} ry={7} className="fill-subtle" />
      <path d="M50 40 h120 a10 10 0 0 1 10 10 v50 l-14 8 l10 10 l-6 30 h-120 a10 10 0 0 1 -10 -10 v-88 a10 10 0 0 1 10 -10 z" className="fill-surface stroke-border" />
      <rect x={58} y={56} width={80} height={7} rx={3.5} className="fill-subtle-strong" />
      <rect x={58} y={72} width={56} height={7} rx={3.5} className="fill-subtle" />
      <rect x={58} y={120} width={36} height={14} rx={4} className="fill-danger-subtle" />
      <path d="M190 104 l14 -6 l-8 14 l12 4 l-16 6" className="fill-surface stroke-border" />
      <circle cx={176} cy={42} r={18} className="fill-danger" />
      <rect x={174} y={32} width={4} height={13} rx={2} className="fill-white" />
      <circle cx={176} cy={51} r={2.4} className="fill-white" />
    </svg>
  );
}

/** Empty workspace: an empty board frame with a "+" tile. */
export function EmptyBoardsIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 260 160" className={cn('h-auto w-full', className)} aria-hidden>
      <ellipse cx={130} cy={150} rx={100} ry={7} className="fill-subtle" />
      <rect x={20} y={20} width={100} height={60} rx={10} className="fill-brand-100" />
      <rect x={30} y={30} width={40} height={6} rx={3} className="fill-brand-300" />
      <rect x={140} y={20} width={100} height={60} rx={10} className="fill-label-green-bg" />
      <rect x={150} y={30} width={50} height={6} rx={3} className="fill-label-green/50" />
      <rect x={20} y={92} width={100} height={52} rx={10} className="fill-label-orange-bg" />
      <rect x={30} y={102} width={36} height={6} rx={3} className="fill-label-orange/50" />
      <rect x={140} y={92} width={100} height={52} rx={10} className="fill-surface stroke-brand-400" strokeWidth={1.5} strokeDasharray="6 5" />
      <circle cx={190} cy={118} r={13} className="fill-brand-600" />
      <path d="M190 112 v12 M184 118 h12" className="stroke-white" strokeWidth={2.2} strokeLinecap="round" />
    </svg>
  );
}

/** Nothing due: a checklist with every box ticked. */
export function AllClearIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 200 120" className={cn('h-auto w-full', className)} aria-hidden>
      <rect x={40} y={10} width={120} height={100} rx={10} className="fill-surface stroke-border" />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x={54} y={26 + i * 26} width={14} height={14} rx={4} className="fill-success" />
          <path d={`M57.5 ${33 + i * 26} l3 3 l5 -6`} className="fill-none stroke-white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <rect x={76} y={30 + i * 26} width={i === 1 ? 52 : 68} height={6} rx={3} className="fill-subtle-strong" />
        </g>
      ))}
    </svg>
  );
}
