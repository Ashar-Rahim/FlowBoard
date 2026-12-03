import type { Workspace } from '@/api/types';
import { colorForKey, labelClasses } from '@/lib/labels';
import { cn, initials } from '@/lib/utils';

const sizes = { sm: 'size-6 rounded-sm text-2xs', md: 'size-8 rounded-md text-xs', lg: 'size-12 rounded-lg text-lg', xl: 'size-16 rounded-xl text-2xl' };

/** Workspace logo, or its initials on a stable colour. */
export function WorkspaceAvatar({ workspace, size = 'md', className }: { workspace: Pick<Workspace, 'name' | 'logo_url' | 'id'>; size?: keyof typeof sizes; className?: string }) {
  if (workspace.logo_url) {
    return <img src={workspace.logo_url} alt="" className={cn(sizes[size], 'shrink-0 object-cover', className)} />;
  }
  const color = colorForKey(workspace.id);
  return (
    <span aria-hidden className={cn(sizes[size], 'grid shrink-0 place-items-center font-semibold', labelClasses[color].subtle, className)}>
      {initials(workspace.name).slice(0, size === 'sm' ? 1 : 2)}
    </span>
  );
}
