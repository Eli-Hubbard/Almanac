import React, { createContext, useContext, useMemo, useState } from 'react';
import ReactMarkdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkBreaks from 'remark-breaks';
import { visit } from 'unist-util-visit';
import katex from 'katex';
import { extractFrontmatter } from '../lib/vaultTree';
import { escapeHtml } from '../lib/utils';

interface MarkdownNoteProps {
  content: string;
  onToggleCheckbox: (lineIndex: number) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenAttachment?: (filename: string) => void;
}

const TaskLineContext = createContext<number | null>(null);

function renderLatex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    });
  } catch {
    return escapeHtml(tex);
  }
}

const MathBlock: React.FC<{ tex: string }> = ({ tex }) => {
  const [copied, setCopied] = useState(false);
  const html = renderLatex(tex, true);

  return (
    <div className="math-block">
      <div
        className="math-block-inner"
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <button
        type="button"
        className="math-copy-btn font-mono"
        onClick={() => {
          navigator.clipboard?.writeText(tex.trim()).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          });
        }}
        title="Copy LaTeX source"
      >
        {copied ? 'Copied' : 'TeX'}
      </button>
    </div>
  );
};

/**
 * Convert LaTeX \[...\] and \(...\) delimiters to $$...$$ / $...$ outside code blocks
 * and inline code while preserving exact line counts so checkbox toggles stay exact.
 */
function normalizeLatexDelimiters(markdown: string): string {
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const ch = fenceMatch[1][0];
        const len = fenceMatch[1].length;
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = len;
        } else if (ch === fenceChar && len >= fenceLen) {
          inFence = false;
        }
        return line;
      }
      if (inFence) return line;

      // Preserve inline `code` segments untouched
      const parts = line.split(/(`[^`]*`)/g);
      return parts
        .map((part, idx) => {
          if (idx % 2 === 1) return part;
          return part
            .replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => `$$${inner}$$`)
            .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => `$${inner}$`)
            .replace(/(^|\s)\\\[$/g, (_, lead: string) => `${lead}$$`)
            .replace(/^\\\](?=\s|$)/g, () => '$$')
            .replace(/(^|\s)\\\]$/g, (_, lead: string) => `${lead}$$`);
        })
        .join('');
    })
    .join('\n');
}

const CALLOUT_LABELS: Record<string, string> = {
  note: 'Note',
  info: 'Info',
  tip: 'Tip',
  hint: 'Hint',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
  danger: 'Caution',
  todo: 'To do',
  question: 'Question',
  success: 'Done',
  failure: 'Missed',
  bug: 'Bug',
  example: 'Example',
  quote: 'Quote',
  abstract: 'Summary',
  summary: 'Summary',
};

interface GenericMdNode {
  type: string;
  value?: string;
  children?: GenericMdNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, string | string[] | boolean>;
    hChildren?: Array<{ type: 'text'; value: string }>;
  };
}

const OBSIDIAN_INLINE_RE = /!\[\[([^\]\n]+)\]\]|\[\[([^\]\n]+)\]\]|@\{(\d{4}-\d{2}-\d{2})\}|==([^=\n]+)==/g;

function splitObsidianText(value: string): GenericMdNode[] | null {
  OBSIDIAN_INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  const out: GenericMdNode[] = [];

  while ((match = OBSIDIAN_INLINE_RE.exec(value)) !== null) {
    if (match.index > lastIndex) {
      out.push({ type: 'text', value: value.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      const name = match[1].split('|')[0].trim();
      out.push({
        type: 'obsidianEmbed',
        value: name,
        data: {
          hName: 'span',
          hProperties: {
            'data-obsidian-kind': 'embed',
            'data-target': name,
          },
        },
        children: [{ type: 'text', value: name }],
      });
    } else if (match[2] !== undefined) {
      const inner = match[2].trim();
      const [left, alias] = inner.split('|');
      const [target] = left.split('#');
      const display = alias?.trim() || target.trim();
      out.push({
        type: 'obsidianWikilink',
        value: display,
        data: {
          hName: 'span',
          hProperties: {
            'data-obsidian-kind': 'wikilink',
            'data-target': target.trim(),
            'data-display': display,
          },
        },
        children: [{ type: 'text', value: display }],
      });
    } else if (match[3] !== undefined) {
      out.push({
        type: 'obsidianDate',
        value: match[3],
        data: {
          hName: 'span',
          hProperties: {
            'data-obsidian-kind': 'date',
            'data-date': match[3],
          },
        },
        children: [{ type: 'text', value: match[3] }],
      });
    } else if (match[4] !== undefined) {
      out.push({
        type: 'obsidianHighlight',
        value: match[4],
        data: {
          hName: 'mark',
          hProperties: { className: ['note-highlight'] },
        },
        children: [{ type: 'text', value: match[4] }],
      });
    }
    lastIndex = match.index + match[0].length;
  }

  if (out.length === 0) return null;
  if (lastIndex < value.length) {
    out.push({ type: 'text', value: value.slice(lastIndex) });
  }
  return out;
}

/**
 * Remark plugin adding Obsidian wikilinks, embeds, date chips, ==highlights==,
 * and > [!NOTE] callouts directly inside the real CommonMark/GFM AST so they
 * nest cleanly inside lists/blockquotes and never fire inside code or math.
 */
function remarkObsidian(rawBody: string) {
  const rawLines = rawBody.split('\n');
  return (tree: GenericMdNode) => {
    // 0. Promote standalone single-line `$$...$$` paragraphs to display MathBlock (preserves exact line counts!)
    visit(tree, 'paragraph', (node: GenericMdNode & { position?: { start?: { line?: number } } }) => {
      if (!node.children || node.children.length !== 1) return;
      const only = node.children[0];
      if (only.type !== 'inlineMath' || typeof only.value !== 'string') return;
      const lineNum = node.position?.start?.line;
      if (typeof lineNum !== 'number') return;
      const rawLine = (rawLines[lineNum - 1] ?? '').replace(/^(?:[ \t]*> ?)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/, '').trim();
      if (rawLine.startsWith('$$') && rawLine.endsWith('$$') && rawLine.length > 4) {
        node.type = 'math';
        node.value = only.value;
        node.data = {
          hName: 'code',
          hProperties: { className: ['language-math', 'math-display'] },
          hChildren: [{ type: 'text', value: only.value }],
        };
        delete node.children;
      }
    });

    // 1. Obsidian callouts on blockquotes
    visit(tree, 'blockquote', (node: GenericMdNode) => {
      const first = node.children?.[0];
      if (!first || first.type !== 'paragraph' || !first.children?.length) return;
      const head = first.children[0];
      if (head.type !== 'text' || typeof head.value !== 'string') return;
      const m = head.value.match(/^\[!([A-Za-z]+)\][+-]?(?:[ \t]+([^\n]*))?(?:\n|$)/);
      if (!m) return;
      const rawType = m[1].toLowerCase();
      const title = (m[2] ?? '').trim() || CALLOUT_LABELS[rawType] || (rawType.charAt(0).toUpperCase() + rawType.slice(1));
      const tone = ['warning', 'caution', 'danger', 'failure', 'bug'].includes(rawType)
        ? 'warn'
        : ['tip', 'hint', 'success'].includes(rawType)
          ? 'tip'
          : 'note';
      node.data = {
        ...node.data,
        hProperties: {
          ...(node.data?.hProperties ?? {}),
          'data-callout': rawType,
          'data-callout-tone': tone,
          'data-callout-title': title,
        },
      };
      const remainder = head.value.slice(m[0].length);
      if (remainder) {
        head.value = remainder;
      } else {
        first.children.shift();
        if (first.children[0]?.type === 'break') {
          first.children.shift();
        }
        if (first.children.length === 0) {
          node.children?.shift();
        }
      }
    });

    // 2. Inline Obsidian tokens inside non-code/non-math text nodes
    visit(tree, 'text', (node: GenericMdNode, index: number | undefined, parent: GenericMdNode | undefined) => {
      if (!parent || index === undefined || typeof node.value !== 'string') return;
      if (
        parent.type === 'code' ||
        parent.type === 'inlineCode' ||
        parent.type === 'math' ||
        parent.type === 'inlineMath' ||
        parent.type === 'obsidianWikilink' ||
        parent.type === 'obsidianEmbed' ||
        parent.type === 'obsidianDate' ||
        parent.type === 'obsidianHighlight'
      ) {
        return;
      }
      const parts = splitObsidianText(node.value);
      if (parts && parent.children) {
        parent.children.splice(index, 1, ...parts);
        return index + parts.length;
      }
    });
  };
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

const TaskCheckbox: React.FC<{ checked: boolean; onToggleCheckbox: (lineIndex: number) => void }> = ({
  checked,
  onToggleCheckbox,
}) => {
  const lineIndex = useContext(TaskLineContext);
  return (
    <button
      type="button"
      className={`check-box note-task-check ${checked ? 'checked' : ''}`}
      onClick={() => {
        if (lineIndex !== null) onToggleCheckbox(lineIndex);
      }}
      aria-label={checked ? 'Uncheck item' : 'Check item'}
    >
      {checked && (
        <svg
          width={11}
          height={11}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="check-svg"
        >
          <path d="M4.5 12.5l5 5 10-10" />
        </svg>
      )}
    </button>
  );
};

export const MarkdownNote: React.FC<MarkdownNoteProps> = ({
  content,
  onToggleCheckbox,
  onOpenWikilink,
  onOpenAttachment,
}) => {
  const fm = useMemo(() => extractFrontmatter(content), [content]);
  const fmLineOffset = useMemo(() => (fm.raw.match(/\r?\n/g) ?? []).length, [fm.raw]);
  const processedBody = useMemo(() => normalizeLatexDelimiters(fm.body), [fm.body]);

  const components = useMemo<Components>(
    () => ({
      a({ href, children, ...props }) {
        const safe = href ?? '#';
        const isAnchor = safe.startsWith('#');
        return (
          <a
            {...props}
            href={safe}
            target={isAnchor ? undefined : '_blank'}
            rel={isAnchor ? undefined : 'noopener noreferrer'}
          >
            {children}
          </a>
        );
      },
      table({ children, ...props }) {
        return (
          <div className="note-table-wrap">
            <table className="note-table" {...props}>
              {children}
            </table>
          </div>
        );
      },
      hr() {
        return <hr className="note-hr" />;
      },
      blockquote({ children, ...props }) {
        const dataProps = props as Record<string, string | undefined>;
        const calloutType = dataProps['data-callout'];
        if (calloutType) {
          const title = dataProps['data-callout-title'] ?? calloutType;
          const tone = dataProps['data-callout-tone'] ?? 'note';
          return (
            <aside className={`note-callout tone-${tone}`}>
              <div className="note-callout-title eyebrow">{title}</div>
              <div className="note-callout-body">{children}</div>
            </aside>
          );
        }
        return <blockquote {...props}>{children}</blockquote>;
      },
      li({ children, className, node, ...props }) {
        const isTask = typeof className === 'string' && className.split(/\s+/).includes('task-list-item');
        if (!isTask) {
          return (
            <li className={className} {...props}>
              {children}
            </li>
          );
        }
        const startLine = node?.position?.start?.line;
        const lineIndex = typeof startLine === 'number' ? startLine - 1 + fmLineOffset : null;
        return (
          <TaskLineContext.Provider value={lineIndex}>
            <li className={className} {...props}>
              {children}
            </li>
          </TaskLineContext.Provider>
        );
      },
      input({ type, checked }) {
        if (type === 'checkbox') {
          return <TaskCheckbox checked={Boolean(checked)} onToggleCheckbox={onToggleCheckbox} />;
        }
        return null;
      },
      pre({ children }) {
        const child = Array.isArray(children) ? children[0] : children;
        if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
          const cls = child.props.className ?? '';
          const match = cls.match(/language-([a-zA-Z0-9_-]+)/);
          const lang = match?.[1]?.toLowerCase() ?? '';
          if (lang === 'math' || lang === 'latex' || lang === 'tex' || cls.includes('math-display')) {
            return <MathBlock tex={extractText(child.props.children)} />;
          }
          return (
            <pre>
              {lang && (
                <div className="eyebrow" style={{ marginBottom: 6, fontSize: 9.5 }}>
                  {lang}
                </div>
              )}
              {child}
            </pre>
          );
        }
        return <pre>{children}</pre>;
      },
      code({ className, children, ...props }) {
        const cls = className ?? '';
        const text = extractText(children);
        if (cls.includes('math-display')) {
          return <MathBlock tex={text} />;
        }
        if (cls.includes('math-inline')) {
          return (
            <span
              className="math-inline"
              dangerouslySetInnerHTML={{ __html: renderLatex(text, false) }}
            />
          );
        }
        return (
          <code className={className} {...props}>
            {children}
          </code>
        );
      },
      span({ children, ...props }) {
        const dataProps = props as Record<string, string | undefined>;
        const kind = dataProps['data-obsidian-kind'];
        if (kind === 'wikilink') {
          const target = dataProps['data-target'] ?? '';
          const display = dataProps['data-display'] ?? target;
          return (
            <button
              type="button"
              className="wikilink-btn"
              onClick={() => onOpenWikilink?.(target)}
            >
              {display}
            </button>
          );
        }
        if (kind === 'embed') {
          const name = dataProps['data-target'] ?? '';
          return (
            <button
              type="button"
              className="tag font-mono"
              style={{ fontSize: 11, verticalAlign: 'baseline', cursor: onOpenAttachment ? 'pointer' : 'default' }}
              onClick={() => onOpenAttachment?.(name)}
              title={onOpenAttachment ? `Preview ${name}` : name}
            >
              📎 {name}
            </button>
          );
        }
        if (kind === 'date') {
          return (
            <span className="kanban-date-chip font-mono">
              {dataProps['data-date'] ?? children}
            </span>
          );
        }
        return <span {...props}>{children}</span>;
      },
      img({ src, alt, ...props }) {
        if (!src || !/^(https?:\/\/|data:image\/)/i.test(src)) {
          return <span className="tag font-mono">{alt || 'image'}</span>;
        }
        return <img src={src} alt={alt ?? ''} className="note-img" loading="lazy" {...props} />;
      },
    }),
    [fmLineOffset, onOpenAttachment, onOpenWikilink, onToggleCheckbox]
  );

  return (
    <div className="prose-note">
      {(fm.isKanban || fm.tags.length > 0) && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {fm.isKanban && <span className="tag tag-accent">Obsidian Kanban</span>}
          {fm.tags.map((t) => (
            <span key={t} className="tag font-mono" style={{ fontSize: 10.5 }}>
              #{t}
            </span>
          ))}
        </div>
      )}
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, remarkBreaks, [remarkObsidian, processedBody]]}
        components={components}
      >
        {processedBody}
      </ReactMarkdown>
    </div>
  );
};
