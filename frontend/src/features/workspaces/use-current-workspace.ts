import { useParams } from 'react-router-dom';
import { useUiStore } from '@/stores/ui';
import { useWorkspaces } from './api';

/**
 * The workspace the shell is "in": the one in the URL (/w/:slug), else the last
 * one visited (boards set it), else the first. Undefined while loading or if
 * the user has no workspaces yet.
 */
export function useCurrentWorkspace() {
  const { workspaceSlug } = useParams();
  const currentId = useUiStore((s) => s.currentWorkspaceId);
  const { data: workspaces, isPending } = useWorkspaces();
  const workspace =
    (workspaceSlug && workspaces?.find((w) => w.slug === workspaceSlug)) ||
    workspaces?.find((w) => w.id === currentId) ||
    workspaces?.[0];
  return { workspace: workspace || undefined, workspaces: workspaces ?? [], isPending };
}
