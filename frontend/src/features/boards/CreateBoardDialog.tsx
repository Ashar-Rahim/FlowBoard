import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, Globe2, Lock, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import type { BoardVisibility } from '@/api/types';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCollections, useTemplates } from '@/features/workspaces/api';
import { useCurrentWorkspace } from '@/features/workspaces/use-current-workspace';
import { choiceFields, choiceStyle, DEFAULT_BACKGROUND, type BackgroundChoice } from '@/lib/backgrounds';
import { applyServerErrors } from '@/lib/form-errors';
import { boardPath } from '@/lib/utils';
import { recentBoard, useUiStore } from '@/stores/ui';
import { useCreateBoard } from './api';
import { BackgroundPicker, BoardPreview } from './BackgroundPicker';

const NONE = 'none';

const schema = z.object({
  title: z.string().trim().min(1, 'Give the board a title.').max(200, 'Use at most 200 characters.'),
  workspaceId: z.string().min(1, 'Choose a workspace.'),
  collectionId: z.string(),
  templateId: z.string(),
  visibility: z.enum(['private', 'workspace', 'public']),
});
type Values = z.infer<typeof schema>;

const VISIBILITY: { value: BoardVisibility; label: string; hint: string; icon: typeof Lock }[] = [
  { value: 'private', label: 'Private', hint: 'Only board members can see it', icon: Lock },
  { value: 'workspace', label: 'Workspace', hint: 'Everyone in the workspace can see it', icon: Users },
  { value: 'public', label: 'Public', hint: 'Anyone signed in with the link can see it', icon: Globe2 },
];

export function CreateBoardDialog() {
  const open = useUiStore((s) => s.dialog === 'create-board');
  const close = useUiStore((s) => s.closeDialog);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent size="lg">{open && <CreateBoardForm onDone={close} />}</DialogContent>
    </Dialog>
  );
}

function CreateBoardForm({ onDone }: { onDone: () => void }) {
  const ctx = useUiStore((s) => s.dialogContext);
  const { workspace, workspaces } = useCurrentWorkspace();
  const navigate = useNavigate();
  const create = useCreateBoard();
  const [background, setBackground] = useState<BackgroundChoice>(DEFAULT_BACKGROUND);

  const {
    register,
    control,
    handleSubmit,
    setError,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: '',
      workspaceId: ctx?.workspaceId ?? workspace?.id ?? '',
      collectionId: ctx?.collectionId ?? NONE,
      templateId: ctx?.templateId ?? NONE,
      visibility: 'workspace',
    },
  });

  const [title, workspaceId, templateId] = watch(['title', 'workspaceId', 'templateId']);
  const { data: collections = [] } = useCollections(workspaceId || undefined);
  const { data: templates = [] } = useTemplates(workspaceId || undefined);

  // Workspaces load after the dialog can open: fill in the default once known.
  useEffect(() => {
    if (!workspaceId && workspace) setValue('workspaceId', workspace.id);
  }, [workspace, workspaceId, setValue]);

  // A template's title is a good starting point.
  const template = templates.find((t) => t.id === templateId);
  useEffect(() => {
    if (template && !title) setValue('title', template.title, { shouldValidate: false });
    // only when the template changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template?.id]);

  if (!workspaces.length) {
    return (
      <EmptyState
        icon={Building2}
        title="Create a workspace first"
        description="Boards live in workspaces. Make one for your team, then add boards to it."
        action={<Button onClick={() => useUiStore.getState().openDialog('create-workspace')}>Create workspace</Button>}
      />
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    try {
      const board = await create.mutateAsync({
        workspace_id: values.workspaceId,
        title: values.title,
        visibility: values.visibility,
        collection_id: values.collectionId === NONE ? null : values.collectionId,
        templateId: values.templateId === NONE ? undefined : values.templateId,
        backgroundFile: background.kind === 'image' ? background.file : null,
        ...choiceFields(background),
      });
      useUiStore.getState().pushRecent(recentBoard(board));
      onDone();
      navigate(boardPath(board));
    } catch (error) {
      applyServerErrors(error, setError, ['title', 'visibility'], { collection_id: 'collectionId', workspace_id: 'workspaceId' });
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Create board</DialogTitle>
        <DialogDescription>Pick a look, name it, and choose who can see it.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-6 pb-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <BoardPreview style={choiceStyle(background)} title={title} />
          <BackgroundPicker value={background} onChange={setBackground} />
        </div>
        <div className="flex flex-col gap-4">
          {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
          <FormField label="Board title" error={errors.title?.message}>
            {(f) => <Input {...f} {...register('title')} autoFocus placeholder="e.g. Q3 Launch" />}
          </FormField>

          {workspaces.length > 1 && (
            <FormField label="Workspace" error={errors.workspaceId?.message}>
              {(f) => (
                <Controller
                  control={control}
                  name="workspaceId"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(v) => {
                        field.onChange(v);
                        setValue('collectionId', NONE);
                        setValue('templateId', NONE);
                      }}
                    >
                      <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']}>
                        <SelectValue placeholder="Choose a workspace" />
                      </SelectTrigger>
                      <SelectContent>
                        {workspaces.map((w) => (
                          <SelectItem key={w.id} value={w.id}>
                            {w.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </FormField>
          )}

          <FormField label="Visibility" error={errors.visibility?.message}>
            {(f) => (
              <Controller
                control={control}
                name="visibility"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {VISIBILITY.map((v) => (
                        <SelectItem key={v.value} value={v.value}>
                          <span className="flex items-center gap-2">
                            <v.icon className="size-4 text-muted" />
                            {v.label}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </FormField>
          <p className="-mt-2 text-sm text-muted">{VISIBILITY.find((v) => v.value === watch('visibility'))?.hint}</p>

          {collections.length > 0 && (
            <FormField label="Collection" error={errors.collectionId?.message}>
              {(f) => (
                <Controller
                  control={control}
                  name="collectionId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>No collection</SelectItem>
                        {collections.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </FormField>
          )}

          <FormField label="Start from" hint={template ? `Copies the lists${template.description ? ' and setup' : ''} of “${template.title}”.` : 'An empty board with default labels.'}>
            {(f) => (
              <Controller
                control={control}
                name="templateId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Blank board</SelectItem>
                      {templates.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </FormField>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting}>
          Create board
        </Button>
      </DialogFooter>
    </form>
  );
}
