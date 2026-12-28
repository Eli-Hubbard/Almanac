import React, { useEffect, useRef, useState } from 'react';
import {
  AgentId,
  CalendarEvent,
  ClassFile,
  EmailMessage,
  NoteItem,
  TaskItem,
  ViewId,
} from '../types';
import { IconSearch, IconX } from './Icons';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  emails: EmailMessage[];
  tasks: TaskItem[];
  events: CalendarEvent[];
  notes: NoteItem[];
  files: ClassFile[];
  showAssistants: boolean;
  onNavigate: (view: ViewId, openAttachments?: boolean) => void;
  onOpenEmail: (id: string) => void;
  onOpenNote: (id: string) => void;
  onPeekTask: (taskId: string) => void;
  onPeekEvent: (eventId: string) => void;
  onDownloadFile: (f: ClassFile) => void;
  onQuickAddTask: (text: string) => void;
  onRunAgent: (agent: AgentId, prompt: string) => void;
  onOpenPlanDay: () => void;
  onOpenShortcuts: () => void;
  onOpenSettings?: (tab?: 'appearance' | 'calendars' | 'courses' | 'plans') => void;
  onToggleTheme: () => void;
  resolvedTheme: 'light' | 'dark';
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  emails,
  tasks,
  events,
  notes,
  files,
  showAssistants,
  onNavigate,
  onOpenEmail,
  onOpenNote,
  onPeekTask,
  onPeekEvent,
  onDownloadFile,
  onQuickAddTask,
  onRunAgent,
  onOpenPlanDay,
  onOpenShortcuts,
  onOpenSettings,
  onToggleTheme,
  resolvedTheme,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-cmd-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, query]);

  if (!open) return null;

  const q = query.trim().toLowerCase();

  type Item = { id: string; group: string; title: string; sub: string; run: () => void };

  const quickActions: Item[] = q
    ? [
        {
          id: 'qa_task',
          group: 'Capture',
          title: `Add task: "${query.trim()}"`,
          sub: 'Parses due date, duration, and course locally',
          run: () => {
            onQuickAddTask(query.trim());
            onClose();
          },
        },
        ...(showAssistants
          ? [
              {
                id: 'qa_cal',
                group: 'Capture',
                title: `Ask Timekeeper: "${query.trim()}"`,
                sub: 'Schedule an event, club, or find open time',
                run: () => {
                  onRunAgent('calendar', query.trim());
                  onClose();
                },
              },
              {
                id: 'qa_inbox',
                group: 'Capture',
                title: `Ask Postmaster: "${query.trim()}"`,
                sub: 'Search emails or draft a reply',
                run: () => {
                  onRunAgent('inbox', query.trim());
                  onClose();
                },
              },
            ]
          : []),
      ]
    : [
        { id: 'go_desk', group: 'Jump', title: 'Desk (Today)', sub: 'Overview', run: () => { onNavigate('desk'); onClose(); } },
        { id: 'go_cal', group: 'Jump', title: 'Calendar', sub: 'Day, week & time blocking', run: () => { onNavigate('calendar'); onClose(); } },
        { id: 'go_inbox', group: 'Jump', title: 'Inbox', sub: 'Split triage & replies', run: () => { onNavigate('inbox'); onClose(); } },
        { id: 'go_tasks', group: 'Jump', title: 'Tasks', sub: 'List & Kanban board', run: () => { onNavigate('tasks'); onClose(); } },
        { id: 'go_notes', group: 'Jump', title: 'Vault (Notes)', sub: 'Nested vault, Markdown & Kanban', run: () => { onNavigate('notes', false); onClose(); } },
        { id: 'go_files', group: 'Jump', title: 'Vault Attachments', sub: 'PDFs, slides, images & local files', run: () => { onNavigate('notes', true); onClose(); } },
        { id: 'go_map', group: 'Jump', title: '3D Library', sub: 'Bookshelf & constellation graph', run: () => { onNavigate('mindmap'); onClose(); } },
        { id: 'go_study', group: 'Jump', title: 'Card Catalog (Study Suite)', sub: 'Card Stacks, Cram Folio, Recall Sheet, Trace Plates & Desk Ledger', run: () => { onNavigate('study'); onClose(); } },
        ...(onOpenSettings
          ? [{
              id: 'go_settings_google',
              group: 'Jump',
              title: 'Google Accounts & Calendars',
              sub: 'Connect Gmail, shared calendars & .ics feeds',
              run: () => { onOpenSettings('calendars'); onClose(); },
            }]
          : []),
        { id: 'act_plan', group: 'Ritual', title: 'Plan my day (daily ritual)', sub: 'Rollover, reality check & meals (P)', run: () => { onOpenPlanDay(); onClose(); } },
        { id: 'act_shortcuts', group: 'Help', title: 'Keyboard shortcuts index', sub: 'Press ? or ⌘/', run: () => { onOpenShortcuts(); onClose(); } },
        { id: 'act_theme', group: 'Display', title: `Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`, sub: 'Toggle appearance (⇧D)', run: () => { onToggleTheme(); onClose(); } },
        ...(onOpenSettings
          ? [{
              id: 'go_settings_theme',
              group: 'Display',
              title: 'Settings & Theme',
              sub: 'Appearance, color packs & preferences',
              run: () => { onOpenSettings('appearance'); onClose(); },
            }]
          : []),
      ];

  const searchHits: Item[] = q
    ? [
        ...emails
          .filter((e) => `${e.subject} ${e.from} ${e.body}`.toLowerCase().includes(q))
          .slice(0, 3)
          .map((e) => ({
            id: e.id,
            group: 'Emails',
            title: e.subject,
            sub: e.from,
            run: () => {
              onOpenEmail(e.id);
              onClose();
            },
          })),
        ...tasks
          .filter((t) => t.title.toLowerCase().includes(q))
          .slice(0, 3)
          .map((t) => ({
            id: t.id,
            group: 'Tasks',
            title: t.title,
            sub: t.dueDate ?? 'No due date',
            run: () => {
              onPeekTask(t.id);
              onClose();
            },
          })),
        ...notes
          .filter((n) => `${n.title} ${n.content}`.toLowerCase().includes(q))
          .slice(0, 3)
          .map((n) => ({
            id: n.id,
            group: 'Notes',
            title: n.title,
            sub: n.folderPath ? `/${n.folderPath}` : 'Note',
            run: () => {
              onOpenNote(n.id);
              onClose();
            },
          })),
        ...events
          .filter((ev) => ev.title.toLowerCase().includes(q))
          .slice(0, 2)
          .map((ev) => ({
            id: ev.id,
            group: 'Calendar',
            title: ev.title,
            sub: ev.date,
            run: () => {
              onPeekEvent(ev.id);
              onClose();
            },
          })),
        ...files
          .filter((f) => f.name.toLowerCase().includes(q))
          .slice(0, 2)
          .map((f) => ({
            id: f.id,
            group: 'Attachments',
            title: f.name,
            sub: 'Download',
            run: () => {
              onDownloadFile(f);
              onClose();
            },
          })),
      ]
    : [];

  const allItems = [...quickActions, ...searchHits];
  const clampedIdx = allItems.length > 0 ? Math.min(activeIndex, allItems.length - 1) : 0;

  return (
    <div className="backdrop" onClick={onClose} style={{ alignItems: 'flex-start', paddingTop: '11vh' }}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture and search"
        style={{ padding: 0, maxWidth: 600, maxHeight: '72vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid var(--rule)' }}>
          <IconSearch size={16} />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmd-palette-list"
            aria-activedescendant={allItems[clampedIdx] ? `cmd-opt-${allItems[clampedIdx].id}` : undefined}
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 15,
            }}
            placeholder='Search, jump, or type an event…'
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(Math.max(0, allItems.length - 1), i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && allItems[clampedIdx]) {
                e.preventDefault();
                allItems[clampedIdx].run();
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
          />
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={16} />
          </button>
        </div>

        <div ref={listRef} id="cmd-palette-list" role="listbox" style={{ overflowY: 'auto', padding: '6px 0 8px' }}>
          {allItems.map((item, idx) => {
            const showGroup = idx === 0 || allItems[idx - 1].group !== item.group;
            return (
              <React.Fragment key={item.id}>
                {showGroup && (
                  <div
                    role="presentation"
                    className="eyebrow"
                    style={{
                      padding: idx === 0 ? '6px 18px 4px' : '12px 18px 4px',
                      fontSize: 9.5,
                      letterSpacing: '0.1em',
                      color: 'var(--ink-faint)',
                    }}
                  >
                    {item.group}
                  </div>
                )}
                <button
                  id={`cmd-opt-${item.id}`}
                  data-cmd-idx={idx}
                  role="option"
                  aria-selected={idx === clampedIdx}
                  type="button"
                  onClick={item.run}
                  onMouseEnter={() => setActiveIndex(idx)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    padding: '9px 18px',
                    borderBottom: '1px solid var(--paper-tint)',
                    background: idx === clampedIdx ? 'var(--paper-tint)' : 'transparent',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.title}
                    </div>
                    <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      {item.sub}
                    </div>
                  </div>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
};
