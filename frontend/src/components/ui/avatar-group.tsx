import { avatarVariants, Avatar } from './avatar';
import { Tooltip } from './tooltip';
import { cn } from '@/lib/utils';

export interface AvatarGroupUser {
  id: string | number;
  name: string;
  src?: string | null;
}

interface AvatarGroupProps {
  users: AvatarGroupUser[];
  /** Avatars shown before collapsing into a "+N" chip. */
  max?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

export function AvatarGroup({ users, max = 4, size = 'sm', className }: AvatarGroupProps) {
  const visible = users.slice(0, max);
  const hidden = users.slice(max);
  return (
    <div className={cn('flex items-center -space-x-1', className)}>
      {visible.map((u) => (
        <Tooltip key={u.id} content={u.name}>
          <span className="inline-flex rounded-full ring-2 ring-surface transition-transform duration-fast hover:z-raised hover:-translate-y-0.5">
            <Avatar name={u.name} src={u.src} size={size} />
          </span>
        </Tooltip>
      ))}
      {hidden.length > 0 && (
        <Tooltip content={hidden.map((u) => u.name).join(', ')}>
          <span
            tabIndex={0}
            aria-label={`${hidden.length} more: ${hidden.map((u) => u.name).join(', ')}`}
            className={cn(
              avatarVariants({ size }),
              'bg-subtle-strong text-secondary ring-2 ring-surface focus-visible:outline-none focus-visible:ring-ring',
            )}
          >
            +{hidden.length}
          </span>
        </Tooltip>
      )}
    </div>
  );
}
