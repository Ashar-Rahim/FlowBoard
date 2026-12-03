/** Shared look for text-like controls (Input, Textarea, Select trigger, DatePicker trigger). */
export const fieldBase = [
  'w-full rounded-md border border-input bg-surface text-base text-primary shadow-sm',
  'placeholder:text-muted transition-[border-color,box-shadow] duration-fast',
  'hover:border-border-strong',
  'focus-visible:outline-none focus-visible:border-brand-400 focus-visible:ring-[3px] focus-visible:ring-ring/25',
  'disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-60',
  'aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:ring-danger/25',
].join(' ');

/** Floating panel look (popover, dropdown, select content, command). */
export const floatingPanel = [
  'z-popover overflow-hidden rounded-lg border border-border bg-surface-raised text-primary shadow-lg',
  'data-[state=open]:animate-in data-[state=closed]:animate-out',
  'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
  'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 duration-150',
  'data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1',
  'data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1',
].join(' ');

/** A selectable row inside a floating panel (menu item, select option, command item). */
export const panelItem = [
  'relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base text-primary outline-none',
  'transition-colors duration-fast [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted',
  'data-[highlighted]:bg-subtle data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
].join(' ');
