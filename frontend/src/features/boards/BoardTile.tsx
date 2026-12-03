import { Lock, Plus, Star } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Board } from '@/api/types';
import { boardBackgroundStyle } from '@/lib/backgrounds';
import { boardPath, cn } from '@/lib/utils';
import { recentBoard, useUiStore } from '@/stores/ui';
import { useToggleStar } from './api';

/** A 16:9 board tile: background, title, and a star that appears on hover (or stays when starred). */
export function BoardTile({ board, className }: { board: Board; className?: string }) {
  const star = useToggleStar();
  const starred = !!board.is_starred;
  const pushRecent = useUiStore((s) => s.pushRecent);

  return (
    <div className={cn('group relative aspect-video overflow-hidden rounded-lg shadow-sm transition-shadow duration-fast hover:shadow-md', className)} style={boardBackgroundStyle(board)}>
      <Link
        to={boardPath(board)}
        onClick={() => pushRecent(recentBoard(board))}
        className="absolute inset-0 flex flex-col justify-between rounded-lg bg-gradient-to-b from-black/40 via-black/10 to-black/0 p-3 text-white transition-colors duration-fast hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span className="line-clamp-2 pr-7 text-base font-semibold leading-snug drop-shadow-sm">{board.title}</span>
        <span className="flex items-center gap-1.5 text-xs text-white/85">
          {board.visibility === 'private' && <Lock className="size-3" aria-label="Private" />}
          {board.is_template && <span className="rounded-sm bg-white/25 px-1.5 py-0.5 font-medium">Template</span>}
          {board.closed_at && <span className="rounded-sm bg-black/30 px-1.5 py-0.5 font-medium">Closed</span>}
        </span>
      </Link>
      <button
        type="button"
        onClick={() => star.mutate({ board, starred: !starred })}
        aria-label={starred ? `Unstar ${board.title}` : `Star ${board.title}`}
        aria-pressed={starred}
        className={cn(
          'absolute right-2 top-2 grid size-7 place-items-center rounded-md text-white transition-[opacity,transform,background-color] duration-fast hover:scale-110 hover:bg-black/25',
          'focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
          starred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100',
        )}
      >
        <Star className={cn('size-4 drop-shadow', starred && 'fill-warning text-warning')} />
      </button>
    </div>
  );
}

export function NewBoardTile({ onClick, label = 'Create new board' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex aspect-video flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface text-secondary transition-colors duration-fast hover:border-brand-400 hover:bg-brand-50 hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="grid size-8 place-items-center rounded-full bg-subtle">
        <Plus className="size-4" />
      </span>
      <span className="text-base font-medium">{label}</span>
    </button>
  );
}

/** Responsive grid: 1 column on phones, up to 5 on wide screens. */
export function BoardGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5', className)}>{children}</div>;
}
