import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ClassFile, Course, FileKind, LocalVaultInfo, MarginNote, NoteItem } from '../types';
import { extractTasksFromNote, summarizeNote } from '../agents/courseAgent';
import { formatTimestamp, uid } from '../lib/date';
import { triggerTextDownload } from '../lib/ics';
import { applyIndent, applyMoveLines, applySmartEnter, applySmartWrap, TextEditResult } from '../lib/markdownEditor';
import { stripLatexForPreview } from '../lib/utils';
import {
  expandAncestorFolders,
  extractFrontmatter,
  extractInlineTags,
  isKanbanNote,
  normalizeFolderPath,
  resolveWikilink,
  stripMdExt,
} from '../lib/vaultTree';
import { FilesView } from './FilesView';
import { FolderTree } from './FolderTree';
import { KanbanBoard } from './KanbanBoard';
import { MarkdownNote } from './MarkdownNote';
import {
  IconArrowLeft,
  IconBoard,
  IconChevronDown,
  IconDownload,
  IconExpand,
  IconFolder,
  IconMinimize,
  IconPin,
  IconPlus,
  IconPrint,
  IconSidebar,
  IconTrash,
  IconUpload,
} from './Icons';

interface NotesViewProps {
  courses: Course[];
  notes: NoteItem[];
  files: ClassFile[];
  vaultFolders: string[];
  vaultInfo: LocalVaultInfo;
  vaultBusy: boolean;
  selectedNoteId: string | null;
  focusMode: boolean;
  vaultTab: 'notes' | 'attachments';
  onChangeVaultTab: (tab: 'notes' | 'attachments') => void;
  preferredMode?: 'board' | 'read' | 'split' | 'edit' | null;
  onClearPreferredMode?: () => void;
  onToggleFocusMode: () => void;
  onSelectNote: (id: string | null) => void;
  onSaveNote: (note: NoteItem) => void;
  onMoveNote: (noteId: string, targetFolder: string) => void;
  onDeleteNote: (id: string) => void;
  onUploadFile: (file: File, courseId?: string, kind?: FileKind, folderPath?: string) => Promise<void>;
  onUploadFiles: (files: FileList, targetFolder: string) => void;
  onReadFileBlob: (file: ClassFile) => Promise<Blob | null>;
  onOpenFileInNotes: (file: ClassFile, editMode: boolean) => void;
  onMoveFile: (fileId: string, targetFolder: string) => void;
  onDownloadFile: (file: ClassFile) => void;
  onTogglePinFile: (id: string) => void;
  onDeleteFile: (id: string) => void;
  onCreateFolder: (fullPath: string) => void;
  onMoveFolder: (srcFolder: string, targetParent: string) => void;
  onDeleteFolder: (fullPath: string) => void;
  onConnectVault: () => void;
  onReconnectVault: () => void;
  onSyncVault: () => void;
  onImportFolder: (files: FileList) => void;
  onDisconnectVault: () => void;
  onExtractTasks: (items: ReturnType<typeof extractTasksFromNote>) => void;
  onOpenMindMap: (folderFilter?: string) => void;
  onShowToast: (text: string) => void;
  marginNotes?: MarginNote[];
  onAddMarginNote?: (noteId: string, quote: string, comment: string, remindInDays?: number) => void;
  onDeleteMarginNote?: (id: string) => void;
  onCreateCardFromMargin?: (mn: MarginNote, courseId?: string) => void;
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
  files,
  vaultFolders,
  vaultInfo,
  vaultBusy,
  selectedNoteId,
  focusMode,
  vaultTab,
  onChangeVaultTab,
  preferredMode,
  onClearPreferredMode,
  onToggleFocusMode,
  onSelectNote,
  onSaveNote,
  onMoveNote,
  onDeleteNote,
  onUploadFile,
  onUploadFiles,
  onReadFileBlob,
  onOpenFileInNotes,
  onMoveFile,
  onDownloadFile,
  onTogglePinFile,
  onDeleteFile,
  onCreateFolder,
  onMoveFolder,
  onDeleteFolder,
  onConnectVault,
  onReconnectVault,
  onSyncVault,
  onImportFolder,
  onDisconnectVault,
  onExtractTasks,
  onOpenMindMap,
  onShowToast,
  marginNotes = [],
  onAddMarginNote,
  onDeleteMarginNote,
  onCreateCardFromMargin,
}) => {
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [newTagInput, setNewTagInput] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [mode, setMode] = useState<NoteMode>('read');
  const [showFolders, setShowFolders] = useState(true);
  const [showList, setShowList] = useState(true);
  const [formatMenuOpen, setFormatMenuOpen] = useState(false);
  const [mathMenuOpen, setMathMenuOpen] = useState(false);
  const [greekMenuOpen, setGreekMenuOpen] = useState(false);
  const [wikiSuggest, setWikiSuggest] = useState<{ start: number; query: string; activeIdx: number } | null>(null);
  const [marginSelection, setMarginSelection] = useState<string>('');
  const [marginDraft, setMarginDraft] = useState('');
  const [marginRemind, setMarginRemind] = useState(true);
  const [marginComposerOpen, setMarginComposerOpen] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const pendingSelectionRef = useRef<{ expected: string; start: number; end: number } | null>(null);
  const lastSmartEnterRef = useRef<{ expected: string; pos: number; ts: number } | null>(null);

  const selected = notes.find((n) => n.id === selectedNoteId) ?? null;
  const selectedIsKanban = selected ? isKanbanNote(selected.content) : false;

  // Auto-exit focus mode if the active note is removed (prevents trapping touch users)
  useEffect(() => {
    if (focusMode && !selected) {
      onToggleFocusMode();
    }
  }, [focusMode, selected, onToggleFocusMode]);

  // Reliable title textarea autosizing via useLayoutEffect (fixes clipped "Sheet")
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 4}px`;
  }, [selected?.id, selected?.title, focusMode, mode]);

  // Apply programmatic editor caret/selection in the exact React commit frame (never yank caret if user kept typing)
  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    const el = editorRef.current;
    if (!pending || !el) return;
    pendingSelectionRef.current = null;
    if (el.value !== pending.expected) return;
    if (document.activeElement !== el) el.focus();
    el.setSelectionRange(pending.start, pending.end);
  }, [selected?.content]);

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

  // Keyboard shortcuts: Cmd+Shift+F focus mode, Cmd+E toggle Read/Edit globally inside Vault, Esc exit focus mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        onToggleFocusMode();
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'e' && selected && vaultTab === 'notes') {
        e.preventDefault();
        setMode((m) => (m === 'read' ? 'edit' : 'read'));
      } else if (e.key === 'Escape' && focusMode && !formatMenuOpen && !mathMenuOpen && !greekMenuOpen && !wikiSuggest) {
        onToggleFocusMode();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode, selected, vaultTab, onToggleFocusMode, formatMenuOpen, mathMenuOpen, greekMenuOpen, wikiSuggest]);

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

  const tagsForNote = (n: NoteItem): string[] => {
    const fm = extractFrontmatter(n.content);
    return Array.from(new Set([...(n.tags ?? []), ...fm.tags, ...extractInlineTags(n.content)].map((t) => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean)));
  };

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      for (const tag of tagsForNote(n)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [notes]);

  const filtered = [...notes]
    .filter((n) => {
      if (selectedFolder === null) return true;
      const fp = normalizeFolderPath(n.folderPath);
      if (selectedFolder === '') return fp === '';
      return fp === selectedFolder || fp.startsWith(`${selectedFolder}/`);
    })
    .filter((n) => courseFilter === 'all' || n.courseId === courseFilter)
    .filter((n) => !selectedTag || tagsForNote(n).includes(selectedTag))
    .filter((n) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      const cleanQ = q.replace(/^#/, '');
      const noteTags = tagsForNote(n).join(' ');
      return `${n.title} ${n.content} ${noteTags} ${n.folderPath ?? ''}`.toLowerCase().includes(cleanQ);
    })
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt));

  const addTagToSelected = (raw: string) => {
    if (!selected) return;
    const clean = raw.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
    if (!clean) return;
    const nextTags = Array.from(new Set([...(selected.tags ?? []), clean]));
    onSaveNote({ ...selected, tags: nextTags, updatedAt: new Date().toISOString() });
    setNewTagInput('');
  };

  const removeTagFromSelected = (tag: string) => {
    if (!selected) return;
    const nextTags = (selected.tags ?? []).filter((t) => t.toLowerCase() !== tag.toLowerCase());
    onSaveNote({ ...selected, tags: nextTags, updatedAt: new Date().toISOString() });
  };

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
    const cleanTarget = stripMdExt(target.split('/').pop() || target);
    const match = resolveWikilink(target, notes);
    if (match) {
      onSelectNote(match.id);
      return;
    }
    const baseFolder = selected?.folderPath ?? (selectedFolder && selectedFolder.length > 0 ? selectedFolder : '');
    const created: NoteItem = {
      id: uid('note'),
      title: cleanTarget,
      courseId: selected?.courseId,
      folderPath: baseFolder,
      content: `# ${cleanTarget}\n\nLinked from [[${selected?.title ?? 'Vault'}]].\n`,
      tags: [],
      updatedAt: new Date().toISOString(),
    };
    onSaveNote(created);
    onSelectNote(created.id);
    setMode('edit');
    onShowToast(`Created linked note "${created.title}".`);
  };

  const handleOpenAttachment = (filename: string) => {
    const clean = filename.trim().toLowerCase();
    const hit = files.find((f) => f.name.toLowerCase() === clean || f.name.toLowerCase().endsWith(`/${clean}`));
    if (hit) {
      onDownloadFile(hit);
      onShowToast(`Opened attachment "${hit.name}".`);
    } else {
      onChangeVaultTab('attachments');
      onShowToast(`Looked for "${filename}" in Attachments.`);
    }
  };

  const toggleLineCheckbox = (lineIdx: number) => {
    if (!selected) return;
    const lines = selected.content.split('\n');
    const line = lines[lineIdx];
    if (!line) return;
    const toggled = line.replace(
      /^(\s*(?:>\s*)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/,
      (_, pre: string, state: string, post: string) => `${pre}${state === ' ' ? 'x' : ' '}${post}`
    );
    if (toggled === line) return;
    lines[lineIdx] = toggled;
    const next = lines.join('\n');
    onSaveNote({ ...selected, content: next, updatedAt: new Date().toISOString() });
  };

  const updateContent = (next: string) => {
    if (!selected) return;
    const fm = extractFrontmatter(next);
    const derivedTags = Array.from(new Set([...fm.tags, ...extractInlineTags(next)]));
    onSaveNote({ ...selected, content: next, tags: derivedTags, updatedAt: new Date().toISOString() });
  };

  const detectWikiAutocomplete = (val: string, cursor: number) => {
    const before = val.slice(0, cursor);
    const openIdx = before.lastIndexOf('[[');
    if (openIdx === -1) {
      setWikiSuggest(null);
      return;
    }
    const slice = before.slice(openIdx + 2);
    if (slice.includes(']]') || slice.includes('\n')) {
      setWikiSuggest(null);
      return;
    }
    setWikiSuggest({ start: openIdx, query: slice, activeIdx: 0 });
  };

  const wikiCandidates = useMemo(() => {
    if (!wikiSuggest) return [];
    const q = wikiSuggest.query.trim().toLowerCase();
    return notes
      .filter((n) => n.id !== selected?.id)
      .filter((n) => !q || `${n.title} ${n.folderPath ?? ''}`.toLowerCase().includes(q))
      .slice(0, 7);
  }, [wikiSuggest, notes, selected?.id]);

  const acceptWikiCandidate = (note: NoteItem) => {
    if (!selected || !wikiSuggest || !editorRef.current) return;
    const el = editorRef.current;
    const val = el.value;
    const cursor = el.selectionStart ?? val.length;
    const insert = `[[${note.title}]]`;
    const next = val.slice(0, wikiSuggest.start) + insert + val.slice(cursor);
    const newPos = wikiSuggest.start + insert.length;
    setWikiSuggest(null);
    applyTextEdit(el, { next, selectionStart: newPos, selectionEnd: newPos });
  };

  const insertAtCursor = (before: string, after = '', placeholder = '') => {
    if (!selected) return;
    const el = editorRef.current;
    if (!el) {
      updateContent(`${selected.content}${selected.content.endsWith('\n') ? '' : '\n'}${before}${placeholder}${after}`);
      if (mode === 'read') setMode('edit');
      return;
    }
    const val = el.value;
    const start = el.selectionStart ?? val.length;
    const end = el.selectionEnd ?? val.length;
    const selectedText = val.slice(start, end);
    const body = selectedText || placeholder;
    const next = val.slice(0, start) + before + body + after + val.slice(end);
    const cursorStart = start + before.length;
    const cursorEnd = cursorStart + body.length;
    applyTextEdit(el, { next, selectionStart: cursorStart, selectionEnd: cursorEnd });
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

  const applyTextEdit = (el: HTMLTextAreaElement, edit: TextEditResult) => {
    if (!selected || edit.next === selected.content) return;
    const prev = el.value;
    // Compute minimal diff slice so native browser Undo (Cmd+Z / Ctrl+Z) stays intact
    let p = 0;
    while (p < prev.length && p < edit.next.length && prev[p] === edit.next[p]) p++;
    let sPrev = prev.length;
    let sNext = edit.next.length;
    while (sPrev > p && sNext > p && prev[sPrev - 1] === edit.next[sNext - 1]) {
      sPrev--;
      sNext--;
    }
    const replacement = edit.next.slice(p, sNext);
    let appliedNatively = false;
    // Use native execCommand only for single-line edits (preserves Cmd+Z undo without Chromium newline quirks)
    if (
      !replacement.includes('\n') &&
      document.activeElement === el &&
      typeof document.execCommand === 'function'
    ) {
      try {
        el.setSelectionRange(p, sPrev);
        appliedNatively = replacement.length === 0
          ? document.execCommand('delete', false)
          : document.execCommand('insertText', false, replacement);
      } catch {
        appliedNatively = false;
      }
    }
    pendingSelectionRef.current = { expected: edit.next, start: edit.selectionStart, end: edit.selectionEnd };
    if (!appliedNatively || el.value !== edit.next) {
      updateContent(edit.next);
    } else {
      el.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!selected) return;
    const el = e.currentTarget;

    if (wikiSuggest && wikiCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setWikiSuggest((prev) => prev ? { ...prev, activeIdx: Math.min(wikiCandidates.length - 1, prev.activeIdx + 1) } : null);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setWikiSuggest((prev) => prev ? { ...prev, activeIdx: Math.max(0, prev.activeIdx - 1) } : null);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        acceptWikiCandidate(wikiCandidates[Math.min(wikiSuggest.activeIdx, wikiCandidates.length - 1)]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setWikiSuggest(null);
        return;
      }
    }

    const mod = e.metaKey || e.ctrlKey;
    lastSmartEnterRef.current = null;

    if (e.key === 'Tab') {
      e.preventDefault();
      const edit = applyIndent(el.value, el.selectionStart, el.selectionEnd, e.shiftKey);
      applyTextEdit(el, edit);
      return;
    }

    if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const edit = applyMoveLines(el.value, el.selectionStart, el.selectionEnd, e.key === 'ArrowUp' ? -1 : 1);
      if (edit) {
        e.preventDefault();
        applyTextEdit(el, edit);
      }
      return;
    }

    if (mod && !e.shiftKey && e.key === ']') {
      e.preventDefault();
      applyTextEdit(el, applyIndent(el.value, el.selectionStart, el.selectionEnd, false));
      return;
    }
    if (mod && !e.shiftKey && e.key === '[') {
      e.preventDefault();
      applyTextEdit(el, applyIndent(el.value, el.selectionStart, el.selectionEnd, true));
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      insertAtCursor('**', '**', 'bold text');
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      insertAtCursor('*', '*', 'italic text');
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const sel = el.value.slice(start, end) || 'link text';
      const url = 'https://';
      const inserted = `[${sel}](${url})`;
      const next = el.value.slice(0, start) + inserted + el.value.slice(end);
      const urlStart = start + sel.length + 3;
      applyTextEdit(el, { next, selectionStart: urlStart, selectionEnd: urlStart + url.length });
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      insertAtCursor('~~', '~~', 'strikethrough');
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      insertAtCursor('`', '`', 'code');
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      insertAtCursor('$', '$', 'x');
      return;
    }

    if (!mod && !e.altKey && el.selectionStart !== el.selectionEnd) {
      const wrap = applySmartWrap(el.value, el.selectionStart, el.selectionEnd, e.key);
      if (wrap) {
        e.preventDefault();
        applyTextEdit(el, wrap);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) {
      const edit = applySmartEnter(el.value, el.selectionStart, el.selectionEnd);
      if (edit) {
        e.preventDefault();
        lastSmartEnterRef.current = { expected: edit.next, pos: edit.selectionStart, ts: Date.now() };
        applyTextEdit(el, edit);
        return;
      }
    }
    lastSmartEnterRef.current = null;
  };

  const handleSummarize = () => {
    if (!selected) return;
    onSaveNote({ ...selected, summary: summarizeNote(selected), updatedAt: new Date().toISOString() });
  };

  const showEditor = mode === 'edit' || mode === 'split';
  const showPreview = mode === 'read' || mode === 'split';
  const effectiveFolders = !focusMode && showFolders && vaultTab === 'notes';
  const effectiveList = !focusMode && showList && vaultTab === 'notes';
  const layoutCls = `notes-vault-layout ${selected && vaultTab === 'notes' ? 'has-selected' : ''} ${focusMode ? 'is-focus' : ''} ${vaultTab === 'attachments' ? 'is-attachments' : ''} ${!effectiveFolders ? 'no-folders' : ''} ${!effectiveList ? 'no-list' : ''}`;

  return (
    <div className={`view-enter ${focusMode ? 'notes-focus-active' : ''}`}>
      {!focusMode && (
        <div
          style={{
            padding: '20px clamp(16px, 3vw, 36px) 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
          className="no-print"
        >
          {/* Row 1: Title on left, contextual actions on right (fixed min-height so nothing jumps vertically) */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, minHeight: 38 }}>
            <h1 className="display-md">Vault</h1>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
              {vaultTab === 'notes' && (
                <>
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
                  <button type="button" className="btn btn-sm btn-soft" onClick={() => createNote(true)}>
                    <IconBoard size={13} /> New board
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => createNote(false)}>
                    <IconPlus size={13} /> New note
                  </button>
                </>
              )}
              {vaultTab === 'attachments' && (
                <>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        onUploadFiles(e.target.files, '');
                      }
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    <IconUpload size={13} /> Upload files
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Row 2: Fixed-position left-aligned switcher (NEVER shifts horizontally!) + clear Note vs Attachment explainer */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div className="seg-group" style={{ flexShrink: 0 }}>
              <button
                type="button"
                className={`seg-btn ${vaultTab === 'notes' ? 'active' : ''}`}
                onClick={() => onChangeVaultTab('notes')}
              >
                Notes ({notes.length})
              </button>
              <button
                type="button"
                className={`seg-btn ${vaultTab === 'attachments' ? 'active' : ''}`}
                onClick={() => onChangeVaultTab('attachments')}
              >
                Attachments ({files.length})
              </button>
            </div>
            <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              {vaultTab === 'notes'
                ? 'Markdown notes, math & Kanban boards.'
                : 'PDFs, slides, images & handouts to view.'}
            </span>
          </div>
        </div>
      )}

      <div className={layoutCls}>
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
              onMoveFolder={onMoveFolder}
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
                placeholder="Search notes or #tags..."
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
              {allTags.length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', paddingTop: 2 }}>
                  {selectedTag && (
                    <button
                      type="button"
                      className="chip-btn active-accent"
                      style={{ padding: '2px 8px', fontSize: 10.5 }}
                      onClick={() => setSelectedTag(null)}
                      title="Clear tag filter"
                    >
                      #{selectedTag} ×
                    </button>
                  )}
                  {allTags
                    .filter(([tag]) => tag !== selectedTag)
                    .slice(0, 8)
                    .map(([tag, count]) => (
                      <button
                        key={tag}
                        type="button"
                        className="chip-btn font-mono"
                        style={{ padding: '2px 7px', fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        onClick={() => setSelectedTag(tag)}
                      >
                        <span>#{tag}</span>
                        <span style={{ opacity: 0.6 }}>{count}</span>
                      </button>
                    ))}
                </div>
              )}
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
                      <span
                        className="font-mono"
                        style={{
                          fontSize: 10,
                          color: n.pinned ? 'var(--accent-ink)' : 'var(--ink-faint)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        {n.pinned && <IconPin size={10} filled />}
                        {kb ? 'BOARD' : courseCode(n.courseId) || 'NOTE'}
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
                    {tagsForNote(n).length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 5 }}>
                        {tagsForNote(n).slice(0, 3).map((t) => (
                          <span key={t} className="font-mono" style={{ fontSize: 9.5, color: selectedTag === t ? 'var(--accent-ink)' : 'var(--ink-faint)', background: 'var(--paper-deep)', padding: '1px 5px', borderRadius: 999 }}>
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </aside>
        )}

        {/* Unified Attachments Index (replaces standalone Files tab) */}
        {vaultTab === 'attachments' && (
          <div style={{ minWidth: 0 }}>
            <FilesView
              embedded
              externalSelectedFolder={null}
              courses={courses}
              files={files}
              vaultFolders={vaultFolders}
              vaultInfo={vaultInfo}
              vaultBusy={vaultBusy}
              onUploadFile={onUploadFile}
              onUploadFiles={onUploadFiles}
              onReadFileBlob={onReadFileBlob}
              onOpenFileInNotes={(f, editMode) => {
                onChangeVaultTab('notes');
                onOpenFileInNotes(f, editMode);
              }}
              onMoveFile={onMoveFile}
              onDownloadFile={onDownloadFile}
              onTogglePin={onTogglePinFile}
              onDeleteFile={onDeleteFile}
              onCreateFolder={onCreateFolder}
              onDeleteFolder={onDeleteFolder}
              onConnectVault={onConnectVault}
              onReconnectVault={onReconnectVault}
              onSyncVault={onSyncVault}
              onImportFolder={onImportFolder}
              onDisconnectVault={onDisconnectVault}
              onOpenMindMap={onOpenMindMap}
            />
          </div>
        )}

        {/* Note Editor / Reader / Board */}
        {vaultTab === 'notes' && (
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
                  style={{ width: 'auto', maxWidth: 200, padding: '4px 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)', textOverflow: 'ellipsis' }}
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
                  <option value="">Personal</option>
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
                  title={selected.pinned ? 'Unpin note' : 'Pin note'}
                >
                  <IconPin size={11} filled={!!selected.pinned} />
                  {selected.pinned ? 'Pinned' : 'Pin note'}
                </button>
                {selectedIsKanban && <span className="tag tag-accent">Obsidian Kanban</span>}
                {tagsForNote(selected).map((t) => (
                  <span
                    key={t}
                    className={`tag-chip-group font-mono ${selectedTag === t ? 'tag-accent' : ''}`}
                  >
                    <button
                      type="button"
                      className="tag-chip-filter"
                      onClick={() => setSelectedTag((cur) => (cur === t ? null : t))}
                      title={`Filter by #${t}`}
                    >
                      #{t}
                    </button>
                    {(selected.tags ?? []).includes(t) && (
                      <button
                        type="button"
                        className="tag-chip-remove"
                        onClick={() => removeTagFromSelected(t)}
                        aria-label={`Remove tag ${t}`}
                        title={`Remove #${t}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addTagToSelected(newTagInput);
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center' }}
                >
                  <input
                    className="field-input font-mono"
                    style={{ width: 92, padding: '2px 7px', fontSize: 10.5, borderRadius: 999 }}
                    placeholder="+ tag"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    aria-label="Add tag"
                  />
                </form>
                <span className="font-mono hide-mobile" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginLeft: 'auto' }}>
                  {mode === 'read' ? 'Double-click to edit · ⌘E · ⌘⇧F' : 'Tab / ⇧Tab nest · ⌘B · ⌘I · ⌘K · ⌘⇧M · ⌘E'}
                </span>
              </div>

              {/* Title */}
              <textarea
                ref={titleRef}
                rows={1}
                value={selected.title}
                onChange={(e) => {
                  onSaveNote({ ...selected, title: e.target.value, updatedAt: new Date().toISOString() });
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
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('1. ', '', 'Step'); setFormatMenuOpen(false); }}>
                          <span>Numbered list</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>1.</span>
                        </button>
                        <button type="button" className="notes-snippet-item" onClick={() => { insertAtCursor('\n> [!NOTE]\n> ', '', 'Callout body'); setFormatMenuOpen(false); }}>
                          <span>Callout</span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>[!NOTE]</span>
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
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}>⌘⇧M</span>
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
                        {stripLatexForPreview(s)}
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
                    <div style={{ position: 'relative', minWidth: 0 }}>
                      <textarea
                        ref={editorRef}
                        className="field-textarea font-mono"
                        style={{
                          minHeight: focusMode ? 'calc(100vh - 280px)' : 480,
                          fontSize: focusMode ? 14.5 : 13.5,
                          lineHeight: 1.7,
                          tabSize: 2,
                          background: 'var(--paper-elevated)',
                          borderColor: 'var(--rule-soft)',
                        }}
                        placeholder="Write Markdown, [[links]], checklists, or $math$…"
                        value={selected.content}
                        onChange={(e) => {
                          const guard = lastSmartEnterRef.current;
                          if (guard) {
                            lastSmartEnterRef.current = null;
                            const withStrayNl =
                              guard.expected.slice(0, guard.pos) + '\n' + guard.expected.slice(guard.pos);
                            if (Date.now() - guard.ts < 200 && e.target.value === withStrayNl) {
                              e.currentTarget.value = guard.expected;
                              e.currentTarget.setSelectionRange(guard.pos, guard.pos);
                              pendingSelectionRef.current = { expected: guard.expected, start: guard.pos, end: guard.pos };
                              return;
                            }
                          }
                          pendingSelectionRef.current = null;
                          updateContent(e.target.value);
                          detectWikiAutocomplete(e.target.value, e.currentTarget.selectionStart ?? e.target.value.length);
                        }}
                        onClick={(e) => detectWikiAutocomplete(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
                        onKeyDown={handleEditorKeyDown}
                      />
                      {wikiSuggest && wikiCandidates.length > 0 && (
                        <div className="wiki-autocomplete" role="listbox" aria-label="Link to note">
                          <div className="notes-menu-section">Link a note</div>
                          {wikiCandidates.map((cand, idx) => (
                            <button
                              key={cand.id}
                              type="button"
                              role="option"
                              aria-selected={idx === Math.min(wikiSuggest.activeIdx, wikiCandidates.length - 1)}
                              className={`wiki-ac-item ${idx === Math.min(wikiSuggest.activeIdx, wikiCandidates.length - 1) ? 'active' : ''}`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                acceptWikiCandidate(cand);
                              }}
                            >
                              <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {cand.title}
                              </span>
                              <span className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)', flexShrink: 0 }}>
                                {cand.folderPath ? `/${cand.folderPath}` : '/'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {showPreview && (
                    <div
                      onDoubleClick={() => {
                        if (mode === 'read') setMode('edit');
                      }}
                      onMouseUp={() => {
                        if (!onAddMarginNote) return;
                        const sel = window.getSelection()?.toString().trim() ?? '';
                        if (sel.length >= 4 && sel.length <= 280) setMarginSelection(sel);
                      }}
                      style={{
                        fontSize: focusMode ? 16.5 : 15.5,
                        padding: mode === 'split' ? '4px 0 24px 6px' : '0 0 64px 0',
                        minHeight: mode === 'read' ? 240 : undefined,
                        minWidth: 0,
                        cursor: mode === 'read' ? 'text' : undefined,
                      }}
                      title={mode === 'read' ? 'Double-click to edit' : undefined}
                    >
                      {onAddMarginNote && marginSelection && !marginComposerOpen && (
                        <div style={{ marginBottom: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '7px 10px', borderRadius: 'var(--radius-sm)', background: 'var(--accent-wash)', fontSize: 12 }}>
                          <span style={{ color: 'var(--ink-muted)', flex: 1, minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            “{marginSelection}”
                          </span>
                          <button type="button" className="btn btn-xs btn-primary" onClick={() => setMarginComposerOpen(true)}>
                            + Margin note
                          </button>
                          <button type="button" className="btn btn-xs btn-ghost" onClick={() => setMarginSelection('')}>
                            Dismiss
                          </button>
                        </div>
                      )}

                      {onAddMarginNote && marginComposerOpen && selected && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!marginDraft.trim() && !marginSelection.trim()) return;
                            onAddMarginNote(selected.id, marginSelection, marginDraft.trim() || 'Re-read this passage', marginRemind ? 3 : undefined);
                            setMarginDraft('');
                            setMarginSelection('');
                            setMarginComposerOpen(false);
                          }}
                          style={{ marginBottom: 14, padding: '12px 14px', borderLeft: '3px solid var(--accent)', background: 'var(--paper-tint)', borderRadius: '0 var(--radius-sm) var(--radius-sm) 0', display: 'flex', flexDirection: 'column', gap: 8 }}
                        >
                          <div className="eyebrow" style={{ fontSize: 9.5, color: 'var(--accent-ink)' }}>Forget-Me-Not Margin Note</div>
                          <div style={{ fontSize: 12.5, fontStyle: 'italic', color: 'var(--ink-muted)' }}>“{marginSelection}”</div>
                          <input
                            className="field-input"
                            style={{ fontSize: 12.5, padding: '6px 9px' }}
                            placeholder="Why does this matter? (kept out of the .md file)"
                            value={marginDraft}
                            onChange={(e) => setMarginDraft(e.target.value)}
                            autoFocus
                          />
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-muted)' }}>
                              <input type="checkbox" checked={marginRemind} onChange={(e) => setMarginRemind(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
                              Re-read reminder in 3 days
                            </label>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button type="button" className="btn btn-xs btn-ghost" onClick={() => setMarginComposerOpen(false)}>Cancel</button>
                              <button type="submit" className="btn btn-xs btn-primary">Pin note</button>
                            </div>
                          </div>
                        </form>
                      )}

                      <MarkdownNote
                        content={selected.content}
                        onToggleCheckbox={toggleLineCheckbox}
                        onOpenWikilink={handleOpenWikilink}
                        onOpenAttachment={handleOpenAttachment}
                      />

                      {selected && marginNotes.filter((m) => m.noteId === selected.id).length > 0 && (
                        <div style={{ marginTop: 28, paddingTop: 14, borderTop: '1px solid var(--rule-soft)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div className="eyebrow" style={{ fontSize: 9.5 }}>Margin Notes (kept outside .md)</div>
                          {marginNotes
                            .filter((m) => m.noteId === selected.id)
                            .map((mn) => (
                              <div key={mn.id} style={{ borderLeft: '2px solid var(--accent)', padding: '6px 12px', background: 'var(--paper-tint)', borderRadius: '0 6px 6px 0', fontSize: 12.5 }}>
                                <div style={{ fontStyle: 'italic', color: 'var(--ink-muted)', marginBottom: 2 }}>“{mn.quote}”</div>
                                <div style={{ color: 'var(--ink)' }}>{mn.comment}</div>
                                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                                  {mn.remindDate && (
                                    <span className="font-mono" style={{ fontSize: 10, color: 'var(--accent-ink)' }}>Re-read {mn.remindDate}</span>
                                  )}
                                  {onCreateCardFromMargin && !mn.cardCreated && (
                                    <button type="button" className="btn btn-xs btn-soft" onClick={() => onCreateCardFromMargin(mn, selected.courseId)}>
                                      → Flashcard
                                    </button>
                                  )}
                                  {mn.cardCreated && <span className="tag" style={{ fontSize: 10 }}>Card created</span>}
                                  {onDeleteMarginNote && (
                                    <button type="button" className="btn btn-xs btn-ghost" onClick={() => onDeleteMarginNote(mn.id)} style={{ marginLeft: 'auto' }}>
                                      Remove
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
        )}
      </div>
    </div>
  );
};
