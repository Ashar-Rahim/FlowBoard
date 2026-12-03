import { Copy, Link2, MoreHorizontal, MoveRight, Tag, Trash2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger,
} from '@/components/ui/sheet';
import { Tooltip } from '@/components/ui/tooltip';
import { Section, Specimen } from '../Section';
import { CommandDemo } from './CommandDemo';
import { ToastDemo } from './ToastDemo';

export function OverlaysSection() {
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState(false);
  const [watch, setWatch] = useState(true);
  const [sort, setSort] = useState('manual');

  const confirmDelete = () => {
    setDeleting(true);
    window.setTimeout(() => {
      setDeleting(false);
      setOpen(false);
    }, 1200);
  };

  return (
    <Section id="overlays" title="Overlays" description="All overlays trap focus, close on Escape, and return focus to their trigger.">
      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen title="Dialog">
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button variant="danger"><Trash2 />Delete board…</Button>
            </DialogTrigger>
            <DialogContent size="sm">
              <DialogHeader>
                <DialogTitle>Delete “Product roadmap”?</DialogTitle>
                <DialogDescription>All 48 cards, comments and attachments will be permanently removed.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
                <Button variant="danger" loading={deleting} onClick={confirmDelete}>Delete board</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline"><UserPlus />Invite…</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite to workspace</DialogTitle>
                <DialogDescription>They’ll get an email with a link to join.</DialogDescription>
              </DialogHeader>
              <DialogBody className="flex flex-col gap-1.5">
                <Label htmlFor="invite-email">Email address</Label>
                <Input id="invite-email" type="email" placeholder="name@company.com" autoFocus />
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
                <Button>Send invite</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Specimen>

        <Specimen title="Sheet">
          {(['right', 'left', 'bottom'] as const).map((side) => (
            <Sheet key={side}>
              <SheetTrigger asChild><Button variant="outline" className="capitalize">{side}</Button></SheetTrigger>
              <SheetContent side={side}>
                <SheetHeader>
                  <SheetTitle>Board settings</SheetTitle>
                  <SheetDescription>Sheets hold secondary workflows without losing context.</SheetDescription>
                </SheetHeader>
                <SheetBody className="flex flex-col gap-1.5 py-2">
                  <Label htmlFor={`sheet-${side}`}>Board name</Label>
                  <Input id={`sheet-${side}`} defaultValue="Product roadmap" />
                </SheetBody>
                <SheetFooter><Button>Save</Button></SheetFooter>
              </SheetContent>
            </Sheet>
          ))}
        </Specimen>

        <Specimen title="Popover">
          <Popover>
            <PopoverTrigger asChild><Button variant="outline"><Tag />Labels</Button></PopoverTrigger>
            <PopoverContent className="flex flex-col gap-3">
              <div className="text-sm font-semibold">Create label</div>
              <Input placeholder="Label name" autoFocus />
              <Button size="sm" className="self-end">Create</Button>
            </PopoverContent>
          </Popover>
        </Specimen>

        <Specimen title="Dropdown menu">
          <DropdownMenu>
            <Tooltip content="Card actions">
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Card actions"><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
            </Tooltip>
            <DropdownMenuContent>
              <DropdownMenuLabel>Card</DropdownMenuLabel>
              <DropdownMenuItem><Copy />Duplicate<DropdownMenuShortcut>⌘D</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem><Link2 />Copy link<DropdownMenuShortcut>⌘L</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><MoveRight />Move to</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem>Backlog</DropdownMenuItem>
                  <DropdownMenuItem>In progress</DropdownMenuItem>
                  <DropdownMenuItem>Done</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem disabled>Convert to template</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={watch} onCheckedChange={setWatch}>Watching</DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Sort list by</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
                <DropdownMenuRadioItem value="manual">Manual</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="due">Due date</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive><Trash2 />Delete<DropdownMenuShortcut>⌫</DropdownMenuShortcut></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Specimen>

        <CommandDemo />
        <ToastDemo />
      </div>
    </Section>
  );
}
