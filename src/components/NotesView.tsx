import React, { useState } from 'react';
import { Course, NoteItem } from '../types';
import { extractTasksFromNote, summarizeNote } from '../agents/courseAgent';
import { formatTimestamp, uid } from '../lib/date';
import { triggerTextDownload } from '../lib/ics';
import { IconArrowLeft, IconDownload, IconPlus, IconPrint, IconTrash } from './Icons';

interface NotesViewProps {
  courses: Course[];
  notes: NoteItem[];
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onSaveNote: (note: NoteItem) => void;
  onDeleteNote: (id: string) => void;
  onExtractTasks: (items: ReturnType<typeof extractTasksFromNote>) => void;
}

function renderMarkdown(
  content: string,
  onToggleCheckbox: (lineIndex: number) => void
): React.ReactNode {
  const lines = content.split('\n');
  const nodes: React.ReactNode[] = [];
  let inCode = false;
  let codeBuf: string[] = [];

  const renderInline = (text: string): React.ReactNode => {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
    return parts.map((p, i) => {
      if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
      if (p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
      if (p.startsWith('*') && p.endsWith('*')) return <em key={i}>{p.slice(1, -1)}</em>;
      return <React.Fragment key={i}>{p}</React.Fragment>;
    });
  };

  lines.forEach((line, idx) => {
    if (line.trim().startsWith('```')) {
      if (!inCode) {
        inCode = true;
        codeBuf = [];
      } else {
        inCode = false;
        nodes.push(<pre key={`code_${idx}`}>{codeBuf.join('\n')}</pre>);
      }
      return;
    }
    if (inCode) {
      codeBuf.push(line);
      return;
    }

    if (/^###\s+/.test(line)) {
      nodes.push(<h3 key={idx}>{line.replace(/^###\s+/, '')}</h3>);
    } else if (/^##\s+/.test(line)) {
      nodes.push(<h2 key={idx}>{line.replace(/^##\s+/, '')}</h2>);
    } else if (/^#\s+/.test(line)) {
      nodes.push(<h1 key={idx}>{line.replace(/^#\s+/, '')}</h1>);
    } else if (/^>\s+/.test(line)) {
      nodes.push(<blockquote key={idx}>{renderInline(line.replace(/^>\s+/, ''))}</blockquote>);
    } else if (/^[-*]\s+\[([ xX])\]\s+/.test(line)) {
      const checked = /^[-*]\s+\[[xX]\]/.test(line);
      const label = line.replace(/^[-*]\s+\[[ xX]\]\s+/, '');
      nodes.push(
        <div
          key={idx}
          style={{ display: 'flex', alignItems: 'center', gap: 9, margin: '6px 0' }}
        >
          <button
            type="button"
            className={`check-box ${checked ? 'checked' : ''}`}
            style={{ width: 15, height: 15, fontSize: 10 }}
            onClick={() => onToggleCheckbox(idx)}
          >
            {checked ? '✓' : ''}
          </button>
          <span style={{ textDecoration: checked ? 'line-through' : 'none', color: checked ? 'var(--ink-faint)' : 'var(--ink)' }}>
            {renderInline(label)}
          </span>
        </div>
      );
    } else if (/^[-*]\s+/.test(line)) {
      nodes.push(
        <div key={idx} style={{ display: 'flex', gap: 8, margin: '4px 0', paddingLeft: 4 }}>
          <span style={{ color: 'var(--accent)' }}>—</span>
          <span>{renderInline(line.replace(/^[-*]\s+/, ''))}</span>
        </div>
      );
    } else if (/^\d+\.\s+/.test(line)) {
      const m = line.match(/^(\d+\.)\s+(.*)$/);
      nodes.push(
        <div key={idx} style={{ display: 'flex', gap: 8, margin: '4px 0', paddingLeft: 4 }}>
          <span className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)', paddingTop: 2 }}>
            {m?.[1]}
          </span>
          <span>{renderInline(m?.[2] ?? line)}</span>
        </div>
      );
    } else if (line.trim() === '') {
      nodes.push(<div key={idx} style={{ height: 8 }} />);
    } else {
      nodes.push(<p key={idx}>{renderInline(line)}</p>);
    }
  });

  return nodes;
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
  const [mode, setMode] = useState<'edit' | 'read'>('read');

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
      content: '## Main Points\n\n- \n\n## Follow-ups\n\n- [ ] ',
      tags: [],
      updatedAt: new Date().toISOString(),
    };
    onSaveNote(newNote);
    onSelectNote(newNote.id);
    setMode('edit');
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

  const insertSnippet = (snippet: string) => {
    if (!selected) return;
    onSaveNote({
      ...selected,
      content: `${selected.content}${selected.content.endsWith('\n') ? '' : '\n'}${snippet}`,
      updatedAt: new Date().toISOString(),
    });
    setMode('edit');
  };

  const handleSummarize = () => {
    if (!selected) return;
    const summary = summarizeNote(selected);
    onSaveNote({ ...selected, summary, updatedAt: new Date().toISOString() });
  };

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
            Course notebook · Markdown & checklists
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
              <p style={{ fontSize: 14, maxWidth: '42ch' }}>
                Write lecture outlines, pin exam cheat sheets, and let Archivist pull checklist items directly into your task list.
              </p>
            </div>
          ) : (
            <div style={{ maxWidth: 740 }}>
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
                  marginBottom: 20,
                }}
              >
                <div style={{ display: 'inline-flex', border: '1px solid var(--rule)' }}>
                  <button
                    type="button"
                    onClick={() => setMode('read')}
                    style={{
                      padding: '5px 11px',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      background: mode === 'read' ? 'var(--ink)' : 'var(--paper)',
                      color: mode === 'read' ? 'var(--paper)' : 'var(--ink)',
                    }}
                  >
                    Read
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('edit')}
                    style={{
                      padding: '5px 11px',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      background: mode === 'edit' ? 'var(--ink)' : 'var(--paper)',
                      color: mode === 'edit' ? 'var(--paper)' : 'var(--ink)',
                    }}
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
              </div>

              {/* Title */}
              <input
                type="text"
                value={selected.title}
                onChange={(e) =>
                  onSaveNote({ ...selected, title: e.target.value, updatedAt: new Date().toISOString() })
                }
                className="display-lg"
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  marginBottom: 16,
                  outline: 'none',
                  fontSize: 'clamp(1.7rem, 3vw, 2.5rem)',
                }}
              />

              {/* Summary strip */}
              {selected.summary && selected.summary.length > 0 && (
                <div
                  style={{
                    borderLeft: '3px solid var(--accent)',
                    background: 'var(--paper-tint)',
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

              {mode === 'edit' ? (
                <div>
                  <div className="no-print" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => insertSnippet('## Heading\n')}>
                      H2
                    </button>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => insertSnippet('- [ ] ')}>
                      Checklist
                    </button>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => insertSnippet('- ')}>
                      Bullet
                    </button>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => insertSnippet('> Key takeaway\n')}>
                      Quote
                    </button>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => insertSnippet('```\nformula\n```\n')}>
                      Code
                    </button>
                  </div>
                  <textarea
                    className="field-textarea font-mono"
                    style={{
                      minHeight: 420,
                      fontSize: 13.5,
                      lineHeight: 1.65,
                      background: 'var(--paper)',
                      borderColor: 'var(--rule-soft)',
                    }}
                    value={selected.content}
                    onChange={(e) =>
                      onSaveNote({ ...selected, content: e.target.value, updatedAt: new Date().toISOString() })
                    }
                  />
                </div>
              ) : (
                <div className="prose-note" style={{ fontSize: 15.5 }}>
                  {renderMarkdown(selected.content, toggleLineCheckbox)}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
