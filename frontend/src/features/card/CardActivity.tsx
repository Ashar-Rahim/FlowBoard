import { formatDistanceToNow } from 'date-fns';
import { MessageSquare, Pencil, SmilePlus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { cardKeys } from '@/api/keys';
import type { Comment } from '@/api/types';
import { MarkdownView, RichEditor, type RichEditorHandle } from '@/components/editor/RichEditor';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ActivityFeed } from '@/features/board-menu/sections';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { useCommentActions, useComments } from './api';
import { EditingHint, Section, useEditingBroadcast } from './sections';
import { useMentionCandidates } from './use-mentions';

const EMOJI = ['👍', '🎉', '❤️', '😄', '👀', '🚀', '✅', '🙏'];

export function CardActivity({ cardId, canComment, onUploadImage }: { cardId: string; canComment: boolean; onUploadImage: (f: File) => Promise<string | null> }) {
  return (
    <Section icon={MessageSquare} title="Activity" id="card-activity">
      <Tabs defaultValue="comments">
        <TabsList>
          <TabsTrigger value="comments">Comments</TabsTrigger>
          <TabsTrigger value="all">All activity</TabsTrigger>
        </TabsList>
        <TabsContent value="comments" className="flex flex-col gap-4">
          {canComment && <Composer cardId={cardId} onUploadImage={onUploadImage} />}
          <CommentList cardId={cardId} />
        </TabsContent>
        <TabsContent value="all">
          <ActivityFeed queryKey={cardKeys.activity(cardId)} path={`/cards/${cardId}/activity/`} emptyText="Nothing has happened on this card yet." />
        </TabsContent>
      </Tabs>
    </Section>
  );
}

function Composer({ cardId, onUploadImage }: { cardId: string; onUploadImage: (f: File) => Promise<string | null> }) {
  const me = useAuthStore((s) => s.user);
  const editor = useRef<RichEditorHandle>(null);
  const [body, setBody] = useState('');
  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const mentions = useMentionCandidates();
  const actions = useCommentActions(cardId);
  const broadcast = useEditingBroadcast(cardId, 'comment');
  const typing = useRef(false);
  const setTyping = (on: boolean) => {
    if (typing.current === on) return;
    typing.current = on;
    broadcast(on);
  };
  const send = async () => {
    const text = editor.current?.getMarkdown().trim() ?? '';
    if (!text || sending) return;
    setSending(true);
    try {
      await actions.add(text);
      editor.current?.clear();
      setBody('');
      setTyping(false);
    } catch {
      /* toast shown by cardAction */
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="flex gap-2.5">
      <Avatar name={me?.full_name || me?.email || ''} src={me?.avatar_url} size="sm" className="mt-1" />
      <div className="min-w-0 flex-1">
        <RichEditor
          ref={editor}
          value=""
          aria-label="Write a comment"
          placeholder="Write a comment… (@ to mention)"
          mentions={mentions}
          onUploadImage={onUploadImage}
          minHeight={focused || body ? '4.5rem' : '2.5rem'}
          onChange={(md) => {
            setBody(md);
            setTyping(!!md.trim());
          }}
          onFocusChange={(f) => {
            setFocused(f);
            if (!f) setTyping(false);
          }}
          onSubmit={() => void send()}
        />
        <div className="mt-1.5 flex items-center gap-2">
          {(focused || body) && (
            <Button size="sm" onClick={() => void send()} loading={sending} disabled={!body.trim()}>
              Save
            </Button>
          )}
          <EditingHint cardId={cardId} field="comment" />
        </div>
      </div>
    </div>
  );
}

function CommentList({ cardId }: { cardId: string }) {
  const q = useComments(cardId);
  const comments = q.data?.pages.flatMap((p) => p.results) ?? [];
  if (q.isPending)
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    );
  if (!comments.length) return <p className="text-sm text-muted">No comments yet.</p>;
  return (
    <ol className="flex flex-col gap-4">
      {comments.map((c) => (
        <CommentItem key={c.id} cardId={cardId} comment={c} />
      ))}
      {q.hasNextPage && (
        <li>
          <Button variant="ghost" size="sm" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
            Show older comments
          </Button>
        </li>
      )}
    </ol>
  );
}

function CommentItem({ cardId, comment }: { cardId: string; comment: Comment }) {
  const me = useAuthStore((s) => s.user);
  const actions = useCommentActions(cardId);
  const mentions = useMentionCandidates();
  const [editing, setEditing] = useState(false);
  const editor = useRef<RichEditorHandle>(null);
  const mine = comment.author?.id === me?.id;
  const name = comment.author?.full_name || comment.author?.email || 'Someone';
  return (
    <li className="flex gap-2.5">
      <Avatar name={name} src={comment.author?.avatar_url} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-semibold text-primary">{name}</span>
          <time dateTime={comment.created_at} title={new Date(comment.created_at).toLocaleString()} className="text-xs text-muted">
            {formatDistanceToNow(new Date(comment.created_at), { addSuffix: true })}
          </time>
          {comment.edited_at && <span className="text-xs text-muted">(edited)</span>}
        </div>
        {editing ? (
          <div className="mt-1 flex flex-col gap-2">
            <RichEditor ref={editor} value={comment.body} aria-label="Edit comment" mentions={mentions} autoFocus onSubmit={() => void save()} onCancel={() => setEditing(false)} minHeight="4rem" />
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void save()}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-1 rounded-md border border-border bg-surface px-3 py-2 shadow-xs">
            <MarkdownView value={comment.body} />
          </div>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {comment.reactions
            .filter((r) => r.count)
            .map((r) => {
              const reacted = !!me && !!r.user_ids?.includes(me.id);
              return (
                <button
                  key={r.emoji}
                  type="button"
                  aria-pressed={reacted}
                  aria-label={`${r.emoji} ${r.count}${reacted ? ', including you' : ''}`}
                  onClick={() => me && void actions.react(comment, r.emoji!, me.id)}
                  className={cn('flex h-6 items-center gap-1 rounded-full border px-2 text-xs', reacted ? 'border-brand-300 bg-brand-50 text-brand-text' : 'border-border bg-surface text-secondary hover:bg-subtle')}
                >
                  <span>{r.emoji}</span>
                  <span className="tabular-nums">{r.count}</span>
                </button>
              );
            })}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Add reaction" className="size-6 text-muted">
                <SmilePlus className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="flex w-auto gap-1 p-1.5" align="start">
              {EMOJI.map((e) => (
                <button key={e} type="button" className="grid size-8 place-items-center rounded text-lg hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none" aria-label={`React ${e}`} onClick={() => me && void actions.react(comment, e, me.id)}>
                  {e}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          {mine && !editing && (
            <>
              <Button variant="link" size="sm" className="h-6 px-1 text-xs text-muted" onClick={() => setEditing(true)}>
                <Pencil className="size-3" /> Edit
              </Button>
              <Button variant="link" size="sm" className="h-6 px-1 text-xs text-muted" onClick={() => confirm('Delete this comment?') && void actions.remove(comment.id)}>
                <Trash2 className="size-3" /> Delete
              </Button>
            </>
          )}
        </div>
      </div>
    </li>
  );

  async function save() {
    const body = editor.current?.getMarkdown().trim();
    if (!body) return;
    if (body !== comment.body) await actions.edit(comment.id, body);
    setEditing(false);
  }
}
