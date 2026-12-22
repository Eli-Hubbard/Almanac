import React, { useEffect, useRef, useState } from 'react';
import { Course, NoteItem } from '../types';
import { extractTasksFromNote, summarizeNote } from '../agents/courseAgent';
import { formatTimestamp, uid } from '../lib/date';
import { triggerTextDownload } from '../lib/ics';
import { MarkdownNote } from './MarkdownNote';
import { IconArrowLeft, IconChevronDown, IconDownload, IconPlus, IconPrint, IconTrash } from './Icons';

interface NotesViewProps {
  courses: Course[];
  notes: NoteItem[];
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onSaveNote: (note: NoteItem) => void;
  onDeleteNote: (id: string) => void;
  onExtractTasks: (items: ReturnType<typeof extractTasksFromNote>) => void;
}

type NoteMode = 'read' | 'split' | 'edit';

const LATEX_SNIPPETS: Array<{ label: string; preview: string; insert: string }> = [
  { label: 'Fraction', preview: 'a/b', insert: '\\frac{a}{b}' },
  { label: 'Definite Integral', preview: '∫ₐᵇ', insert: '\\int_{a}^{b} f(x)\\,dx' },
  { label: 'Surface / Double Integral', preview: '∬_S', insert: '\\iint_{S} (\\nabla \\times \\mathbf{F}) \\cdot d\\mathbf{S}' },
  { label: 'Closed Line Integral', preview: '∮_C', insert: '\\oint_{C} \\mathbf{F} \\cdot d\\mathbf{r}' },
  { label: 'Summation', preview: '∑', insert: '\\sum_{i=1}^{n} a_i' },
  { label: 'Limit', preview: 'lim', insert: '\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1' },
  { label: 'Partial Derivative', preview: '∂f/∂x', insert: '\\frac{\\partial f}{\\partial x}' },
  { label: 'Matrix (2×2)', preview: '[a b]', insert: '\\begin{bmatrix}\na & b \\\\\nc & d\n\\end{bmatrix}' },
  { label: 'Square Root', preview: '√x', insert: '\\sqrt{x^2 + y^2}' },
  { label: 'Aligned Equations', preview: 'align', insert: '\\begin{aligned}\nf(x) &= x^2 + 2x + 1 \\\\\n     &= (x + 1)^2\n\\end{aligned}' },
];

const GREEK_LOWER: Array<{ sym: string; tex: string; label: string }> = [
  { sym: 'α', tex: '\\alpha', label: 'alpha' },
  { sym: 'β', tex: '\\beta', label: 'beta' },
  { sym: 'γ', tex: '\\gamma', label: 'gamma' },
  { sym: 'δ', tex: '\\delta', label: 'delta' },
  { sym: 'ε', tex: '\\varepsilon', label: 'eps' },
  { sym: 'ζ', tex: '\\zeta', label: 'zeta' },
  { sym: 'η', tex: '\\eta', label: 'eta' },
  { sym: 'θ', tex: '\\theta', label: 'theta' },
  { sym: 'κ', tex: '\\kappa', label: 'kappa' },
  { sym: 'λ', tex: '\\lambda', label: 'lambda' },
  { sym: 'μ', tex: '\\mu', label: 'mu' },
  { sym: 'ν', tex: '\\nu', label: 'nu' },
  { sym: 'ξ', tex: '\\xi', label: 'xi' },
  { sym: 'π', tex: '\\pi', label: 'pi' },
  { sym: 'ρ', tex: '\\rho', label: 'rho' },
  { sym: 'σ', tex: '\\sigma', label: 'sigma' },
  { sym: 'τ', tex: '\\tau', label: 'tau' },
  { sym: 'φ', tex: '\\phi', label: 'phi' },
  { sym: 'χ', tex: '\\chi', label: 'chi' },
  { sym: 'ψ', tex: '\\psi', label: 'psi' },
  { sym: 'ω', tex: '\\omega', label: 'omega' },
];

const GREEK_UPPER: Array<{ sym: string; tex: string; label: string }> = [
  { sym: 'Γ', tex: '\\Gamma', label: 'Gamma' },
  { sym: 'Δ', tex: '\\Delta', label: 'Delta' },
  { sym: 'Θ', tex: '\\Theta', label: 'Theta' },
  { sym: 'Λ', tex: '\\Lambda', label: 'Lambda' },
  { sym: 'Ξ', tex: '\\Xi', label: 'Xi' },
  { sym: 'Π', tex: '\\Pi', label: 'Pi' },
  { sym: 'Σ', tex: '\\Sigma', label: 'Sigma' },
  { sym: 'Φ', tex: '\\Phi', label: 'Phi' },
  { sym: 'Ψ', tex: '\\Psi', label: 'Psi' },
  { sym: 'Ω', tex: '\\Omega', label: 'Omega' },
  { sym: '∂', tex: '\\partial', label: 'partial' },
  { sym: '∇', tex: '\\nabla', label: 'nabla' },
];

function isCursorInsideMath(content: string, pos: number): boolean {
  const before = content.slice(0, pos);
  const blockCount = (before.match(/\$\$/g) ?? []).length;
  if (blockCount % 2 === 1) return true;
  // Strip $$ pairs before counting single $
  const stripped = before.replace(/\$\$/g, '');
  let inlineCount = 0;
  for (let i = 0; i < stripped.length; i++) {
    if (stripped[i] === '$' && stripped[i - 1] !== '\\') inlineCount++;
  }
  return inlineCount % 2 === 1;
}

export const NotesView: React.FC<NotesViewProps> = ({
  courses,
  notes,
  selectedNoteId,
  onSelectNote,
  onSaveNote,
  onDeleteNote,
  onExtractTasks,
}) => {
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const [mode, setMode] = useState<NoteMode>('read');
  const [formatMenuOpen, setFormatMenuOpen] = useState(false);
  const [mathMenuOpen, setMathMenuOpen] = useState(false);
  const [greekMenuOpen, setGreekMenuOpen] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!formatMenuOpen && !mathMenuOpen && !greekMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setFormatMenuOpen(false);
        setMathMenuOpen(false);
        setGreekMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFormatMenuOpen(false);
        setMathMenuOpen(false);
        setGreekMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [formatMenuOpen, mathMenuOpen, greekMenuOpen]);

  const filtered = [...notes]
    .filter((n) => courseFilter === 'all' || n.courseId === courseFilter)
    .filter((n) => !search.trim() || `${n.title} ${n.content} ${n.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt));

  const selected = notes.find((n) => n.id === selectedNoteId) ?? null;
  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code;

  const createNote = () => {
    const newNote: NoteItem = {
      id: uid('note'),
      title: 'Untitled note',
      courseId: courseFilter === 'all' ? courses[0]?.id : courseFilter,
      content: '## Main Points\n\n- \n\n## Equations\n\n$$\nf(x) = \n$$\n\n## Follow-ups\n\n- [ ] ',
      tags: [],
      updatedAt: new Date().toISOString(),
    };
    onSaveNote(newNote);
    onSelectNote(newNote.id);
    setMode(typeof window !== 'undefined' && window.innerWidth >= 1120 ? 'split' : 'edit');
  };

  const toggleLineCheckbox = (lineIdx: number) => {
    if (!selected) return;
    const lines = selected.content.split('\n');
    const line = lines[lineIdx];
    if (!line) return;
    if (/\[x\]/i.test(line)) {
      lines[lineIdx] = line.replace(/\[[xX]\]/, '[ ]');
    } else if (/\[\s\]/.test(line)) {
      lines[lineIdx] = line.replace(/\[\s\]/, '[x]');
    }
    onSaveNote({ ...selected, content: lines.join('\n'), updatedAt: new Date().toISOString() });
  };

  const updateContent = (next: string) => {
    if (!selected) return;
    onSaveNote({ ...selected, content: next, updatedAt: new Date().toISOString() });
  };

  // Insert or wrap text right at cursor position
  const insertAtCursor = (before: string, after = '', placeholder = '') => {
    if (!selected) return;
    const el = editorRef.current;
    if (!el) {
      updateContent(`${selected.content}${selected.content.endsWith('\n') ? '' : '\n'}${before}${placeholder}${after}`);
      if (mode === 'read') setMode('edit');
      return;
    }
    const start = el.selectionStart ?? selected.content.length;
    const end = el.selectionEnd ?? selected.content.length;
    const selectedText = selected.content.slice(start, end);
    const body = selectedText || placeholder;
    const next = selected.content.slice(0, start) + before + body + after + selected.content.slice(end);
    updateContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursorStart = start + before.length;
      const cursorEnd = cursorStart + body.length;
      el.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const insertLatexBlock = (tex: string) => {
    if (!selected) return;
    const el = editorRef.current;
    const snippet = `\n$$\n${tex}\n$$\n`;
    if (!el) {
      updateContent(`${selected.content}${snippet}`);
      setMode(window.innerWidth >= 1120 ? 'split' : 'edit');
      setMathMenuOpen(false);
      return;
    }
    insertAtCursor('$$\n', '\n$$', tex);
    setMathMenuOpen(false);
  };

  const insertGreek = (tex: string) => {
    if (!selected) return;
    const el = editorRef.current;
    const pos = el?.selectionStart ?? selected.content.length;
    const insideMath = isCursorInsideMath(selected.content, pos);
    const payload = insideMath ? `${tex} ` : `$${tex}$`;
    insertAtCursor(payload, '', '');
    setGreekMenuOpen(false);
  };

  // Editor keyboard shortcuts + smart list continuation
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!selected) return;
    const mod = e.metaKey || e.ctrlKey;

    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      insertAtCursor('**', '**', 'bold text');
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      insertAtCursor('*', '*', 'italic text');
      return;
    }
    if (mod && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      insertAtCursor('$', '$', 'x');
      return;
    }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      setMode((m) => (m === 'read' ? 'edit' : 'read'));
      return;
    }

    // Smart Markdown list continuation on Enter
    if (e.key === 'Enter' && !e.shiftKey && !mod) {
      const el = e.currentTarget;
      const pos = el.selectionStart;
      const lineStart = selected.content.lastIndexOf('\n', pos - 1) + 1;
      const line = selected.content.slice(lineStart, pos);

      const checkMatch = line.match(/^(\s*[-*]\s+\[[ xX]\]\s+)(.*)$/);
      const bulletMatch = line.match(/^(\s*[-*]\s+)(.*)$/);
      const numMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);

      if (checkMatch) {
        e.preventDefault();
        if (!checkMatch[2].trim()) {
          const next = selected.content.slice(0, lineStart) + selected.content.slice(pos);
          updateContent(next);
          requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        } else {
          insertAtCursor('\n- [ ] ', '', '');
        }
      } else if (bulletMatch) {
        e.preventDefault();
        if (!bulletMatch[2].trim()) {
          const next = selected.content.slice(0, lineStart) + selected.content.slice(pos);
          updateContent(next);
          requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        } else {
          insertAtCursor(`\n${bulletMatch[1]}`, '', '');
        }
      } else if (numMatch) {
        e.preventDefault();
        if (!numMatch[3].trim()) {
          const next = selected.content.slice(0, lineStart) + selected.content.slice(pos);
          updateContent(next);
          requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        } else {
          const nextNum = parseInt(numMatch[2], 10) + 1;
          insertAtCursor(`\n${numMatch[1]}${nextNum}. `, '', '');
        }
      }
    }
  };

  const handleSummarize = () => {
    if (!selected) return;
    const summary = summarizeNote(selected);
    onSaveNote({ ...selected, summary, updatedAt: new Date().toISOString() });
  };

  const showEditor = mode === 'edit' || mode === 'split';
  const showPreview = mode === 'read' || mode === 'split';

  return (
    <div className="view-enter">
      <div
        style={{
          padding: '20px clamp(16px, 3vw, 36px) 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
          gap: 12,
        }}
        className="no-print"
      >
        <div>
          <h1 className="display-md">Notes</h1>
          <div className="eyebrow" style={{ marginTop: 4 }}>
            Native Markdown · KaTeX LaTeX · Tables & checklists
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={createNote}>
          <IconPlus size={13} /> New note
        </button>
      </div>

      <div className={`notes-layout ${selected ? 'has-selected' : ''}`}>
        {/* Sidebar list */}
        <aside className="notes-list no-print">
          <div style={{ padding: 12, borderBottom: '1px solid var(--rule-soft)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input
              className="field-input"
              style={{ padding: '7px 10px', fontSize: 13 }}
              placeholder="Search notes..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="field-select"
              style={{ padding: '6px 8px', fontSize: 12 }}
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
            >
              <option value="all">All courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </div>

          {filtered.length === 0 ? (
            <div style={{ padding: 20, fontSize: 13.5, color: 'var(--ink-muted)' }}>No matching notes.</div>
          ) : (
            filtered.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`inbox-item ${selected?.id === n.id ? 'selected' : ''}`}
                onClick={() => onSelectNote(n.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="font-mono" style={{ fontSize: 10, color: n.pinned ? 'var(--accent-ink)' : 'var(--ink-faint)' }}>
                    {courseCode(n.courseId) || 'NOTE'}
                    {n.pinned ? ' · PINNED' : ''}
                  </span>
                  <span className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                    {formatTimestamp(n.updatedAt)}
                  </span>
                </div>
                <div className="font-display" style={{ fontSize: 16.5, marginTop: 3, lineHeight: 1.25 }}>
                  {n.title}
                </div>
              </button>
            ))
          )}
        </aside>

        {/* Note Editor / Reader */}
        <section className="notes-editor-wrap">
          {!selected ? (
            <div style={{ paddingTop: 44, color: 'var(--ink-muted)' }}>
              <div className="font-display" style={{ fontSize: 24, color: 'var(--ink)', marginBottom: 6 }}>
                Open a note or start a blank page.
              </div>
              <p style={{ fontSize: 14, maxWidth: '46ch' }}>
                Write native Markdown with live LaTeX math (<code>$...$</code> and <code>$$...$$</code>), tables, and checklists—and let Archivist pull action items straight into your tasks.
              </p>
            </div>
          ) : (
            <div key={selected.id} className="pane-enter" style={{ maxWidth: mode === 'split' ? 1160 : 760 }}>
              <button
                type="button"
                className="btn btn-ghost btn-xs show-mobile no-print"
                style={{ marginBottom: 12, paddingLeft: 0 }}
                onClick={() => onSelectNote(null)}
              >
                <IconArrowLeft size={13} /> All notes
              </button>

              {/* Toolbar */}
              <div
                className="no-print"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  paddingBottom: 12,
                  borderBottom: '1px solid var(--rule)',
                  marginBottom: 18,
                }}
              >
                <div className="seg-group">
                  <button
                    type="button"
                    className={`seg-btn ${mode === 'read' ? 'active' : ''}`}
                    onClick={() => setMode('read')}
                  >
                    Read
                  </button>
                  <button
                    type="button"
                    className={`seg-btn hide-mobile ${mode === 'split' ? 'active' : ''}`}
                    onClick={() => setMode('split')}
                  >
                    Split
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${mode === 'edit' ? 'active' : ''}`}
                    onClick={() => setMode('edit')}
                  >
                    Edit
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-xs btn-soft" onClick={handleSummarize}>
                    Summarize
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => onExtractTasks(extractTasksFromNote(selected, courses))}
                  >
                    Extract tasks
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() =>
                      triggerTextDownload(
                        `${selected.title.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}.md`,
                        `# ${selected.title}\n\n${selected.content}`,
                        'text/markdown'
                      )
                    }
                    title="Export Markdown"
                  >
                    <IconDownload size={12} /> .md
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft hide-mobile"
                    onClick={() => window.print()}
                    title="Print"
                  >
                    <IconPrint size={12} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => onDeleteNote(selected.id)}
                    aria-label="Delete note"
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              </div>

              {/* Metadata row */}
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }} className="no-print">
                <select
                  className="field-select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                  value={selected.courseId ?? ''}
                  onChange={(e) =>
                    onSaveNote({ ...selected, courseId: e.target.value || undefined, updatedAt: new Date().toISOString() })
                  }
                >
                  <option value="">General</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`tag ${selected.pinned ? 'tag-accent' : ''}`}
                  onClick={() => onSaveNote({ ...selected, pinned: !selected.pinned })}
                >
                  {selected.pinned ? 'Pinned' : 'Pin note'}
                </button>
                {showEditor && (
                  <span className="font-mono hide-mobile" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                    ⌘B bold · ⌘I italic · ⌘M inline math · ⌘E read/edit
                  </span>
                )}
              </div>

              {/* Title (auto-wrapping serif textarea so long titles never clip on phone) */}
              <textarea
                rows={1}
                value={selected.title}
                onChange={(e) => {
                  onSaveNote({ ...selected, title: e.target.value, updatedAt: new Date().toISOString() });
                  e.target.style.height = 'auto';
                  e.target.style.height = `${e.target.scrollHeight}px`;
                }}
                ref={(el) => {
                  if (el) {
                    el.style.height = 'auto';
                    el.style.height = `${el.scrollHeight}px`;
                  }
                }}
                className="display-lg"
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  marginBottom: 16,
                  outline: 'none',
                  resize: 'none',
                  overflow: 'hidden',
                  lineHeight: 1.15,
                  fontSize: 'clamp(1.7rem, 3vw, 2.45rem)',
                }}
              />

              {/* Clean Dropdown Formatting Controls */}
              {showEditor && (
                <div
                  ref={menuWrapRef}
                  className="no-print"
                  style={{
                    display: 'flex',
                    gap: 8,
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    padding: '6px 0 14px',
                    marginBottom: 14,
                    borderBottom: '1px solid var(--rule-soft)',
                  }}
                >
                  <div className="notes-toolbar-menu">
                    <button
                      type="button"
                      className="btn btn-xs btn-soft"
                      aria-expanded={formatMenuOpen}
                      onClick={() => {
                        setMathMenuOpen(false);
                        setGreekMenuOpen(false);
                        setFormatMenuOpen((v) => !v);
                      }}
                    >
                      Insert <IconChevronDown size={12} />
                    </button>
                    {formatMenuOpen && (
                      <div className="notes-snippet-popover">
                        <div className="notes-menu-section">Text</div>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('## ', '', 'Section'); setFormatMenuOpen(false); }}>
                          <span>Heading</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>##</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('**', '**', 'bold'); setFormatMenuOpen(false); }}>
                          <span><strong>Bold</strong></span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>⌘B</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('*', '*', 'italic'); setFormatMenuOpen(false); }}>
                          <span><em>Italic</em></span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>⌘I</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('> ', '', 'Key quote'); setFormatMenuOpen(false); }}>
                          <span>Quote</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>&gt;</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('\n---\n', '', ''); setFormatMenuOpen(false); }}>
                          <span>Divider</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>---</span>
                        </button>

                        <div className="notes-menu-section">Structure</div>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('- [ ] ', '', 'Task item'); setFormatMenuOpen(false); }}>
                          <span>Checklist</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>- [ ]</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('- ', '', 'Point'); setFormatMenuOpen(false); }}>
                          <span>Bullet list</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>-</span>
                        </button>
                        <button
                          type="button"
                          className="notes-snippet-item"
                          onClick={() => {
                            insertAtCursor('\n| Column A | Column B |\n| --- | --- |\n| Value 1 | Value 2 |\n', '', '');
                            setFormatMenuOpen(false);
                          }}
                        >
                          <span>Table</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>| | |</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('`', '`', 'code'); setFormatMenuOpen(false); }}>
                          <span>Inline code</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>` `</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('```\n', '\n```', 'code block'); setFormatMenuOpen(false); }}>
                          <span>Code block</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>```</span>
                        </button>

                        <div className="notes-menu-section">Math (LaTeX)</div>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('$', '$', 'x^2 + y^2'); setFormatMenuOpen(false); }}>
                          <span style={{ color: 'var(--accent-ink)' }}>Inline math</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}>⌘M</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('$$\n', '\n$$', '\\int_{a}^{b} f(x)\\,dx'); setFormatMenuOpen(false); }}>
                          <span style={{ color: 'var(--accent-ink)' }}>Equation block</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}>$$</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="notes-toolbar-menu">
                    <button
                      type="button"
                      className="btn btn-xs btn-accent"
                      aria-expanded={mathMenuOpen}
                      onClick={() => {
                        setFormatMenuOpen(false);
                        setGreekMenuOpen(false);
                        setMathMenuOpen((v) => !v);
                      }}
                    >
                      Σ LaTeX <IconChevronDown size={12} />
                    </button>
                    {mathMenuOpen && (
                      <div className="notes-snippet-popover">
                        <div className="notes-menu-section">Equation templates</div>
                        {LATEX_SNIPPETS.map((s) => (
                          <button
                            key={s.label}
                            type="button"
                            className="notes-snippet-item"
                            onClick={() => insertLatexBlock(s.insert)}
                          >
                            <span>{s.label}</span>
                            <span className="font-mono" style={{ fontSize: 11, color: 'var(--accent-ink)' }}>
                              {s.preview}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="notes-toolbar-menu">
                    <button
                      type="button"
                      className="btn btn-xs btn-soft"
                      aria-expanded={greekMenuOpen}
                      onClick={() => {
                        setFormatMenuOpen(false);
                        setMathMenuOpen(false);
                        setGreekMenuOpen((v) => !v);
                      }}
                    >
                      Ω Greek <IconChevronDown size={12} />
                    </button>
                    {greekMenuOpen && (
                      <div className="notes-snippet-popover greek-popover">
                        <div className="notes-menu-section">Lowercase</div>
                        <div className="greek-grid">
                          {GREEK_LOWER.map((g) => (
                            <button
                              key={g.tex}
                              type="button"
                              className="greek-cell"
                              onClick={() => insertGreek(g.tex)}
                              title={`Insert ${g.tex}`}
                            >
                              <span className="greek-sym">{g.sym}</span>
                              <span className="greek-name">{g.label}</span>
                            </button>
                          ))}
                        </div>
                        <div className="notes-menu-section">Uppercase &amp; operators</div>
                        <div className="greek-grid">
                          {GREEK_UPPER.map((g) => (
                            <button
                              key={g.tex}
                              type="button"
                              className="greek-cell"
                              onClick={() => insertGreek(g.tex)}
                              title={`Insert ${g.tex}`}
                            >
                              <span className="greek-sym">{g.sym}</span>
                              <span className="greek-name">{g.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="hide-mobile" style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--ink-faint)' }}>
                    Markdown &amp; <code>$...$</code> work as you type
                  </span>
                </div>
              )}

              {/* Summary strip */}
              {selected.summary && selected.summary.length > 0 && showPreview && mode === 'read' && (
                <div
                  style={{
                    borderLeft: '3px solid var(--accent)',
                    background: 'var(--paper-tint)',
                    borderRadius: '0 var(--radius) var(--radius) 0',
                    padding: '12px 16px',
                    marginBottom: 22,
                    fontSize: 13.5,
                  }}
                >
                  <div className="eyebrow" style={{ marginBottom: 6 }}>
                    TL;DR
                  </div>
                  <ul style={{ margin: '0 0 0 16px', padding: 0 }}>
                    {selected.summary.map((s, i) => (
                      <li key={i} style={{ marginBottom: 3 }}>
                        {s}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Editor / Split / Reader Panes */}
              <div key={mode} className={`pane-enter ${mode === 'split' ? 'notes-split-grid' : ''}`}>
                {showEditor && (
                  <textarea
                    ref={editorRef}
                    className="field-textarea font-mono"
                    style={{
                      minHeight: 460,
                      fontSize: 13.5,
                      lineHeight: 1.68,
                      background: 'var(--paper-elevated)',
                      borderColor: 'var(--rule-soft)',
                    }}
                    placeholder="Write Markdown, tables, checklists, or LaTeX ($inline$ and $$block$$)..."
                    value={selected.content}
                    onChange={(e) => updateContent(e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                  />
                )}

                {showPreview && (
                  <div
                    style={{
                      fontSize: 15.5,
                      padding: mode === 'split' ? '4px 0 24px 6px' : 0,
                      minWidth: 0,
                    }}
                  >
                    <MarkdownNote content={selected.content} onToggleCheckbox={toggleLineCheckbox} />
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
