import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MailWarning, PartyPopper } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage } from '@/api/errors';
import { workspaceKeys } from '@/api/keys';
import type { Workspace } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';
import { workspaceApi } from './api';

/** /invitations/accept?token=… — the link from an invitation email (sign-in required). */
export function AcceptInvitationPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const email = useAuthStore((s) => s.user?.email);

  const accept = useMutation({
    mutationFn: workspaceApi.acceptInvitation,
    meta: { silent: true },
    onSuccess: async ({ workspace_id }) => {
      await qc.invalidateQueries({ queryKey: workspaceKeys.all });
      const list = await qc.fetchQuery({ queryKey: workspaceKeys.list(), queryFn: workspaceApi.list });
      const ws = list.find((w: Workspace) => w.id === workspace_id);
      useUiStore.getState().setCurrentWorkspace(workspace_id);
      navigate(ws ? `/w/${ws.slug}` : '/', { replace: true });
    },
  });

  const ran = useRef(false);
  useEffect(() => {
    if (ran.current || !token) return;
    ran.current = true;
    accept.mutate(token);
  }, [token, accept]);

  if (!token || accept.isError) {
    return (
      <div className="grid min-h-full place-items-center p-6">
        <div className="flex max-w-sm flex-col items-center text-center">
          <div className="mb-4 grid size-12 place-items-center rounded-full bg-warning-subtle text-warning-text">
            <MailWarning className="size-6" />
          </div>
          <h1 className="text-2xl font-semibold text-primary">Couldn’t accept the invitation</h1>
          <p className="mt-2 text-base text-secondary">
            {token ? errorMessage(accept.error) : 'This invitation link is incomplete.'} You’re signed in as{' '}
            <strong className="font-medium text-primary">{email}</strong>.
          </p>
          <Button asChild className="mt-6">
            <Link to="/">Go home</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-h-full place-items-center p-6" role="status">
      <div className="flex flex-col items-center gap-3 text-center">
        <PartyPopper className="size-8 text-brand-text" aria-hidden />
        <p className="text-base text-secondary">Joining the workspace…</p>
        <Spinner className="size-5 text-brand-text" />
      </div>
    </div>
  );
}
