import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Course, LocalVaultInfo, NoteItem } from '../types';
import { extractTasksFromNote, summarizeNote } from '../agents/courseAgent';
import { formatTimestamp, uid } from '../lib/date';
import { triggerTextDownload } from '../lib/ics';
import {
  expandAncestorFolders,
  isKanbanNote,
  normalizeFolderPath,
  resolveWikilink,
} from '../lib/vaultTree';
import { FolderTree } from './FolderTree';
import { KanbanBoard } from './KanbanBoard';
import { MarkdownNote } from './MarkdownNote';
import {
  IconArrowLeft,
  IconBoard,
  IconBook,
  IconChevronDown,
  IconDownload,
  IconEdit,
  IconExpand,
  IconFolder,
  IconMinimize,
  IconPlus,
  IconPrint,
  IconSidebar,
  IconTrash,
} from './Icons';

interface NotesViewProps {
  courses: Course[];
  notes: NoteItem[];
  vaultFolders: string[];
  vaultInfo: LocalVaultInfo;
  vaultBusy: boolean;
  selectedNoteId: string | null;
  focusMode: boolean;
  preferredMode?: 'board' | 'read' | 'split' | 'edit' | null;
  onClearPreferredMode?: () => void;
  onToggleFocusMode: () => void;
  onSelectNote: (id: string | null) => void;
  onSaveNote: (note: NoteItem) => void;
  onMoveNote: (noteId: string, targetFolder: string) => void;
  onDeleteNote: (id: string) => void;
  onCreateFolder: (fullPath: string) => void;
  onDeleteFolder: (fullPath: string) => void;
  onUploadFiles: (files: FileList, targetFolder: string) => void;
  onConnectVault: () => void;
  onReconnectVault: () => void;
  onSyncVault: () => void;
  onImportFolder: (files: FileList) => void;
  onDisconnectVault: () => void;
  onExtractTasks: (items: ReturnType<typeof extractTasksFromNote>) => void;
  onOpenMindMap: (folderFilter?: string) => void;
  onShowToast: (text: string) => void;
}

type NoteMode = 'board' | 'read' | 'split' | 'edit';

const NOTE_DRAG_MIME = 'application/x-almanac-note';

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
  vaultFolders,
  vaultInfo,
  vaultBusy,
  selectedNoteId,
  focusMode,
  preferredMode,
  onClearPreferredMode,
  onToggleFocusMode,
  onSelectNote,
  onSaveNote,
  onMoveNote,
  onDeleteNote,
  onCreateFolder,
  onDeleteFolder,
  onUploadFiles,
  onConnectVault,
  onReconnectVault,
  onSyncVault,
  onImportFolder,
  onDisconnectVault,
  onExtractTasks,
  onOpenMindMap,
  onShowToast,
}) => {
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [mode, setMode] = useState<NoteMode>('read');
  const [showFolders, setShowFolders] = useState(true);
  const [showList, setShowList] = useState(true);
  const [formatMenuOpen, setFormatMenuOpen] = useState(false);
  const [mathMenuOpen, setMathMenuOpen] = useState(false);
  const [greekMenuOpen, setGreekMenuOpen] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  const selected = notes.find((n) => n.id === selectedNoteId) ?? null;
  const selectedIsKanban = selected ? isKanbanNote(selected.content) : false;

  // Apply explicit navigation mode (e.g. clicking "Edit in Notes" from Files or Library)
  useEffect(() => {
    if (!selected) return;
    if (preferredMode) {
      setMode(preferredMode === 'board' && !isKanbanNote(selected.content) ? 'read' : preferredMode);
      onClearPreferredMode?.();
      return;
    }
    if (isKanbanNote(selected.content)) {
      setMode('board');
    } else if (mode === 'board') {
      setMode('read');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, preferredMode]);

  // Keyboard shortcuts: Cmd+Shift+F for full-screen focus mode, Esc to exit focus mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        onToggleFocusMode();
      } else if (e.key === 'Escape' && focusMode && !formatMenuOpen && !mathMenuOpen && !greekMenuOpen) {
        onToggleFocusMode();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode, onToggleFocusMode, formatMenuOpen, mathMenuOpen, greekMenuOpen]);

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

  const allFolderOptions = useMemo(
    () => expandAncestorFolders([...vaultFolders, ...notes.map((n) => n.folderPath ?? '')]),
    [vaultFolders, notes]
  );

  const filtered = [...notes]
    .filter((n) => {
      if (selectedFolder === null) return true;
      const fp = normalizeFolderPath(n.folderPath);
      if (selectedFolder === '') return fp === '';
      return fp === selectedFolder || fp.startsWith(`${selectedFolder}/`);
    })
    .filter((n) => courseFilter === 'all' || n.courseId === courseFilter)
    .filter(
      (n) =>
        !search.trim() ||
        `${n.title} ${n.content} ${n.tags.join(' ')} ${n.folderPath ?? ''}`
          .toLowerCase()
          .includes(search.toLowerCase())
    )
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt));

  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code;

  const createNote = (asKanban = false) => {
    const targetFolder = selectedFolder && selectedFolder.length > 0 ? selectedFolder : '';
    const newNote: NoteItem = {
      id: uid('note'),
      title: asKanban ? 'New Kanban Board' : 'Untitled note',
      courseId: courseFilter === 'all' ? undefined : courseFilter,
      folderPath: targetFolder,
      content: asKanban
        ? '---\nkanban-plugin: board\n---\n\n## To Do\n\n- [ ] Add your first task\n\n## In Progress\n\n\n## Done\n\n**Complete**\n'
        : '## Main Points\n\n- \n\n## Equations\n\n$$\nf(x) = \n$$\n\n## Follow-ups\n\n- [ ] ',
      tags: asKanban ? ['kanban'] : [],
      updatedAt: new Date().toISOString(),
    };
    onSaveNote(newNote);
    onSelectNote(newNote.id);
    if (asKanban) {
      setMode('board');
    } else {
      setMode(typeof window !== 'undefined' && window.innerWidth >= 1060 ? 'split' : 'edit');
    }
  };

  const handleOpenWikilink = (target: string) => {
    const match = resolveWikilink(target, notes);
    if (match) {
      onSelectNote(match.id);
      return;
    }
    const baseFolder = selected?.folderPath ?? (selectedFolder && selectedFolder.length > 0 ? selectedFolder : '');
    const created: NoteItem = {
      id: uid('note'),
      title: target.split('/').pop() || target,
      courseId: selected?.courseId,
      folderPath: baseFolder,
      content: `# ${target.split('/').pop() || target}\n\nLinked from [[${selected?.title ?? 'Notes'}]].\n`,
      tags: [],
      updatedAt: new Date().toISOString(),
    };
    onSaveNote(created);
    onSelectNote(created.id);
    setMode('edit');
    onShowToast(`Created linked note "${created.title}".`);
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
    if (!el) {
      updateContent(`${selected.content}\n$$\n${tex}\n$$\n`);
      setMode('edit');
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
    insertAtCursor(insideMath ? `${tex} ` : `$${tex}$`, '', '');
    setGreekMenuOpen(false);
  };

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
          updateContent(selected.content.slice(0, lineStart) + selected.content.slice(pos));
          requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        } else {
          insertAtCursor('\n- [ ] ', '', '');
        }
      } else if (bulletMatch) {
        e.preventDefault();
        if (!bulletMatch[2].trim()) {
          updateContent(selected.content.slice(0, lineStart) + selected.content.slice(pos));
          requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        } else {
          insertAtCursor(`\n${bulletMatch[1]}`, '', '');
        }
      } else if (numMatch) {
        e.preventDefault();
        if (!numMatch[3].trim()) {
          updateContent(selected.content.slice(0, lineStart) + selected.content.slice(pos));
          requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
        } else {
          insertAtCursor(`\n${numMatch[1]}${parseInt(numMatch[2], 10) + 1}. `, '', '');
        }
      }
    }
  };

  const handleSummarize = () => {
    if (!selected) return;
    onSaveNote({ ...selected, summary: summarizeNote(selected), updatedAt: new Date().toISOString() });
  };

  const showEditor = mode === 'edit' || mode === 'split';
  const showPreview = mode === 'read' || mode === 'split';
  const effectiveFolders = !focusMode && showFolders;
  const effectiveList = !focusMode && showList;

  const gridCols =
    effectiveFolders && effectiveList
      ? '214px 242px minmax(0, 1fr)'
      : effectiveFolders
        ? '214px minmax(0, 1fr)'
        : effectiveList
          ? '242px minmax(0, 1fr)'
          : 'minmax(0, 1fr)';

  return (
    <div className={`view-enter ${focusMode ? 'notes-focus-active' : ''}`}>
      {!focusMode && (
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
              Your vault · Folders · Markdown · Kanban · [[Wikilinks]]
            </div>
          </div>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className={`btn btn-xs hide-mobile ${showFolders ? 'btn-soft' : 'btn-ghost'}`}
              onClick={() => setShowFolders((v) => !v)}
              title="Toggle folders sidebar"
            >
              <IconSidebar size={13} /> Folders
            </button>
            <button
              type="button"
              className={`btn btn-xs hide-mobile ${showList ? 'btn-soft' : 'btn-ghost'}`}
              onClick={() => setShowList((v) => !v)}
              title="Toggle notes list"
            >
              List
            </button>
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={() => onOpenMindMap(selectedFolder ?? '')}
            >
              <IconBook size={14} /> 3D Library
            </button>
            <button type="button" className="btn btn-sm btn-soft" onClick={() => createNote(true)}>
              <IconBoard size={13} /> New board
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => createNote(false)}>
              <IconPlus size={13} /> New note
            </button>
          </div>
        </div>
      )}

      <div
        className={`notes-vault-layout ${selected ? 'has-selected' : ''} ${focusMode ? 'is-focus' : ''}`}
        style={typeof window !== 'undefined' && window.innerWidth > 980 ? { gridTemplateColumns: gridCols } : undefined}
      >
        {/* Nested Folder Tree (unified Vault Hub!) */}
        {effectiveFolders && (
          <aside className="vault-sidebar no-print">
            <FolderTree
              label="notes"
              folders={vaultFolders}
              itemFolders={notes.map((n) => n.folderPath)}
              selectedFolder={selectedFolder}
              onSelectFolder={setSelectedFolder}
              onCreateFolder={onCreateFolder}
              onDeleteFolder={onDeleteFolder}
              onDropItemOnFolder={(noteId, targetFolder) => onMoveNote(noteId, targetFolder)}
              dragMimeType={NOTE_DRAG_MIME}
              vaultInfo={vaultInfo}
              onConnectVault={onConnectVault}
              onReconnectVault={onReconnectVault}
              onSyncVault={onSyncVault}
              onImportFolder={onImportFolder}
              onUploadFiles={onUploadFiles}
              onDisconnectVault={onDisconnectVault}
              vaultBusy={vaultBusy}
            />
          </aside>
        )}

        {/* Note List */}
        {effectiveList && (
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
              {selectedFolder !== null && (
                <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <IconFolder size={11} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {selectedFolder === '' ? 'Root (unfiled)' : selectedFolder}
                  </span>
                </div>
              )}
            </div>

            {filtered.length === 0 ? (
              <div style={{ padding: 20, fontSize: 13.5, color: 'var(--ink-muted)' }}>No matching notes in this folder.</div>
            ) : (
              filtered.map((n) => {
                const kb = isKanbanNote(n.content);
                return (
                  <button
                    key={n.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(NOTE_DRAG_MIME, n.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    className={`inbox-item ${selected?.id === n.id ? 'selected' : ''}`}
                    onClick={() => onSelectNote(n.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="font-mono" style={{ fontSize: 10, color: n.pinned ? 'var(--accent-ink)' : 'var(--ink-faint)' }}>
                        {kb ? 'BOARD' : courseCode(n.courseId) || 'NOTE'}
                        {n.pinned ? ' · PINNED' : ''}
                      </span>
                      <span className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                        {formatTimestamp(n.updatedAt)}
                      </span>
                    </div>
                    <div className="font-display" style={{ fontSize: 16, marginTop: 3, lineHeight: 1.25 }}>
                      {n.title}
                    </div>
                    {n.folderPath && (
                      <div className="font-mono" style={{ fontSize: 9.5, color: 'var(--ink-faint)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {n.folderPath}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </aside>
        )}

        {/* Note Editor / Reader / Board */}
        <section className={`notes-editor-wrap ${focusMode ? 'is-focus' : ''}`}>
          {!selected ? (
            <div style={{ paddingTop: 44, color: 'var(--ink-muted)' }}>
              <div className="font-display" style={{ fontSize: 24, color: 'var(--ink)', marginBottom: 6 }}>
                Open a note, board, or local vault folder.
              </div>
              <p style={{ fontSize: 14, maxWidth: '48ch' }}>
                Use the vault card on the left to <strong>Open folder</strong>, <strong>Import folder</strong>, or <strong>Upload files</strong> in one place. Hit <strong>Full screen</strong> on any note for distraction-free writing.
              </p>
            </div>
          ) : (
            <div
              key={selected.id}
              className="pane-enter"
              style={{
                maxWidth: focusMode
                  ? mode === 'split' || mode === 'board'
                    ? 1360
                    : 880
                  : mode === 'split' || mode === 'board'
                    ? 1180
                    : 820,
                margin: focusMode ? '0 auto' : undefined,
              }}
            >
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div className="seg-group">
                    {selectedIsKanban && (
                      <button
                        type="button"
                        className={`seg-btn ${mode === 'board' ? 'active' : ''}`}
                        onClick={() => setMode('board')}
                      >
                        Board
                      </button>
                    )}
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

                  {/* Unmistakable quick Edit / Done toggle */}
                  {mode !== 'edit' && mode !== 'split' && (
                    <button
                      type="button"
                      className="btn btn-xs btn-primary"
                      onClick={() => setMode('edit')}
                      title="Edit this note (⌘E)"
                    >
                      <IconEdit size={12} /> Edit note
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={`btn btn-xs ${focusMode ? 'btn-primary' : 'btn-accent'}`}
                    onClick={onToggleFocusMode}
                    title={focusMode ? 'Exit full screen (Esc / ⌘⇧F)' : 'Full screen focus mode (⌘⇧F)'}
                  >
                    {focusMode ? <IconMinimize size={12} /> : <IconExpand size={12} />}
                    {focusMode ? 'Exit full screen' : 'Full screen'}
                  </button>
                  {focusMode && (
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => createNote(false)}>
                      <IconPlus size={12} /> New
                    </button>
                  )}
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
                        selected.content.startsWith('---') ? selected.content : `# ${selected.title}\n\n${selected.content}`,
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
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }} className="no-print">
                <select
                  className="field-select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                  value={selected.folderPath ?? ''}
                  onChange={(e) => onMoveNote(selected.id, e.target.value)}
                  title="Move note to folder"
                >
                  <option value="">/ (root)</option>
                  {allFolderOptions.map((fp) => (
                    <option key={fp} value={fp}>
                      /{fp}
                    </option>
                  ))}
                </select>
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
                {selectedIsKanban && <span className="tag tag-accent">Obsidian Kanban</span>}
                <span className="font-mono hide-mobile" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginLeft: 'auto' }}>
                  {mode === 'read' ? 'Double-click text to edit · ⌘⇧F full screen' : '⌘B · ⌘I · ⌘M · ⌘E preview · ⌘⇧F full screen'}
                </span>
              </div>

              {/* Title */}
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
                  fontSize: focusMode ? 'clamp(2rem, 3.6vw, 2.9rem)' : 'clamp(1.7rem, 3vw, 2.45rem)',
                }}
              />

              {/* Formatting Controls */}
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
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('[[', ']]', 'Note Title'); setFormatMenuOpen(false); }}>
                          <span style={{ color: 'var(--accent-ink)' }}>Wikilink</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}>[[ ]]</span>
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
                          <button key={s.label} type="button" className="notes-snippet-item" onClick={() => insertLatexBlock(s.insert)}>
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
                            <button key={g.tex} type="button" className="greek-cell" onClick={() => insertGreek(g.tex)} title={`Insert ${g.tex}`}>
                              <span className="greek-sym">{g.sym}</span>
                              <span className="greek-name">{g.label}</span>
                            </button>
                          ))}
                        </div>
                        <div className="notes-menu-section">Uppercase &amp; operators</div>
                        <div className="greek-grid">
                          {GREEK_UPPER.map((g) => (
                            <button key={g.tex} type="button" className="greek-cell" onClick={() => insertGreek(g.tex)} title={`Insert ${g.tex}`}>
                              <span className="greek-sym">{g.sym}</span>
                              <span className="greek-name">{g.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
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

              {/* Board / Editor / Split / Reader Panes */}
              {mode === 'board' && selectedIsKanban ? (
                <KanbanBoard
                  content={selected.content}
                  onChangeContent={updateContent}
                  onOpenWikilink={handleOpenWikilink}
                />
              ) : (
                <div key={mode} className={`pane-enter ${mode === 'split' ? 'notes-split-grid' : ''}`}>
                  {showEditor && (
                    <textarea
                      ref={editorRef}
                      className="field-textarea font-mono"
                      style={{
                        minHeight: focusMode ? 'calc(100vh - 280px)' : 480,
                        fontSize: focusMode ? 14.5 : 13.5,
                        lineHeight: 1.7,
                        background: 'var(--paper-elevated)',
                        borderColor: 'var(--rule-soft)',
                      }}
                      placeholder="Write Markdown, [[wikilinks]], tables, checklists, or LaTeX ($inline$ and $$block$$)..."
                      value={selected.content}
                      onChange={(e) => updateContent(e.target.value)}
                      onKeyDown={handleEditorKeyDown}
                    />
                  )}

                  {showPreview && (
                    <div
                      onDoubleClick={() => {
                        if (mode === 'read') setMode('edit');
                      }}
                      style={{
                        fontSize: focusMode ? 16.5 : 15.5,
                        padding: mode === 'split' ? '4px 0 24px 6px' : 0,
                        minWidth: 0,
                        cursor: mode === 'read' ? 'text' : undefined,
                      }}
                      title={mode === 'read' ? 'Double-click to edit' : undefined}
                    >
                      <MarkdownNote
                        content={selected.content}
                        onToggleCheckbox={toggleLineCheckbox}
                        onOpenWikilink={handleOpenWikilink}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
