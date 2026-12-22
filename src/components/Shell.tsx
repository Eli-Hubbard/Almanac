import React, { useState } from 'react';
import { AgentId, ViewId } from '../types';
import {
  IconBell,
  IconCalendar,
  IconDesk,
  IconFile,
  IconMail,
  IconMore,
  IconNote,
  IconSearch,
  IconSliders,
  IconTasks,
  IconX,
} from './Icons';

interface ShellProps {
  view: ViewId;
  onChangeView: (view: ViewId) => void;
  termLabel: string;
  replyNeededCount: number;
  openTasksCount: number;
  todayEventsCount: number;
  filesCount: number;
  notesCount: number;
  openFreeLabel: string;
  onOpenAgent: (agent: AgentId) => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: ViewId; idx: string; label: string }> = [
  { id: 'desk', idx: '01', label: 'Desk' },
  { id: 'calendar', idx: '02', label: 'Calendar' },
  { id: 'inbox', idx: '03', label: 'Inbox' },
  { id: 'tasks', idx: '04', label: 'Tasks' },
  { id: 'notes', idx: '05', label: 'Notes' },
  { id: 'files', idx: '06', label: 'Files' },
];

export const Shell: React.FC<ShellProps> = ({
  view,
  onChangeView,
  termLabel,
  replyNeededCount,
  openTasksCount,
  todayEventsCount,
  filesCount,
  notesCount,
  openFreeLabel,
  onOpenAgent,
  onOpenPalette,
  onOpenSettings,
  children,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  const countFor = (id: ViewId): { value: string | number; urgent?: boolean } => {
    if (id === 'inbox' && replyNeededCount > 0) return { value: replyNeededCount, urgent: true };
    if (id === 'tasks' && openTasksCount > 0) return { value: openTasksCount };
    if (id === 'calendar') return { value: todayEventsCount };
    if (id === 'notes') return { value: notesCount };
    if (id === 'files') return { value: filesCount };
    return { value: '' };
  };

  const titleFor = (id: ViewId) => NAV_ITEMS.find((n) => n.id === id)?.label ?? 'Almanac';

  return (
    <div className="app-shell">
      {/* Desktop Left Editorial Index Rail */}
      <aside className="rail" aria-label="Primary navigation">
        <div>
          <div className="rail-brand">
            <button
              type="button"
              onClick={() => onChangeView('desk')}
              style={{ width: '100%' }}
              aria-label="Go to Desk"
            >
              <div className="rail-brand-title">
                <span>
                  Almanac<span className="rail-brand-mark" aria-hidden="true" />
                </span>
              </div>
              <div className="eyebrow" style={{ marginTop: 6 }}>
                {termLabel}
              </div>
            </button>
          </div>

          <nav className="rail-nav">
            {NAV_ITEMS.map((item) => {
              const count = countFor(item.id);
              const isActive = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-link ${isActive ? 'active' : ''}`}
                  onClick={() => onChangeView(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="rail-index">{item.idx}</span>
                  <span>{item.label}</span>
                  <span className={`rail-count tabular ${count.urgent ? 'urgent' : ''}`}>
                    {count.value}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="rail-agents">
            <div className="eyebrow" style={{ marginBottom: 4 }}>
              Assistants
            </div>

            <button type="button" className="rail-agent-btn" onClick={() => onOpenAgent('inbox')}>
              <span className="rail-agent-btn-top">
                <span>Inbox Clerk</span>
                {replyNeededCount > 0 && <span className="dot-accent" aria-label="Needs reply" />}
              </span>
              <span className="rail-agent-sub">
                {replyNeededCount > 0 ? `${replyNeededCount} need reply` : 'All caught up'}
              </span>
            </button>

            <button type="button" className="rail-agent-btn" onClick={() => onOpenAgent('calendar')}>
              <span className="rail-agent-btn-top">
                <span>Time Architect</span>
              </span>
              <span className="rail-agent-sub">{openFreeLabel} open today</span>
            </button>

            <button type="button" className="rail-agent-btn" onClick={() => onOpenAgent('course')}>
              <span className="rail-agent-btn-top">
                <span>Course Clerk</span>
              </span>
              <span className="rail-agent-sub">Syllabus → tasks</span>
            </button>
          </div>
        </div>

        <div className="rail-foot">
          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={onOpenPalette}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconSearch size={13} />
              Quick capture
            </span>
            <span className="kbd" style={{ height: 17, fontSize: 9.5 }}>
              ⌘K
            </span>
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: '100%', justifyContent: 'flex-start', paddingLeft: 4 }}
            onClick={onOpenSettings}
          >
            <IconSliders size={13} />
            Courses & settings
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="mobile-header">
        <button
          type="button"
          onClick={() => onChangeView('desk')}
          style={{ display: 'inline-flex', alignItems: 'baseline', gap: 8 }}
        >
          <span className="font-display" style={{ fontSize: 22, fontWeight: 500, letterSpacing: '-0.025em' }}>
            {view === 'desk' ? 'Almanac' : titleFor(view)}
          </span>
          {view === 'desk' && <span className="rail-brand-mark" style={{ width: 6, height: 6 }} />}
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onOpenPalette}
            aria-label="Quick search and capture"
            style={{ minWidth: 38, justifyContent: 'center' }}
          >
            <IconSearch size={17} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onOpenAgent(view === 'calendar' ? 'calendar' : 'inbox')}
            aria-label="Open assistants"
            style={{ minWidth: 38, justifyContent: 'center', position: 'relative' }}
          >
            <IconBell size={17} />
            {replyNeededCount > 0 && (
              <span
                className="dot-accent"
                style={{ position: 'absolute', top: 6, right: 6, width: 6, height: 6 }}
              />
            )}
          </button>
        </div>
      </header>

      {/* Main Content Stage */}
      <main className="main-stage">{children}</main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom" aria-label="Mobile navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${view === 'desk' ? 'active' : ''}`}
          onClick={() => {
            onChangeView('desk');
            setMoreOpen(false);
          }}
        >
          <IconDesk size={17} />
          <span>Desk</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${view === 'calendar' ? 'active' : ''}`}
          onClick={() => {
            onChangeView('calendar');
            setMoreOpen(false);
          }}
        >
          <IconCalendar size={17} />
          <span>Cal</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${view === 'inbox' ? 'active' : ''}`}
          onClick={() => {
            onChangeView('inbox');
            setMoreOpen(false);
          }}
        >
          <span style={{ position: 'relative', display: 'inline-flex' }}>
            <IconMail size={17} />
            {replyNeededCount > 0 && (
              <span
                className="dot-accent"
                style={{ position: 'absolute', top: -2, right: -4, width: 6, height: 6 }}
              />
            )}
          </span>
          <span>Inbox</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${view === 'tasks' ? 'active' : ''}`}
          onClick={() => {
            onChangeView('tasks');
            setMoreOpen(false);
          }}
        >
          <IconTasks size={17} />
          <span>Tasks</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${view === 'notes' || view === 'files' || moreOpen ? 'active' : ''}`}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <IconMore size={17} />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Sheet */}
      {moreOpen && (
        <div
          className="backdrop"
          onClick={() => setMoreOpen(false)}
          style={{ zIndex: 55 }}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <span className="font-display" style={{ fontSize: 22 }}>
                More
              </span>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label="Close">
                <IconX size={18} />
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--rule)' }}>
              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onChangeView('notes');
                  setMoreOpen(false);
                }}
              >
                <IconNote size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Notes</span>
                <span className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {notesCount}
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onChangeView('files');
                  setMoreOpen(false);
                }}
              >
                <IconFile size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Class Downloads</span>
                <span className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {filesCount}
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onOpenAgent('inbox');
                  setMoreOpen(false);
                }}
              >
                <IconMail size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Inbox Clerk Agent</span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--accent-ink)' }}>
                  {replyNeededCount > 0 ? `${replyNeededCount} reply` : 'Clear'}
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onOpenAgent('calendar');
                  setMoreOpen(false);
                }}
              >
                <IconCalendar size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Time Architect Agent</span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {openFreeLabel} open
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onOpenAgent('course');
                  setMoreOpen(false);
                }}
              >
                <IconTasks size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Course Clerk Agent</span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  Extract
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center', borderBottom: 'none' }}
                onClick={() => {
                  onOpenSettings();
                  setMoreOpen(false);
                }}
              >
                <IconSliders size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Courses & Settings</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
