import sanitizeHtml from 'sanitize-html';

/**
 * Server-side HTML sanitization for rich text.
 *
 * Content written in the admin is rendered by storefronts, often with `dangerouslySetInnerHTML`.
 * Sanitizing at write time with an allowlist means no consumer can forget to do it: scripts,
 * event handlers, inline styles, iframes and `javascript:` URLs never reach the database.
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'br',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'strike',
    'sub',
    'sup',
    'mark',
    'blockquote',
    'code',
    'pre',
    'ul',
    'ol',
    'li',
    'a',
    'img',
    'hr',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'figure',
    'figcaption',
    'span',
    'div',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
    '*': ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: attribs.target === '_blank' ? { ...attribs, rel: 'noopener noreferrer' } : attribs,
    }),
  },
};

export function sanitizeRichHtml(html: string): string {
  return sanitizeHtml(html, OPTIONS);
}

/** Whether sanitized HTML has visible content (text or an image). */
export function hasHtmlContent(html: string): boolean {
  return (
    /<img\b/i.test(html) ||
    html
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim() !== ''
  );
}

const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** Relative URLs and http(s)/mailto/tel are safe; everything else (javascript:, data:) is not. */
export function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('#') || trimmed.startsWith('?')) {
    return !trimmed.startsWith('//');
  }
  try {
    return SAFE_SCHEMES.has(new URL(trimmed).protocol);
  } catch {
    return false;
  }
}

export interface RichTextNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichTextNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}

/**
 * Sanitizes a ProseMirror/Tiptap JSON document: drops unsafe `href`/`src` attributes from nodes
 * and marks (e.g. a link mark with `javascript:alert(1)`).
 */
export function sanitizeRichJson(node: RichTextNode): RichTextNode {
  const clean: RichTextNode = { type: node.type };
  if (node.attrs !== undefined) clean.attrs = sanitizeAttrs(node.attrs);
  if (node.text !== undefined) clean.text = node.text;
  if (node.marks !== undefined) {
    clean.marks = node.marks.map((mark) =>
      mark.attrs === undefined
        ? { type: mark.type }
        : { type: mark.type, attrs: sanitizeAttrs(mark.attrs) },
    );
  }
  if (node.content !== undefined) clean.content = node.content.map(sanitizeRichJson);
  return clean;
}

function sanitizeAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if ((key === 'href' || key === 'src') && typeof value === 'string' && !isSafeUrl(value))
      continue;
    result[key] = value;
  }
  return result;
}

/** Plain text of a rich-text JSON document (used for required checks). */
export function richJsonText(node: RichTextNode): string {
  return (node.text ?? '') + (node.content ?? []).map(richJsonText).join('');
}
