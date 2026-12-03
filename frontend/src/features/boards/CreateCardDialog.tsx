import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { FormAlert, FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { boardBackgroundStyle } from '@/lib/backgrounds';
import { applyServerErrors } from '@/lib/form-errors';
import { useUiStore } from '@/stores/ui';
import { useBoardLists, useBoards, useCreateCard } from './api';

const schema = z.object({
  boardId: z.string().min(1, 'Choose a board.'),
  listId: z.string().min(1, 'Choose a list.'),
  title: z.string().trim().min(1, 'Give the card a title.').max(500),
});
type Values = z.infer<typeof schema>;

export function CreateCardDialog() {
  const open = useUiStore((s) => s.dialog === 'create-card');
  const close = useUiStore((s) => s.closeDialog);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>{open && <CreateCardForm onDone={close} />}</DialogContent>
    </Dialog>
  );
}

function CreateCardForm({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const create = useCreateCard();
  const { data: boards = [], isPending: boardsLoading } = useBoards();
  // Boards you can add cards to: not templates, not read-only roles.
  const editable = boards.filter((b) => !b.is_template && b.my_role !== 'observer');
  const recentBoardId = useUiStore((s) => s.recent.find((r) => r.kind === 'board')?.id);

  const {
    control,
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { boardId: '', listId: '', title: '' } });

  const boardId = watch('boardId');
  const { data: lists = [], isPending: listsLoading } = useBoardLists(boardId || undefined);

  useEffect(() => {
    if (!boardId && editable.length) {
      setValue('boardId', editable.find((b) => b.id === recentBoardId)?.id ?? editable[0]!.id);
    }
  }, [boardId, editable, recentBoardId, setValue]);

  useEffect(() => {
    // First open (non-done) list of the chosen board.
    const first = lists.find((l) => !l.is_done && !l.archived_at) ?? lists[0];
    setValue('listId', first?.id ?? '');
  }, [lists, setValue]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      const card = await create.mutateAsync({ list_id: values.listId, title: values.title });
      onDone();
      toast.success('Card created', {
        action: { label: 'Open', onClick: () => navigate(`/b/${card.board_id}/c/${card.id}`) },
      });
    } catch (error) {
      applyServerErrors(error, setError, ['title', 'listId'], { list_id: 'listId' });
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Create card</DialogTitle>
        <DialogDescription>Add a card to any board you can edit.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        {errors.root?.server && <FormAlert>{errors.root.server.message}</FormAlert>}
        {!boardsLoading && !editable.length ? (
          <FormAlert tone="info">You don’t have a board you can add cards to yet. Create a board first.</FormAlert>
        ) : (
          <>
            <FormField label="Title" error={errors.title?.message}>
              {(f) => (
                <Textarea
                  {...f}
                  {...register('title')}
                  autoFocus
                  rows={2}
                  placeholder="What needs to be done?"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void onSubmit();
                    }
                  }}
                />
              )}
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Board" error={errors.boardId?.message}>
                {(f) => (
                  <Controller
                    control={control}
                    name="boardId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']}>
                          <SelectValue placeholder={boardsLoading ? 'Loading…' : 'Choose a board'} />
                        </SelectTrigger>
                        <SelectContent>
                          {editable.map((b) => (
                            <SelectItem key={b.id} value={b.id}>
                              <span className="flex items-center gap-2">
                                <span className="size-3 rounded-[3px]" style={boardBackgroundStyle(b)} aria-hidden />
                                {b.title}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </FormField>
              <FormField label="List" error={errors.listId?.message}>
                {(f) => (
                  <Controller
                    control={control}
                    name="listId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange} disabled={!boardId || listsLoading || !lists.length}>
                        <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']}>
                          <SelectValue placeholder={boardId && !listsLoading && !lists.length ? 'No lists on this board' : 'Choose a list'} />
                        </SelectTrigger>
                        <SelectContent>
                          {lists.map((l) => (
                            <SelectItem key={l.id} value={l.id}>
                              {l.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </FormField>
            </div>
          </>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting} disabled={!editable.length}>
          Create card
        </Button>
      </DialogFooter>
    </form>
  );
}
