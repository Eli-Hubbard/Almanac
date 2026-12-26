import React, { useState } from 'react';
import { AgentId, CalendarEvent, ThemeMode, ViewId } from '../types';
import { formatMin, getWeekKeys, nowMinutes, parseDateKey, todayKey, weekdayShort } from '../lib/date';
import {
  IconBell,
  IconBook,
  IconCalendar,
  IconDesk,
  IconFile,
  IconMail,
  IconMoon,
  IconMore,
  IconNote,
  IconSearch,
  IconSliders,
  IconSun,
  IconTasks,
  IconX,
} from './Icons';

interface ShellProps {
  view: ViewId;
  onChangeView: (view: ViewId) => void;
  termLabel: string;
  replyNeededCount: number;
  openTasksCount: number;
  doneTasksCount: number;
  totalTasksCount: number;
  todayEventsCount: number;
  filesCount: number;
  notesCount: number;
  openFreeLabel: string;
  events: CalendarEvent[];
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  focusMode?: boolean;
  onToggleTheme: () => void;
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
  { id: 'mindmap', idx: '07', label: 'Library' },
];

export const Shell: React.FC<ShellProps> = ({
  view,
  onChangeView,
  termLabel,
  replyNeededCount,
  openTasksCount,
  doneTasksCount,
  totalTasksCount,
  todayEventsCount,
  filesCount,
  notesCount,
  openFreeLabel,
  events,
  resolvedTheme,
  focusMode = false,
  onToggleTheme,
  onOpenAgent,
  onOpenPalette,
  onOpenSettings,
  children,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  const today = todayKey();
  const nowMin = nowMinutes();
  const weekKeys = getWeekKeys(today);

  const nextEvent = events
    .filter((e) => e.date === today && e.endMin > nowMin && e.category !== 'free')
    .sort((a, b) => a.startMin - b.startMin)[0];

  const progressPct = totalTasksCount > 0 ? Math.round((doneTasksCount / totalTasksCount) * 100) : 0;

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
    <div className={`app-shell ${focusMode ? 'is-focus' : ''}`}>
      {/* Desktop Left Editorial Index Rail */}
      {!focusMode && (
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

          {/* Assistants */}
          <div className="rail-section">
            <div className="eyebrow" style={{ marginBottom: 4 }}>
              Assistants
            </div>

            <button type="button" className="rail-agent-btn" onClick={() => onOpenAgent('inbox')}>
              <span className="rail-agent-btn-top">
                <span>Postmaster</span>
                {replyNeededCount > 0 && <span className="dot-accent" aria-label="Needs reply" />}
              </span>
              <span className="rail-agent-sub">
                {replyNeededCount > 0 ? `Mail · ${replyNeededCount} need reply` : 'Mail · All caught up'}
              </span>
            </button>

            <button type="button" className="rail-agent-btn" onClick={() => onOpenAgent('calendar')}>
              <span className="rail-agent-btn-top">
                <span>Timekeeper</span>
              </span>
              <span className="rail-agent-sub">Schedule · {openFreeLabel} open</span>
            </button>

            <button type="button" className="rail-agent-btn" onClick={() => onOpenAgent('course')}>
              <span className="rail-agent-btn-top">
                <span>Archivist</span>
              </span>
              <span className="rail-agent-sub">Syllabi → dated tasks</span>
            </button>
          </div>

          {/* Up Next + Mini Week Strip */}
          <div className="rail-section">
            <div className="eyebrow">Up Next</div>
            {nextEvent ? (
              <button
                type="button"
                className="rail-upnext-card"
                onClick={() => onChangeView('calendar')}
              >
                <div className="font-mono tabular" style={{ fontSize: 10, color: 'var(--accent-ink)' }}>
                  {nextEvent.startMin <= nowMin ? 'Happening now' : formatMin(nextEvent.startMin)}
                </div>
                <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {nextEvent.title}
                </div>
                {nextEvent.location && (
                  <div style={{ fontSize: 11.5, color: 'var(--ink-faint)', marginTop: 1 }}>
                    {nextEvent.location}
                  </div>
                )}
              </button>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--ink-muted)', marginTop: 8, fontFamily: 'var(--font-display)', fontStyle: 'italic' }}>
                Evening is clear.
              </div>
            )}

            <div className="rail-week-grid">
              {weekKeys.map((dk) => {
                const d = parseDateKey(dk);
                const isToday = dk === today;
                const hasExam = events.some((e) => e.date === dk && e.category === 'exam');
                const hasAny = events.some((e) => e.date === dk);
                return (
                  <button
                    key={dk}
                    type="button"
                    className={`rail-week-day ${isToday ? 'today' : ''}`}
                    onClick={() => onChangeView('calendar')}
                    title={dk}
                  >
                    <span style={{ fontSize: 8.5, opacity: 0.72 }}>{weekdayShort(d.getDay()).slice(0, 1)}</span>
                    <span style={{ fontSize: 11, fontWeight: 600 }}>{d.getDate()}</span>
                    <span
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: '999px',
                        background: hasExam ? 'var(--accent)' : hasAny ? 'currentColor' : 'transparent',
                        opacity: hasExam ? 1 : 0.45,
                      }}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Term Pulse */}
          <div className="rail-section" style={{ borderBottom: 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span className="eyebrow">Progress</span>
              <span className="font-mono tabular" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                {doneTasksCount}/{totalTasksCount}
              </span>
            </div>
            <div style={{ height: 4, background: 'var(--paper-deep)', borderRadius: 999, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${progressPct}%`,
                  height: '100%',
                  background: 'var(--accent)',
                  borderRadius: 999,
                  transition: 'width 420ms var(--ease-out)',
                }}
              />
            </div>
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

          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ flex: 1, justifyContent: 'flex-start', paddingLeft: 6 }}
              onClick={onOpenSettings}
            >
              <IconSliders size={13} />
              Settings
            </button>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={onToggleTheme}
              title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              style={{ padding: '0 9px' }}
            >
              {resolvedTheme === 'dark' ? <IconSun size={14} /> : <IconMoon size={14} />}
            </button>
          </div>
        </div>
      </aside>
      )}

      {/* Mobile Top Bar */}
      {!focusMode && (
      <header className="mobile-header">
        <button
          type="button"
          onClick={() => onChangeView('desk')}
          style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6 }}
        >
          <span className="font-display" style={{ fontSize: 22, fontWeight: 500, letterSpacing: '-0.025em' }}>
            {view === 'desk' ? 'Almanac' : titleFor(view)}
          </span>
          {view === 'desk' && <span className="rail-brand-mark" style={{ width: 6, height: 6 }} />}
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            style={{ minWidth: 36, justifyContent: 'center' }}
          >
            {resolvedTheme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onOpenPalette}
            aria-label="Quick search and capture"
            style={{ minWidth: 36, justifyContent: 'center' }}
          >
            <IconSearch size={17} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onOpenAgent(view === 'calendar' ? 'calendar' : 'inbox')}
            aria-label="Open assistants"
            style={{ minWidth: 36, justifyContent: 'center', position: 'relative' }}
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
      )}

      {/* Main Content Stage */}
      <main className={`main-stage ${focusMode ? 'is-focus' : ''}`}>{children}</main>

      {/* Mobile Bottom Navigation */}
      {!focusMode && (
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
          className={`mobile-nav-btn ${view === 'notes' || view === 'files' || view === 'mindmap' || moreOpen ? 'active' : ''}`}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <IconMore size={17} />
          <span>More</span>
        </button>
      </nav>
      )}

      {/* Mobile More Sheet */}
      {moreOpen && (
        <div
          className="backdrop"
          onClick={() => setMoreOpen(false)}
          style={{ zIndex: 55 }}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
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
                <span style={{ flex: 1, fontWeight: 500 }}>Files</span>
                <span className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {filesCount}
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onChangeView('mindmap');
                  setMoreOpen(false);
                }}
              >
                <IconBook size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>3D Library</span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--accent-ink)' }}>
                  3D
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
                <span style={{ flex: 1, fontWeight: 500 }}>Postmaster</span>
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
                <span style={{ flex: 1, fontWeight: 500 }}>Timekeeper</span>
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
                <span style={{ flex: 1, fontWeight: 500 }}>Archivist</span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  Syllabi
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
                <span style={{ flex: 1, fontWeight: 500 }}>Settings & Theme</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
