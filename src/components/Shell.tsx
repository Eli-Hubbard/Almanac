import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  IconSidebar,
  IconSliders,
  IconSun,
  IconTasks,
  IconX,
} from './Icons';

const SIDEBAR_COLLAPSED_KEY = 'almanac_sidebar_collapsed_v1';

interface ShellProps {
  view: ViewId;
  onChangeView: (view: ViewId, openAttachments?: boolean) => void;
  onSelectCalendarDate: (dateKey: string) => void;
  termLabel: string;
  replyNeededCount: number;
  openTasksCount: number;
  todayEventsCount: number;
  filesCount: number;
  notesCount: number;
  openFreeLabel: string;
  events: CalendarEvent[];
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  focusMode?: boolean;
  showAssistants: boolean;
  onToggleTheme: () => void;
  onOpenAgent: (agent: AgentId) => void;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
  onOpenSettings: () => void;
  onOpenCloudSettings?: () => void;
  cloudStatusLabel?: string;
  cloudSynced?: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: ViewId; idx: string; label: string; keyHint: string }> = [
  { id: 'desk', idx: '01', label: 'Desk', keyHint: '1' },
  { id: 'calendar', idx: '02', label: 'Calendar', keyHint: '2' },
  { id: 'inbox', idx: '03', label: 'Inbox', keyHint: '3' },
  { id: 'tasks', idx: '04', label: 'Tasks', keyHint: '4' },
  { id: 'notes', idx: '05', label: 'Vault', keyHint: '5' },
  { id: 'mindmap', idx: '06', label: 'Library', keyHint: '6' },
  { id: 'study', idx: '07', label: 'Catalog', keyHint: '7' },
];

export const Shell: React.FC<ShellProps> = ({
  view,
  onChangeView,
  onSelectCalendarDate,
  termLabel,
  replyNeededCount,
  filesCount,
  notesCount,
  openFreeLabel,
  events,
  resolvedTheme,
  focusMode = false,
  showAssistants,
  onToggleTheme,
  onOpenAgent,
  onOpenPalette,
  onOpenShortcuts,
  onOpenSettings,
  onOpenCloudSettings,
  cloudStatusLabel,
  cloudSynced = false,
  children,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [railPeek, setRailPeek] = useState(false);
  const closePeekTimerRef = useRef<number | null>(null);
  const suppressHoverUntilRef = useRef(0);

  const cancelClosePeek = useCallback(() => {
    if (closePeekTimerRef.current !== null) {
      window.clearTimeout(closePeekTimerRef.current);
      closePeekTimerRef.current = null;
    }
  }, []);

  const scheduleClosePeek = useCallback(() => {
    cancelClosePeek();
    closePeekTimerRef.current = window.setTimeout(() => {
      closePeekTimerRef.current = null;
      setRailPeek(false);
    }, 220);
  }, [cancelClosePeek]);

  const openPeek = useCallback(() => {
    if (!railCollapsed || Date.now() < suppressHoverUntilRef.current) return;
    cancelClosePeek();
    setRailPeek(true);
  }, [railCollapsed, cancelClosePeek]);

  const persistCollapsed = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const handleToggleCollapse = useCallback(() => {
    cancelClosePeek();
    setRailCollapsed((prev) => {
      const next = !prev;
      persistCollapsed(next);
      setRailPeek(false);
      suppressHoverUntilRef.current = next ? Date.now() + 380 : 0;
      return next;
    });
  }, [cancelClosePeek, persistCollapsed]);

  const handlePinOpen = useCallback(() => {
    cancelClosePeek();
    setRailCollapsed(false);
    setRailPeek(false);
    suppressHoverUntilRef.current = 0;
    persistCollapsed(false);
  }, [cancelClosePeek, persistCollapsed]);

  useEffect(() => {
    return () => cancelClosePeek();
  }, [cancelClosePeek]);

  // Reset hover peek when entering focus mode or mobile viewport
  useEffect(() => {
    if (focusMode) {
      cancelClosePeek();
      setRailPeek(false);
    }
  }, [focusMode, cancelClosePeek]);

  // Keyboard toggle: Cmd+\ or Ctrl+\ to collapse / pin sidebar; Escape closes hover peek
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && railCollapsed && railPeek) {
        cancelClosePeek();
        setRailPeek(false);
        return;
      }
      if (focusMode || e.repeat) return;
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        handleToggleCollapse();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode, railCollapsed, railPeek, cancelClosePeek, handleToggleCollapse]);

  // Close mobile More sheet when resizing to desktop width or pressing Escape
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 860) setMoreOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const today = todayKey();
  const nowMin = nowMinutes();
  const weekKeys = getWeekKeys(today);

  const nextEvent = events
    .filter((e) => e.date === today && e.endMin > nowMin && e.category !== 'free')
    .sort((a, b) => a.startMin - b.startMin)[0];

  const titleFor = (id: ViewId) => NAV_ITEMS.find((n) => n.id === id)?.label ?? 'Almanac';

  const shellClass = `app-shell ${focusMode ? 'is-focus' : ''} ${!focusMode && railCollapsed ? 'is-rail-collapsed' : ''} ${!focusMode && railCollapsed && railPeek ? 'is-rail-peek' : ''}`;

  return (
    <div className={shellClass}>
      {/* Collapsed left edge hover strip — opens the full sidebar smoothly on hover */}
      {!focusMode && railCollapsed && (
        <div
          className="rail-edge-strip"
          onMouseEnter={openPeek}
          onMouseLeave={() => {
            if (railPeek) scheduleClosePeek();
          }}
        >
          <button
            type="button"
            className="rail-pin-btn"
            onClick={handlePinOpen}
            onFocus={openPeek}
            aria-label="Pin sidebar open"
            aria-expanded={railPeek}
            title="Hover edge to peek · Click to pin open (⌘\)"
            style={{ position: 'relative' }}
          >
            <IconSidebar size={15} />
            {replyNeededCount > 0 && (
              <span
                className="dot-accent"
                style={{ position: 'absolute', top: 4, right: 4, width: 5.5, height: 5.5 }}
                aria-hidden="true"
              />
            )}
          </button>
          <span className="rail-edge-grip" aria-hidden="true" />
        </div>
      )}

      {/* Desktop Left Editorial Index Rail */}
      {!focusMode && (
      <aside
        className="rail"
        aria-label="Primary navigation"
        onMouseEnter={() => {
          if (railCollapsed && railPeek) cancelClosePeek();
        }}
        onMouseLeave={() => {
          if (railCollapsed && railPeek) scheduleClosePeek();
        }}
      >
        <div className="rail-top">
          <div className="rail-brand">
            <button
              type="button"
              onClick={() => onChangeView('desk')}
              style={{ flex: 1, minWidth: 0, textAlign: 'left' }}
              aria-label="Go to Desk"
            >
              <div className="rail-brand-title">
                <span>
                  Almanac<span className="rail-brand-mark" aria-hidden="true" />
                </span>
              </div>
              <div className="eyebrow" style={{ marginTop: 4 }}>
                {termLabel}
              </div>
            </button>
            <button
              type="button"
              className="rail-pin-btn"
              onClick={railCollapsed ? handlePinOpen : handleToggleCollapse}
              aria-label={railCollapsed ? 'Pin sidebar open' : 'Collapse sidebar'}
              aria-pressed={!railCollapsed}
              title={
                railCollapsed
                  ? 'Pin sidebar open (⌘\\)'
                  : 'Collapse sidebar — hover left edge to peek (⌘\\)'
              }
            >
              <IconSidebar size={15} pinned={!railCollapsed} />
            </button>
          </div>

          <nav className="rail-nav">
            {NAV_ITEMS.map((item) => {
              const isActive = view === item.id || (item.id === 'notes' && view === 'files');
              const showInboxDot = item.id === 'inbox' && replyNeededCount > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-link ${isActive ? 'active' : ''}`}
                  onClick={() => onChangeView(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={`${item.label} (press ${item.keyHint})`}
                >
                  <span className="rail-index">{item.idx}</span>
                  <span>{item.label}</span>
                  {showInboxDot ? (
                    <span
                      className="dot-accent"
                      title={`${replyNeededCount} email${replyNeededCount === 1 ? '' : 's'} waiting for a reply`}
                      aria-label={`${replyNeededCount} email${replyNeededCount === 1 ? '' : 's'} waiting for a reply`}
                    />
                  ) : (
                    <span className="rail-count" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Up Next + Mini Week Strip */}
          <div className="rail-section">
            <div className="eyebrow">Up Next</div>
            {nextEvent ? (
              <button
                type="button"
                className="rail-upnext-card"
                onClick={() => onSelectCalendarDate(today)}
              >
                <div className="font-mono tabular" style={{ fontSize: 10, color: 'var(--accent-ink)' }}>
                  {nextEvent.startMin <= nowMin ? 'Happening now' : formatMin(nextEvent.startMin)}
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {nextEvent.title}
                </div>
                {nextEvent.location && (
                  <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 1 }}>
                    {nextEvent.location}
                  </div>
                )}
              </button>
            ) : (
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 6, fontFamily: 'var(--font-display)', fontStyle: 'italic' }}>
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
                    onClick={() => onSelectCalendarDate(dk)}
                    title={`Open ${dk} in Calendar`}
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
        </div>

        <div className="rail-foot">
          {showAssistants && (
            <button
              type="button"
              className="btn btn-sm btn-accent"
              style={{ width: '100%', justifyContent: 'space-between' }}
              onClick={() => {
                setRailPeek(false);
                onOpenAgent(view === 'calendar' ? 'calendar' : view === 'notes' ? 'course' : 'inbox');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span>✦</span>
                Assistants
              </span>
              {replyNeededCount > 0 ? (
                <span className="font-mono" style={{ fontSize: 10 }}>
                  {replyNeededCount} reply
                </span>
              ) : (
                <span className="font-mono" style={{ fontSize: 10, opacity: 0.72 }}>
                  Open
                </span>
              )}
            </button>
          )}

          {cloudStatusLabel && onOpenCloudSettings && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ width: '100%', justifyContent: 'space-between', paddingLeft: 6 }}
              onClick={() => {
                setRailPeek(false);
                onOpenCloudSettings();
              }}
              title="Open Cloud sync settings"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '999px',
                    flexShrink: 0,
                    background: cloudSynced ? '#2f7d4c' : 'var(--accent)',
                  }}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {cloudStatusLabel}
                </span>
              </span>
              <span className="font-mono" style={{ fontSize: 9.5, color: 'var(--ink-faint)' }}>
                Cloud
              </span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => {
              setRailPeek(false);
              onOpenPalette();
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconSearch size={13} />
              Quick capture
            </span>
            <span className="kbd" style={{ height: 17, fontSize: 9.5 }}>
              ⌘K
            </span>
          </button>

          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ flex: 1, justifyContent: 'flex-start', paddingLeft: 6 }}
              onClick={() => {
                setRailPeek(false);
                onOpenSettings();
              }}
            >
              <IconSliders size={13} />
              Settings
            </button>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() => {
                setRailPeek(false);
                onOpenShortcuts();
              }}
              title="Keyboard shortcuts (? or ⌘/)"
              aria-label="Keyboard shortcuts"
              style={{ padding: '0 9px', fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600 }}
            >
              ?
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
          {showAssistants && (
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
          )}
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
          aria-current={view === 'desk' ? 'page' : undefined}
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
          aria-current={view === 'calendar' ? 'page' : undefined}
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
          aria-current={view === 'inbox' ? 'page' : undefined}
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
          aria-current={view === 'tasks' ? 'page' : undefined}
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
          className={`mobile-nav-btn ${view === 'notes' || view === 'files' || view === 'mindmap' || view === 'study' || moreOpen ? 'active' : ''}`}
          aria-current={view === 'notes' || view === 'files' || view === 'mindmap' || view === 'study' ? 'page' : undefined}
          aria-expanded={moreOpen}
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
        >
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label="More navigation"
            onClick={(e) => e.stopPropagation()}
          >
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
                  onChangeView('notes', false);
                  setMoreOpen(false);
                }}
              >
                <IconNote size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Vault · Notes</span>
                <span className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {notesCount}
                </span>
              </button>

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onChangeView('notes', true);
                  setMoreOpen(false);
                }}
              >
                <IconFile size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Vault · Attachments</span>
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
                  onChangeView('study');
                  setMoreOpen(false);
                }}
              >
                <IconNote size={16} />
                <span style={{ flex: 1, fontWeight: 500 }}>Card Catalog · Study Suite</span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  Study
                </span>
              </button>

              {showAssistants && (
                <>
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
                </>
              )}

              <button
                type="button"
                className="ledger-row"
                style={{ width: '100%', alignItems: 'center' }}
                onClick={() => {
                  onOpenShortcuts();
                  setMoreOpen(false);
                }}
              >
                <span className="kbd" style={{ width: 18, height: 18, fontSize: 11 }}>?</span>
                <span style={{ flex: 1, fontWeight: 500 }}>Keyboard Shortcuts</span>
              </button>

              {cloudStatusLabel && onOpenCloudSettings && (
                <button
                  type="button"
                  className="ledger-row"
                  style={{ width: '100%', alignItems: 'center' }}
                  onClick={() => {
                    onOpenCloudSettings();
                    setMoreOpen(false);
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '999px',
                      marginLeft: 4,
                      marginRight: 4,
                      background: cloudSynced ? '#2f7d4c' : 'var(--accent)',
                    }}
                  />
                  <span style={{ flex: 1, fontWeight: 500 }}>{cloudStatusLabel}</span>
                  <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    Cloud
                  </span>
                </button>
              )}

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
