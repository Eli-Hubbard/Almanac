import React, { useState } from 'react';
import katex from 'katex';
import { extractFrontmatter } from '../lib/vaultTree';
import { escapeHtml } from '../lib/utils';

interface MarkdownNoteProps {
  content: string;
  onToggleCheckbox: (lineIndex: number) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenAttachment?: (filename: string) => void;
}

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

// Safely tokenize inline markdown + inline math ($...$ or \(...\)) + Obsidian [[wikilinks]] & @{date}
function renderInline(
  text: string,
  keyPrefix = 'il',
  onOpenWikilink?: (target: string) => void,
  onOpenAttachment?: (filename: string) => void
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let i = 0;
  let buf = '';
  let k = 0;

  const flush = () => {
    if (buf) {
      out.push(<React.Fragment key={`${keyPrefix}_t${k++}`}>{buf}</React.Fragment>);
      buf = '';
    }
  };

  while (i < text.length) {
    // Obsidian embed ![[file.png]] — treat as attachment chip, NOT a broken note wikilink
    if (text.startsWith('![[', i)) {
      const end = text.indexOf(']]', i + 3);
      if (end !== -1 && !text.slice(i + 3, end).includes('\n')) {
        const name = text.slice(i + 3, end).split('|')[0].trim();
        flush();
        out.push(
          <button
            key={`${keyPrefix}_emb${k++}`}
            type="button"
            className="tag font-mono"
            style={{ fontSize: 11, verticalAlign: 'baseline', cursor: onOpenAttachment ? 'pointer' : 'default' }}
            onClick={() => onOpenAttachment?.(name)}
            title={onOpenAttachment ? `Preview ${name}` : name}
          >
            📎 {name}
          </button>
        );
        i = end + 2;
        continue;
      }
    }

    // Obsidian wikilink [[Target]] or [[Target|Alias]]
    if (text.startsWith('[[', i)) {
      const end = text.indexOf(']]', i + 2);
      if (end !== -1 && !text.slice(i + 2, end).includes('\n')) {
        const inner = text.slice(i + 2, end).trim();
        const [left, alias] = inner.split('|');
        const [target] = left.split('#');
        const display = alias?.trim() || target.trim();
        flush();
        out.push(
          <button
            key={`${keyPrefix}_wl${k++}`}
            type="button"
            className="wikilink-btn"
            onClick={() => onOpenWikilink?.(target.trim())}
          >
            {display}
          </button>
        );
        i = end + 2;
        continue;
      }
    }

    // Obsidian date token @{YYYY-MM-DD}
    if (text.startsWith('@{', i)) {
      const m = text.slice(i).match(/^@\{(\d{4}-\d{2}-\d{2})\}/);
      if (m) {
        flush();
        out.push(
          <span key={`${keyPrefix}_dt${k++}`} className="kanban-date-chip font-mono">
            {m[1]}
          </span>
        );
        i += m[0].length;
        continue;
      }
    }

    // Escaped dollar or backslash punctuation
    if (text[i] === '\\' && i + 1 < text.length && text[i + 1] === '$') {
      buf += '$';
      i += 2;
      continue;
    }

    // Inline math \( ... \)
    if (text.startsWith('\\(', i)) {
      const end = text.indexOf('\\)', i + 2);
      if (end !== -1) {
        flush();
        const tex = text.slice(i + 2, end);
        out.push(
          <span
            key={`${keyPrefix}_m${k++}`}
            className="math-inline"
            dangerouslySetInnerHTML={{ __html: renderLatex(tex, false) }}
          />
        );
        i = end + 2;
        continue;
      }
    }

    // Inline math $ ... $ (ignore $$ and bare currency like "$20 and $30")
    if (text[i] === '$' && text[i + 1] !== '$' && text[i + 1] !== ' ' && i + 1 < text.length) {
      let end = -1;
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] === '\\' && text[j + 1] === '$') {
          j++;
          continue;
        }
        if (text[j] === '$') {
          if (text[j - 1] !== ' ') {
            end = j;
          }
          break;
        }
      }
      if (end !== -1) {
        const tex = text.slice(i + 1, end);
        // Avoid treating "$10 and $20" as math if it starts with digit and has spaces/currency pattern
        const looksLikeCurrency = /^\d[\d,.]*\s+(and|or|to|for|per)\s+/i.test(tex);
        if (!looksLikeCurrency && tex.trim().length > 0) {
          flush();
          out.push(
            <span
              key={`${keyPrefix}_m${k++}`}
              className="math-inline"
              dangerouslySetInnerHTML={{ __html: renderLatex(tex, false) }}
            />
          );
          i = end + 1;
          continue;
        }
      }
    }

    // Inline code `...`
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        flush();
        out.push(<code key={`${keyPrefix}_c${k++}`}>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    // Bold **...**
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end !== -1) {
        flush();
        out.push(
          <strong key={`${keyPrefix}_b${k++}`}>
            {renderInline(text.slice(i + 2, end), `${keyPrefix}_bi${k}`, onOpenWikilink, onOpenAttachment)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2);
      if (end !== -1) {
        flush();
        out.push(
          <del key={`${keyPrefix}_s${k++}`} style={{ color: 'var(--ink-faint)' }}>
            {renderInline(text.slice(i + 2, end), `${keyPrefix}_si${k}`, onOpenWikilink, onOpenAttachment)}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // Italic *...* (single asterisk)
    if (text[i] === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ') {
      const end = text.indexOf('*', i + 1);
      if (end !== -1 && text[end - 1] !== ' ') {
        flush();
        out.push(
          <em key={`${keyPrefix}_e${k++}`}>
            {renderInline(text.slice(i + 1, end), `${keyPrefix}_ei${k}`, onOpenWikilink, onOpenAttachment)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    // Markdown Link [label](url)
    if (text[i] === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const url = text.slice(closeBracket + 2, closeParen).trim();
          const safe = /^(https?:\/\/|mailto:|#)/i.test(url);
          flush();
          if (safe) {
            out.push(
              <a
                key={`${keyPrefix}_a${k++}`}
                href={url}
                target={url.startsWith('#') ? undefined : '_blank'}
                rel={url.startsWith('#') ? undefined : 'noopener noreferrer'}
              >
                {label}
              </a>
            );
          } else {
            out.push(<span key={`${keyPrefix}_a${k++}`}>{label}</span>);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    buf += text[i];
    i++;
  }

  flush();
  return out;
}

function splitTableRow(row: string): string[] {
  const cleaned = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let buf = '';
  let inMath = false;
  let inWiki = false;
  let inCode = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '\\' && i + 1 < cleaned.length) {
      buf += ch + cleaned[i + 1];
      i++;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    else if (!inCode && ch === '$') inMath = !inMath;
    else if (!inCode && !inMath && cleaned.startsWith('[[', i)) {
      inWiki = true;
      buf += '[[';
      i++;
      continue;
    } else if (inWiki && cleaned.startsWith(']]', i)) {
      inWiki = false;
      buf += ']]';
      i++;
      continue;
    }

    if (ch === '|' && !inMath && !inWiki && !inCode) {
      cells.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  cells.push(buf.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(t);
}

export const MarkdownNote: React.FC<MarkdownNoteProps> = ({
  content,
  onToggleCheckbox,
  onOpenWikilink,
  onOpenAttachment,
}) => {
  const fm = extractFrontmatter(content);
  const fmLineOffset = fm.raw ? fm.raw.split('\n').length - 1 : 0;
  const lines = fm.body.split('\n');
  const nodes: React.ReactNode[] = [];

  if (fm.isKanban || fm.tags.length > 0) {
    nodes.push(
      <div key="fm_strip" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {fm.isKanban && <span className="tag tag-accent">Obsidian Kanban</span>}
        {fm.tags.map((t) => (
          <span key={t} className="tag font-mono" style={{ fontSize: 10.5 }}>
            #{t}
          </span>
        ))}
      </div>
    );
  }

  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block ```...```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      if (lang === 'latex' || lang === 'math' || lang === 'tex') {
        nodes.push(<MathBlock key={`math_f_${i}`} tex={buf.join('\n')} />);
      } else {
        nodes.push(
          <pre key={`code_${i}`}>
            {lang && (
              <div className="eyebrow" style={{ marginBottom: 6, fontSize: 9.5 }}>
                {lang}
              </div>
            )}
            <code>{buf.join('\n')}</code>
          </pre>
        );
      }
      i++;
      continue;
    }

    // Display math block $$...$$ or \[...\]
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        nodes.push(<MathBlock key={`math_s_${i}`} tex={trimmed.slice(2, -2)} />);
        i++;
        continue;
      }
      const buf: string[] = [];
      const firstRest = trimmed.slice(2);
      if (firstRest) buf.push(firstRest);
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const lastPart = lines[i].trim().slice(0, -2);
        if (lastPart) buf.push(lastPart);
      }
      nodes.push(<MathBlock key={`math_m_${i}`} tex={buf.join('\n')} />);
      i++;
      continue;
    }

    if (trimmed.startsWith('\\[')) {
      if (trimmed.endsWith('\\]') && trimmed.length > 4) {
        nodes.push(<MathBlock key={`math_bs_${i}`} tex={trimmed.slice(2, -2)} />);
        i++;
        continue;
      }
      const buf: string[] = [];
      const firstRest = trimmed.slice(2);
      if (firstRest) buf.push(firstRest);
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('\\]')) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const lastPart = lines[i].trim().slice(0, -2);
        if (lastPart) buf.push(lastPart);
      }
      nodes.push(<MathBlock key={`math_bm_${i}`} tex={buf.join('\n')} />);
      i++;
      continue;
    }

    // Markdown table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      nodes.push(
        <div key={`tbl_${i}`} className="note-table-wrap">
          <table className="note-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h, `th_${i}_${hi}`, onOpenWikilink, onOpenAttachment)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{renderInline(r[ci] ?? '', `td_${i}_${ri}_${ci}`, onOpenWikilink, onOpenAttachment)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Horizontal rule --- or ***
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`hr_${i}`} className="note-hr" />);
      i++;
      continue;
    }

    // Headings
    if (/^###\s+/.test(line)) {
      nodes.push(<h3 key={i}>{renderInline(line.replace(/^###\s+/, ''), `h3_${i}`, onOpenWikilink, onOpenAttachment)}</h3>);
    } else if (/^##\s+/.test(line)) {
      nodes.push(<h2 key={i}>{renderInline(line.replace(/^##\s+/, ''), `h2_${i}`, onOpenWikilink, onOpenAttachment)}</h2>);
    } else if (/^#\s+/.test(line)) {
      nodes.push(<h1 key={i}>{renderInline(line.replace(/^#\s+/, ''), `h1_${i}`, onOpenWikilink, onOpenAttachment)}</h1>);
    } else if (/^>\s?/.test(line)) {
      nodes.push(<blockquote key={i}>{renderInline(line.replace(/^>\s?/, ''), `bq_${i}`, onOpenWikilink, onOpenAttachment)}</blockquote>);
    } else if (/^(\s*)[-*]\s+\[([ xX])\]\s+/.test(line)) {
      const m = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/)!;
      const indent = Math.min(48, Math.floor((m[1]?.length ?? 0) / 2) * 18);
      const checked = m[2].toLowerCase() === 'x';
      const label = m[3];
      const lineIndex = i + fmLineOffset;
      nodes.push(
        <div
          key={i}
          style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: '7px 0', paddingLeft: indent }}
        >
          <button
            type="button"
            className={`check-box ${checked ? 'checked' : ''}`}
            style={{ width: 17, height: 17, marginTop: 3 }}
            onClick={() => onToggleCheckbox(lineIndex)}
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
          <span className={`task-title-wrap ${checked ? 'done' : ''}`} style={{ lineHeight: 1.55 }}>
            {renderInline(label, `chk_${i}`, onOpenWikilink, onOpenAttachment)}
          </span>
        </div>
      );
    } else if (/^[-*]\s+/.test(line)) {
      nodes.push(
        <div key={i} style={{ display: 'flex', gap: 9, margin: '5px 0', paddingLeft: 4 }}>
          <span style={{ color: 'var(--accent)', flexShrink: 0 }}>—</span>
          <span>{renderInline(line.replace(/^[-*]\s+/, ''), `ul_${i}`, onOpenWikilink, onOpenAttachment)}</span>
        </div>
      );
    } else if (/^\d+\.\s+/.test(line)) {
      const m = line.match(/^(\d+\.)\s+(.*)$/);
      nodes.push(
        <div key={i} style={{ display: 'flex', gap: 9, margin: '5px 0', paddingLeft: 4 }}>
          <span className="font-mono tabular" style={{ fontSize: 12.5, color: 'var(--ink-muted)', paddingTop: 2, minWidth: 20 }}>
            {m?.[1]}
          </span>
          <span>{renderInline(m?.[2] ?? line, `ol_${i}`, onOpenWikilink, onOpenAttachment)}</span>
        </div>
      );
    } else if (trimmed === '') {
      nodes.push(<div key={i} style={{ height: 10 }} />);
    } else {
      nodes.push(<p key={i}>{renderInline(line, `p_${i}`, onOpenWikilink, onOpenAttachment)}</p>);
    }

    i++;
  }

  return <div className="prose-note">{nodes}</div>;
};
