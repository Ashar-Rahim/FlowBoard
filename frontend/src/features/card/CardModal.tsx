import { format } from 'date-fns';
import { Archive, Image as ImageIcon, Layers, Plus } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { isApiError } from '@/api/errors';
import type { Card } from '@/api/types';
import { InlineEdit } from '@/components/forms/inline-edit';
import { AvatarGroup } from '@/components/ui/avatar-group';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { DUE_STYLES, dueStatus, priorityMeta } from '@/features/board/card-utils';
import { DatesPicker, LabelPicker, MemberPicker, MovePicker, PriorityPicker } from '@/features/board/pickers';
import { updateCard } from '@/features/board/pending';
import { useBoardStore } from '@/features/board/store';
import { isLabelColor, labelClasses } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useCardDetail } from './api';
import { CardActivity } from './CardActivity';
import { CardRail } from './CardRail';
import { AttachmentsSection, ChecklistsSection, CustomFieldsGrid, DependenciesSection, DescriptionSection, EditingHint, SubtasksSection, useEditingBroadcast, useUploader } from './sections';

/** /b/:boardId/c/:cardId — opens over the board, which stays mounted (and keeps its scroll). */
export function CardModal() {
  const { boardId = '', cardId = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const storeCard = useBoardStore((s) => s.cards[cardId]);
  const hydrated = useBoardStore((s) => s.hydrated && s.boardId === boardId);
  const canEdit = useBoardStore((s) => s.canEdit && !s.board?.closed_at);
  const commentPermission = useBoardStore((s) => s.board?.comment_permission);
  const role = useBoardStore((s) => s.board?.my_role);
  const detail = useCardDetail(cardId);
  const card: Card | undefined = storeCard ?? detail.data;
  const fileInput = useRef<HTMLInputElement>(null);
  const uploader = useUploader(cardId);

  const close = () => navigate({ pathname: `/b/${boardId}`, search: location.search }, { preventScrollReset: true });

  // The card moved to another board (or was deleted) while open.
  const gone = hydrated && !storeCard && (detail.isError || (detail.data && detail.data.board_id !== boardId));
  useEffect(() => {
    if (detail.data && detail.data.board_id !== boardId) navigate(`/b/${detail.data.board_id}/c/${cardId}`, { replace: true });
  }, [detail.data, boardId, cardId, navigate]);

  const canComment =
    commentPermission === 'disabled'
      ? false
      : commentPermission === 'members'
        ? role === 'admin' || role === 'member'
        : true;

  const uploadImage = async (file: File) => {
    const att = await uploader.upload(file);
    return att?.url ?? null;
  };

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent
        size="xl"
        className={cn(
          'max-w-3xl gap-0 overflow-hidden p-0',
          // Full-screen sheet on phones.
          'max-sm:left-0 max-sm:top-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0',
        )}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {!card ? (
          detail.isError || gone ? (
            <div className="p-8 text-center">
              <DialogTitle>Card not found</DialogTitle>
              <DialogDescription className="mt-2">
                {isApiError(detail.error) && detail.error.status === 404 ? 'It was deleted, or you don’t have access.' : 'We couldn’t load this card.'}
              </DialogDescription>
              <Button className="mt-4" onClick={close}>
                Back to board
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-4 p-6" aria-busy="true">
              <DialogTitle className="sr-only">Loading card</DialogTitle>
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-32" />
            </div>
          )
        ) : (
          <div className="overflow-y-auto">
            <input ref={fileInput} type="file" multiple hidden tabIndex={-1} aria-hidden onChange={(e) => e.target.files && uploader.uploadMany(Array.from(e.target.files))} />
            <Cover card={card} />
            <div className="flex flex-col gap-6 p-4 sm:p-6">
              <Header card={card} canEdit={canEdit} />
              <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_11rem]">
                <div className="flex min-w-0 flex-col gap-6">
                  <MetaRow card={card} canEdit={canEdit} />
                  <CustomFieldsGrid card={card} canEdit={canEdit} />
                  <DescriptionSection card={card} canEdit={canEdit} onUploadImage={uploadImage} />
                  {detail.data ? (
                    <>
                      <ChecklistsSection cardId={card.id} detail={detail.data} canEdit={canEdit} />
                      <SubtasksSection card={card} canEdit={canEdit} />
                      <AttachmentsSection card={card} detail={detail.data} canEdit={canEdit} uploads={uploader.uploads} onFiles={uploader.uploadMany} />
                      <DependenciesSection card={card} detail={detail.data} canEdit={canEdit} />
                    </>
                  ) : (
                    <Skeleton className="h-24" />
                  )}
                  <CardActivity cardId={card.id} canComment={canComment} onUploadImage={uploadImage} />
                </div>
                <CardRail card={card} detail={detail.data} canEdit={canEdit} onUpload={() => fileInput.current?.click()} />
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Cover({ card }: { card: Card }) {
  const canEdit = useBoardStore((s) => s.canEdit);
  if (!card.cover_url && !card.cover_color) return null;
  return (
    <div className={cn('relative flex h-28 items-end justify-end p-3 sm:h-36', !card.cover_url && card.cover_color && isLabelColor(card.cover_color) && labelClasses[card.cover_color].solid)}>
      {card.cover_url && <img src={card.cover_url} alt="" className="absolute inset-0 size-full object-contain bg-surface-sunken" />}
      {canEdit && (
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="secondary" className="relative shadow-sm">
              <ImageIcon /> Change cover
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 p-3">
            <Button size="sm" variant="secondary" className="w-full" onClick={() => void updateCard(card.id, { cover_color: '', cover_attachment_id: null })}>
              Remove cover
            </Button>
            <p className="mt-2 text-xs text-muted">Pick a colour or an image from “Cover” in the side panel.</p>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function Header({ card, canEdit }: { card: Card; canEdit: boolean }) {
  const list = useBoardStore((s) => s.lists[card.list_id]);
  const isMirror = useBoardStore((s) => s.boardId !== card.board_id);
  const broadcast = useEditingBroadcast(card.id, 'title');
  return (
    <div className="flex flex-col gap-1 pr-8">
      {card.archived_at && (
        <div className="mb-2 flex items-center gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-text">
          <Archive className="size-4" /> This card is archived.
          {canEdit && (
            <Button variant="link" size="sm" className="ml-auto" onClick={() => void updateCard(card.id, { archived_at: null } as Partial<Card>)}>
              Restore
            </Button>
          )}
        </div>
      )}
      <DialogTitle asChild>
        <h2 className="text-xl font-semibold text-primary">
          <InlineEdit value={card.title} label="Card title" multiline maxLength={500} disabled={!canEdit} onSave={(title) => void updateCard(card.id, { title })} onEditingChange={broadcast} inputClassName="text-xl font-semibold" />
        </h2>
      </DialogTitle>
      <DialogDescription asChild>
        <div className="flex flex-wrap items-center gap-x-1 text-sm text-secondary">
          {isMirror && (
            <span className="mr-2 flex items-center gap-1 rounded-sm bg-subtle px-1.5 text-xs">
              <Layers className="size-3" /> Mirrored
            </span>
          )}
          in list
          {canEdit ? (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="font-medium text-primary underline underline-offset-2 hover:text-brand-text">
                  {list?.title ?? '…'}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72 p-3">
                <MovePicker cardId={card.id} />
              </PopoverContent>
            </Popover>
          ) : (
            <span className="font-medium text-primary">{list?.title}</span>
          )}
          <EditingHint cardId={card.id} field="title" />
        </div>
      </DialogDescription>
    </div>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

function AddButton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="icon-sm" aria-label={label}>
          <Plus />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3">
        {children}
      </PopoverContent>
    </Popover>
  );
}

function MetaRow({ card, canEdit }: { card: Card; canEdit: boolean }) {
  const members = useBoardStore((s) => s.members);
  const labels = useBoardStore((s) => s.labels);
  const people = card.member_ids.map((id) => members[id]?.user).filter(Boolean);
  const pri = priorityMeta(card.priority);
  const status = dueStatus(card);
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-4">
      {(people.length > 0 || canEdit) && (
        <Meta label="Members">
          {people.length > 0 && <AvatarGroup users={people.map((u) => ({ id: u!.id, name: u!.full_name || u!.email, src: u!.avatar_url }))} max={6} size="md" />}
          {canEdit && (
            <AddButton label="Edit members">
              <MemberPicker cardId={card.id} />
            </AddButton>
          )}
        </Meta>
      )}
      {(card.label_ids.length > 0 || canEdit) && (
        <Meta label="Labels">
          {card.label_ids.map((id) => {
            const l = labels[id];
            if (!l) return null;
            return (
              <span key={id} className={cn('h-8 min-w-12 rounded-md px-3 text-sm font-medium leading-8', isLabelColor(l.color) ? labelClasses[l.color].subtle : 'bg-subtle')}>
                {l.name}
              </span>
            );
          })}
          {canEdit && (
            <AddButton label="Edit labels">
              <LabelPicker cardId={card.id} />
            </AddButton>
          )}
        </Meta>
      )}
      <Meta label="Priority">
        {canEdit ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="secondary" size="sm">
                <pri.icon className={pri.className} /> {pri.label}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-3">
              <PriorityPicker cardId={card.id} />
            </PopoverContent>
          </Popover>
        ) : (
          <span className="flex items-center gap-1.5 text-sm text-primary">
            <pri.icon className={cn('size-4', pri.className)} /> {pri.label}
          </span>
        )}
      </Meta>
      {(card.start_date || card.due_date) && (
        <Meta label={card.start_date && card.due_date ? 'Dates' : card.due_date ? 'Due date' : 'Start date'}>
          {card.due_date && (
            <Checkbox checked={!!card.due_complete} disabled={!canEdit} onCheckedChange={(c) => void updateCard(card.id, { due_complete: !!c })} aria-label="Mark due date complete" />
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="secondary" size="sm" disabled={!canEdit} className="disabled:opacity-100">
                {card.start_date && format(new Date(card.start_date), 'MMM d')}
                {card.start_date && card.due_date && ' – '}
                {card.due_date && format(new Date(card.due_date), 'MMM d, h:mm a')}
                {status !== 'none' && status !== 'later' && <span className={cn('ml-1 rounded-sm px-1.5 text-xs font-semibold', DUE_STYLES[status].className)}>{DUE_STYLES[status].label}</span>}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-3">
              <DatesPicker cardId={card.id} />
            </PopoverContent>
          </Popover>
        </Meta>
      )}
    </div>
  );
}
