import { Archive, ArrowRight, Calendar, ExternalLink, Flag, Tag, Users } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Card } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { archiveCard, updateCard } from './pending';
import { DatesPicker, LabelPicker, MemberPicker, MovePicker, PriorityPicker } from './pickers';
import { clearQuickEditRequest, useBoardKeys } from './shortcuts';
import { useBoardStore } from './store';

type Panel = 'main' | 'labels' | 'members' | 'dates' | 'move' | 'priority';

/** Edit a card's title, labels, members, dates and list without opening the modal. */
export function QuickEdit({ card, children }: { card: Card; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>('main');
  const [title, setTitle] = useState(card.title);
  const boardId = useBoardStore((s) => s.boardId);
  const navigate = useNavigate();
  const requested = useBoardKeys((s) => (s.quickEdit?.cardId === card.id ? s.quickEdit.panel : null));
  useEffect(() => {
    if (!requested) return;
    clearQuickEditRequest();
    setTitle(card.title);
    setPanel(requested);
    setOpen(true);
  }, [requested, card.title]);

  const saveTitle = () => {
    const t = title.trim();
    if (t && t !== card.title) void updateCard(card.id, { title: t });
  };

  const actions: { panel: Panel; label: string; icon: typeof Tag }[] = [
    { panel: 'labels', label: 'Labels', icon: Tag },
    { panel: 'members', label: 'Members', icon: Users },
    { panel: 'dates', label: 'Dates', icon: Calendar },
    { panel: 'priority', label: 'Priority', icon: Flag },
    { panel: 'move', label: 'Move', icon: ArrowRight },
  ];

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setPanel('main');
          setTitle(card.title);
        } else saveTitle();
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-72 p-3" onClick={(e) => e.stopPropagation()} aria-label={`Quick edit ${card.title}`}>
        {panel === 'main' ? (
          <div className="flex flex-col gap-2">
            <Textarea
              aria-label="Card title"
              value={title}
              autoFocus
              rows={3}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  saveTitle();
                  setOpen(false);
                }
              }}
              className="resize-none"
            />
            <div className="grid grid-cols-2 gap-1.5">
              {actions.map((a) => (
                <Button key={a.panel} variant="secondary" size="sm" className="justify-start" onClick={() => setPanel(a.panel)}>
                  <a.icon /> {a.label}
                </Button>
              ))}
              <Button
                variant="secondary"
                size="sm"
                className="justify-start"
                onClick={() => {
                  setOpen(false);
                  navigate(`/b/${boardId}/c/${card.id}`);
                }}
              >
                <ExternalLink /> Open card
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                className="text-danger-text"
                onClick={() => {
                  setOpen(false);
                  void archiveCard(card.id);
                }}
              >
                <Archive /> Archive
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  saveTitle();
                  setOpen(false);
                }}
              >
                Save
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Button variant="link" size="sm" className="self-start" onClick={() => setPanel('main')}>
              ← Back
            </Button>
            {panel === 'labels' && <LabelPicker cardId={card.id} />}
            {panel === 'members' && <MemberPicker cardId={card.id} />}
            {panel === 'dates' && <DatesPicker cardId={card.id} onDone={() => setPanel('main')} />}
            {panel === 'priority' && <PriorityPicker cardId={card.id} onDone={() => setPanel('main')} />}
            {panel === 'move' && <MovePicker cardId={card.id} onDone={() => setOpen(false)} />}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
