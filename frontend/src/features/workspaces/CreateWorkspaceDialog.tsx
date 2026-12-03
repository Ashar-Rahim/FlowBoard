import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { applyServerErrors } from '@/lib/form-errors';
import { slugify } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { useCreateWorkspace } from './api';

const schema = z.object({
  name: z.string().trim().min(1, 'Give the workspace a name.').max(120),
  slug: z
    .string()
    .trim()
    .min(1, 'Choose a URL.')
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes.'),
  description: z.string().max(2000).optional(),
});
type Values = z.infer<typeof schema>;

export function CreateWorkspaceDialog() {
  const open = useUiStore((s) => s.dialog === 'create-workspace');
  const close = useUiStore((s) => s.closeDialog);
  const navigate = useNavigate();
  const create = useCreateWorkspace();
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    reset,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', slug: '', description: '' } });

  // The URL follows the name until the user edits it.
  const name = watch('name');
  useEffect(() => {
    if (!dirtyFields.slug) setValue('slug', slugify(name, ''));
  }, [name, dirtyFields.slug, setValue]);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      const ws = await create.mutateAsync(values);
      useUiStore.getState().setCurrentWorkspace(ws.id);
      close();
      navigate(`/w/${ws.slug}`);
    } catch (error) {
      applyServerErrors(error, setError, ['name', 'slug', 'description']);
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>Create a workspace</DialogTitle>
            <DialogDescription>A workspace holds a team’s boards and members.</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
            <FormField label="Name" error={errors.name?.message}>
              {(f) => <Input {...f} {...register('name')} autoFocus placeholder="Acme Product" />}
            </FormField>
            <FormField label="URL" error={errors.slug?.message} hint="Lowercase letters, numbers and dashes.">
              {(f) => (
                <div className="flex items-center rounded-md shadow-sm">
                  <span className="flex h-8 items-center rounded-l-md border border-r-0 border-input bg-surface-sunken px-2.5 text-sm text-muted">/w/</span>
                  <Input {...f} {...register('slug')} className="rounded-l-none shadow-none" />
                </div>
              )}
            </FormField>
            <FormField label="Description (optional)" error={errors.description?.message}>
              {(f) => <Textarea {...f} {...register('description')} rows={3} placeholder="What does this team work on?" />}
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Create workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
