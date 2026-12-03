/**
 * Markdown-backed rich text (descriptions and comments).
 *
 * Content is stored as Markdown — what the API keeps and mention detection
 * reads (`@username`). Shortcuts: **bold**, _italic_, `code`, ```code blocks,
 * "- [ ] " for checklists, "@" for people. Pasted or dropped images are
 * uploaded through `onUploadImage` and inserted as links to the attachment.
 */
import { EditorContent, ReactRenderer, useEditor, type Editor } from '@tiptap/react';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import StarterKit from '@tiptap/starter-kit';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { Bold, Code, Italic, Link2, List, ListChecks, ListOrdered, SquareCode } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Markdown } from 'tiptap-markdown';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

export interface MentionCandidate {
  id: string;
  /** Inserted as @username (or the email if there's no username). */
  handle: string;
  name: string;
  avatarUrl?: string | null;
}

interface RichEditorProps {
  value: string;
  onChange?: (markdown: string) => void;
  placeholder?: string;
  mentions?: MentionCandidate[];
  onUploadImage?: (file: File) => Promise<string | null>;
  autoFocus?: boolean;
  /** Ctrl/⌘+Enter. */
  onSubmit?: () => void;
  onCancel?: () => void;
  onFocusChange?: (focused: boolean) => void;
  className?: string;
  'aria-label': string;
  minHeight?: string;
}

export interface RichEditorHandle {
  getMarkdown: () => string;
  clear: () => void;
  focus: () => void;
}

export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(
  { value, onChange, placeholder, mentions = [], onUploadImage, autoFocus, onSubmit, onCancel, onFocusChange, className, minHeight = '6rem', ...aria },
  ref,
) {
  const mentionsRef = useRef(mentions);
  mentionsRef.current = mentions;
  const uploadRef = useRef(onUploadImage);
  uploadRef.current = onUploadImage;
  const submitRef = useRef({ onSubmit, onCancel });
  submitRef.current = { onSubmit, onCancel };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ inline: false }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      Markdown.configure({ html: false, linkify: true, breaks: true, transformPastedText: true }),
      MentionMarkdown.configure({
        HTMLAttributes: { class: 'mention' },
        renderText: ({ node }) => `@${node.attrs.id}`,
        suggestion: mentionSuggestion(() => mentionsRef.current),
      }),
    ],
    content: value,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: {
        class: cn('prose-editor min-w-0 max-w-none px-3 py-2 text-base text-primary outline-none'),
        'aria-label': aria['aria-label'],
        role: 'textbox',
        'aria-multiline': 'true',
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && submitRef.current.onSubmit) {
          submitRef.current.onSubmit();
          return true;
        }
        if (event.key === 'Escape' && submitRef.current.onCancel) {
          submitRef.current.onCancel();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => uploadImages(editorRef.current, Array.from(event.clipboardData?.files ?? []), uploadRef.current),
      handleDrop: (_view, event) => uploadImages(editorRef.current, Array.from((event as DragEvent).dataTransfer?.files ?? []), uploadRef.current),
    },
    onUpdate: ({ editor: e }) => onChange?.(getMarkdown(e)),
    onFocus: () => onFocusChange?.(true),
    onBlur: () => onFocusChange?.(false),
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  useImperativeHandle(ref, () => ({
    getMarkdown: () => (editor ? getMarkdown(editor) : value),
    clear: () => editor?.commands.clearContent(true),
    focus: () => editor?.commands.focus('end'),
  }));

  // External value changes (another person saved) while we're not editing.
  useEffect(() => {
    if (editor && !editor.isFocused && getMarkdown(editor) !== value) editor.commands.setContent(value, false);
  }, [editor, value]);

  return (
    <div className={cn('rounded-md border border-border bg-surface focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30', className)}>
      {editor && <Toolbar editor={editor} />}
      <div style={{ minHeight }} className="max-h-[60vh] overflow-y-auto" onClick={() => editor?.commands.focus()}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
});

function getMarkdown(editor: Editor): string {
  return (editor.storage as { markdown: { getMarkdown: () => string } }).markdown.getMarkdown();
}

function uploadImages(editor: Editor | null, files: File[], upload?: (f: File) => Promise<string | null>) {
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (!editor || !upload || !images.length) return false;
  for (const file of images) {
    void upload(file).then((url) => {
      if (url) editor.chain().focus().setImage({ src: url, alt: file.name }).run();
    });
  }
  return true;
}

function Toolbar({ editor }: { editor: Editor }) {
  const [, force] = useState(0);
  useEffect(() => {
    const update = () => force((n) => n + 1);
    editor.on('selectionUpdate', update);
    editor.on('transaction', update);
    return () => {
      editor.off('selectionUpdate', update);
      editor.off('transaction', update);
    };
  }, [editor]);
  const items = [
    { label: 'Bold', icon: Bold, active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { label: 'Italic', icon: Italic, active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { label: 'Inline code', icon: Code, active: editor.isActive('code'), run: () => editor.chain().focus().toggleCode().run() },
    {
      label: 'Link',
      icon: Link2,
      active: editor.isActive('link'),
      run: () => {
        const previous = editor.getAttributes('link').href as string | undefined;
        const url = window.prompt('Link URL', previous ?? 'https://');
        if (url === null) return;
        if (!url || !/^(https?:|mailto:)/i.test(url)) editor.chain().focus().unsetLink().run();
        else editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
      },
    },
    { label: 'Bulleted list', icon: List, active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: ListOrdered, active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: 'Checklist', icon: ListChecks, active: editor.isActive('taskList'), run: () => editor.chain().focus().toggleTaskList().run() },
    { label: 'Code block', icon: SquareCode, active: editor.isActive('codeBlock'), run: () => editor.chain().focus().toggleCodeBlock().run() },
  ];
  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap gap-0.5 border-b border-border px-1.5 py-1">
      {items.map((i) => (
        <button
          key={i.label}
          type="button"
          title={i.label}
          aria-label={i.label}
          aria-pressed={i.active}
          onMouseDown={(e) => e.preventDefault()}
          onClick={i.run}
          className={cn('grid size-7 place-items-center rounded text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', i.active && 'bg-subtle text-primary')}
        >
          <i.icon className="size-4" />
        </button>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------- mentions

/** Mentions serialise to Markdown as plain `@handle`, which the backend recognises. */
const MentionMarkdown = Mention.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void }, node: { attrs: { id: string } }) {
          state.write(`@${node.attrs.id}`);
        },
      },
    };
  },
});

interface MentionListHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

const MentionList = forwardRef<MentionListHandle, { items: MentionCandidate[]; command: (attrs: { id: string; label: string }) => void }>(function MentionList({ items, command }, ref) {
  const [selected, setSelected] = useState(0);
  useEffect(() => setSelected(0), [items]);
  const pick = (i: number) => {
    const item = items[i];
    if (item) command({ id: item.handle, label: item.handle });
  };
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (event.key === 'ArrowDown') {
        setSelected((s) => (s + 1) % Math.max(1, items.length));
        return true;
      }
      if (event.key === 'ArrowUp') {
        setSelected((s) => (s - 1 + items.length) % Math.max(1, items.length));
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        pick(selected);
        return true;
      }
      return false;
    },
  }));
  if (!items.length) return <div className="rounded-md border border-border bg-surface-raised p-2 text-sm text-muted shadow-md">No matching people</div>;
  return (
    <ul role="listbox" aria-label="Mention someone" className="max-h-60 w-64 overflow-y-auto rounded-md border border-border bg-surface-raised p-1 shadow-md">
      {items.map((m, i) => (
        <li key={m.id} role="option" aria-selected={i === selected}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(i)}
            className={cn('flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm', i === selected ? 'bg-subtle' : 'hover:bg-subtle')}
          >
            <Avatar name={m.name} src={m.avatarUrl} size="xs" />
            <span className="min-w-0 flex-1 truncate text-primary">{m.name}</span>
            <span className="truncate text-xs text-muted">@{m.handle}</span>
          </button>
        </li>
      ))}
    </ul>
  );
});

function mentionSuggestion(getCandidates: () => MentionCandidate[]) {
  return {
    items: ({ query }: { query: string }) => {
      const q = query.toLowerCase();
      return getCandidates()
        .filter((m) => m.name.toLowerCase().includes(q) || m.handle.toLowerCase().includes(q))
        .slice(0, 8);
    },
    render: () => {
      let renderer: ReactRenderer<MentionListHandle> | null = null;
      let popup: HTMLDivElement | null = null;
      const place = (props: SuggestionProps) => {
        const rect = props.clientRect?.();
        if (!rect || !popup) return;
        popup.style.left = `${Math.min(rect.left, window.innerWidth - 270)}px`;
        popup.style.top = `${rect.bottom + 6}px`;
      };
      return {
        onStart: (props: SuggestionProps) => {
          renderer = new ReactRenderer(MentionList, { props, editor: props.editor });
          popup = document.createElement('div');
          popup.style.position = 'fixed';
          popup.style.zIndex = '1000';
          popup.appendChild(renderer.element);
          document.body.appendChild(popup);
          place(props);
        },
        onUpdate: (props: SuggestionProps) => {
          renderer?.updateProps(props);
          place(props);
        },
        onKeyDown: (props: SuggestionKeyDownProps) => {
          if (props.event.key === 'Escape') {
            popup?.remove();
            return true;
          }
          return renderer?.ref?.onKeyDown(props) ?? false;
        },
        onExit: () => {
          popup?.remove();
          renderer?.destroy();
          popup = null;
          renderer = null;
        },
      };
    },
  };
}

/** Read-only rendering of stored Markdown (same look as the editor). */
export function MarkdownView({ value, className }: { value: string; className?: string }) {
  const editor = useEditor({
    extensions: [StarterKit, Link.configure({ HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } }), TaskList, TaskItem, Image, Markdown.configure({ html: false, linkify: true, breaks: true })],
    content: value,
    editable: false,
    editorProps: { attributes: { class: 'prose-editor min-w-0 max-w-none text-base text-primary outline-none' } },
  });
  useEffect(() => {
    if (editor && getMarkdown(editor) !== value) editor.commands.setContent(value, false);
  }, [editor, value]);
  return <EditorContent editor={editor} className={className} />;
}
