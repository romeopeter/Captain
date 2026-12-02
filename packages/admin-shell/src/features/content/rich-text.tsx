import type { Editor } from '@tiptap/react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  type LucideIcon,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Undo2,
} from 'lucide-react';
import { Toggle } from 'radix-ui';
import { cn } from '@/lib/utils';

export type RichTextFormat = 'html' | 'json';

/** Tiptap's empty document, in either storage format. */
function isEmpty(editor: Editor): boolean {
  return editor.isEmpty;
}

/**
 * Rich text field (Tiptap). Stores sanitized HTML or ProseMirror JSON depending on the field's
 * `format`; the server sanitizes again on write, so the editor is a convenience, not a guard.
 */
export function RichTextEditor(props: {
  id?: string;
  value: unknown;
  format: RichTextFormat;
  onChange(value: unknown): void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false, autolink: true } })],
    content: (props.value as string | object | null) ?? '',
    editable: !props.disabled,
    editorProps: {
      attributes: {
        class: 'min-h-40 px-3 py-2 outline-none',
        ...(props.id ? { id: props.id } : {}),
        'aria-multiline': 'true',
        role: 'textbox',
      },
    },
    onUpdate: ({ editor: current }) => {
      if (isEmpty(current)) props.onChange(null);
      else props.onChange(props.format === 'json' ? current.getJSON() : current.getHTML());
    },
  });

  return (
    <div
      className={cn(
        'cpt-prose overflow-hidden rounded-md border bg-background shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
        props.invalid && 'border-destructive',
      )}
    >
      {editor && !props.disabled && <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      link: e.isActive('link'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const buttons: Array<[string, LucideIcon, boolean, () => void]> = [
    ['Bold', Bold, state.bold, () => chain().toggleBold().run()],
    ['Italic', Italic, state.italic, () => chain().toggleItalic().run()],
    ['Strikethrough', Strikethrough, state.strike, () => chain().toggleStrike().run()],
    ['Inline code', Code, state.code, () => chain().toggleCode().run()],
    ['Heading 2', Heading2, state.h2, () => chain().toggleHeading({ level: 2 }).run()],
    ['Heading 3', Heading3, state.h3, () => chain().toggleHeading({ level: 3 }).run()],
    ['Bulleted list', List, state.bullet, () => chain().toggleBulletList().run()],
    ['Numbered list', ListOrdered, state.ordered, () => chain().toggleOrderedList().run()],
    ['Quote', Quote, state.quote, () => chain().toggleBlockquote().run()],
    ['Code block', SquareCode, state.codeBlock, () => chain().toggleCodeBlock().run()],
    [
      'Link',
      Link2,
      state.link,
      () => {
        if (state.link) {
          chain().unsetLink().run();
          return;
        }
        const href = globalThis.prompt?.('Link URL', 'https://');
        if (href) chain().extendMarkRange('link').setLink({ href }).run();
      },
    ],
  ];
  return (
    <div
      className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-1.5 py-1"
      role="toolbar"
      aria-label="Formatting"
    >
      {buttons.map(([label, Icon, active, run]) => (
        <Toggle.Root
          key={label}
          pressed={active}
          onPressedChange={run}
          aria-label={label}
          title={label}
          className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground data-[state=on]:bg-accent data-[state=on]:text-foreground"
        >
          <Icon className="size-3.5" />
        </Toggle.Root>
      ))}
      <span className="mx-1 h-4 w-px bg-border" />
      <button
        type="button"
        aria-label="Undo"
        title="Undo"
        disabled={!state.canUndo}
        onClick={() => chain().undo().run()}
        className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
      >
        <Undo2 className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Redo"
        title="Redo"
        disabled={!state.canRedo}
        onClick={() => chain().redo().run()}
        className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
      >
        <Redo2 className="size-3.5" />
      </button>
    </div>
  );
}
