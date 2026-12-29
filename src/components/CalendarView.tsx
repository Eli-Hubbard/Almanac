import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarEvent,
  Course,
  SchedulePreferences,
  TaskItem,
} from '../types';
import type { DiscoveredGoogleCalendar } from '../lib/google';
import { googleCalendarKey } from '../lib/calendarFilters';
import { computeGhostBlocks, GhostBlock } from '../lib/creativeFeatures';
import {
  addDays,
  dayOfWeekFromKey,
  formatDateShort,
  formatDuration,
  formatMin,
  formatMinShort,
  getWeekKeys,
  nowMinutes,
  parseDateKey,
  todayKey,
  weekdayShort,
} from '../lib/date';
import { eventsOnDate, findOpenGaps } from '../agents/calendarAgent';
import { exportEventsToIcs, triggerTextDownload } from '../lib/ics';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDots,
  IconDownload,
  IconPlus,
  IconRefresh,
  IconSliders,
  IconUpload,
} from './Icons';

type CalMode = 'week' | 'day' | 'agenda';

interface CalendarViewProps {
  courses: Course[];
  events: CalendarEvent[];
  tasks: TaskItem[];
  prefs: SchedulePreferences;
  anchorDate: string;
  onChangeAnchorDate: (date: string) => void;
  showAssistants: boolean;
  onCreateEvent: (ev: Partial<CalendarEvent>) => void;
  onEditEvent: (ev: CalendarEvent) => void;
  onMoveEvent: (eventId: string, newDate: string, newStartMin: number) => void;
  onDropTask: (taskId: string, date: string, startMin: number) => void;
  onImportIcs: (text: string) => void;
  onRunCalendarAgent: (prompt: string) => void;
  onOpenPlanDay: (dateKey: string) => void;
  onShiftRestOfDay?: (dateKey: string, deltaMin: number) => void;
  onOpenCalendarSettings: () => void;
  feedCount: number;
  isSyncingFeeds: boolean;
  onSyncAllFeeds: () => void;
  googleCalendars?: DiscoveredGoogleCalendar[];
  hiddenGoogleCalendarKeys?: string[];
  onToggleGoogleCalendar?: (calKey: string) => void;
  hiddenEventCount?: number;
  onRestoreAllHiddenEvents?: () => void;
  ghostBlocksEnabled?: boolean;
  onToggleGhostBlocks?: () => void;
  onAcceptGhostBlock?: (ghost: GhostBlock) => void;
  energyMode?: 'normal' | 'fried' | 'locked_in';
  onApplyEnergyReshuffle?: (mode: 'fried' | 'locked_in') => void;
}

const START_HOUR = 7;
const END_HOUR = 23;
const HOUR_H = 54;

interface PositionedEvent {
  event: CalendarEvent;
  col: number;
  totalCols: number;
}

function layoutOverlappingEvents(evs: CalendarEvent[]): PositionedEvent[] {
  const sorted = [...evs].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const clusters: CalendarEvent[][] = [];
  let clusterEnd = -1;

  for (const ev of sorted) {
    if (clusters.length === 0 || ev.startMin >= clusterEnd) {
      clusters.push([ev]);
      clusterEnd = Math.max(ev.startMin + 25, ev.endMin);
    } else {
      clusters[clusters.length - 1].push(ev);
      clusterEnd = Math.max(clusterEnd, ev.startMin + 25, ev.endMin);
    }
  }

  const result: PositionedEvent[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned: Array<{ event: CalendarEvent; col: number }> = [];
    for (const ev of cluster) {
      const end = Math.max(ev.startMin + 25, ev.endMin);
      let lane = laneEnds.findIndex((le) => ev.startMin >= le);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(end);
      } else {
        laneEnds[lane] = end;
      }
      assigned.push({ event: ev, col: lane });
    }
    const totalCols = laneEnds.length;
    for (const a of assigned) {
      result.push({ event: a.event, col: a.col, totalCols });
    }
  }
  return result;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  courses,
  events,
  tasks,
  prefs,
  anchorDate,
  onChangeAnchorDate,
  showAssistants,
  onCreateEvent,
  onEditEvent,
  onMoveEvent,
  onDropTask,
  onImportIcs,
  onRunCalendarAgent,
  onOpenPlanDay,
  onShiftRestOfDay,
  onOpenCalendarSettings,
  feedCount,
  isSyncingFeeds,
  onSyncAllFeeds,
  googleCalendars = [],
  hiddenGoogleCalendarKeys = [],
  onToggleGoogleCalendar,
  hiddenEventCount = 0,
  onRestoreAllHiddenEvents,
  ghostBlocksEnabled = false,
  onToggleGhostBlocks,
  onAcceptGhostBlock,
  energyMode = 'normal',
  onApplyEnergyReshuffle,
}) => {
  const [mode, setMode] = useState<CalMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 860 ? 'day' : 'week'
  );
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentBarOpen, setAgentBarOpen] = useState(false);
  const [dragEventId, setDragEventId] = useState<string | null>(null);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);
  const [calMenuOpen, setCalMenuOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const calMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!calMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (calMenuRef.current && !calMenuRef.current.contains(e.target as Node)) {
        setCalMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCalMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [calMenuOpen]);

  const today = todayKey();
  const weekKeys = getWeekKeys(anchorDate);
  const activeDates = mode === 'day' ? [anchorDate] : weekKeys;
  const hours = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
  const nowMin = nowMinutes();
  const eventIdSet = new Set(events.map((e) => e.id));
  const unscheduledTasks = tasks
    .filter((t) => t.status !== 'done' && (!t.scheduledEventId || !eventIdSet.has(t.scheduledEventId)))
    .slice(0, 8);

  const stepPeriod = (dir: -1 | 1) => {
    onChangeAnchorDate(addDays(anchorDate, mode === 'day' ? dir : dir * 7));
  };

  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code;

  const eventClass = (cat: CalendarEvent['category']) =>
    cat === 'class'
      ? 'ev-class'
      : cat === 'extracurricular'
      ? 'ev-extracurricular'
      : cat === 'study'
      ? 'ev-study'
      : cat === 'free'
      ? 'ev-free'
      : cat === 'exam'
      ? 'ev-exam'
      : 'ev-personal';

  const handleAgentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentPrompt.trim()) return;
    onRunCalendarAgent(agentPrompt.trim());
    setAgentPrompt('');
  };

  const handleSlotDrop = (e: React.DragEvent, dateKey: string, hour: number) => {
    e.preventDefault();
    setDragOverSlot(null);
    const startMin = hour * 60;
    if (dragEventId) {
      onMoveEvent(dragEventId, dateKey, startMin);
      setDragEventId(null);
    } else if (dragTaskId) {
      onDropTask(dragTaskId, dateKey, startMin);
      setDragTaskId(null);
    }
  };

  const handleIcsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onImportIcs(text);
    e.target.value = '';
  };

  const handleIcsExport = () => {
    const ics = exportEventsToIcs(events);
    triggerTextDownload('almanac-schedule.ics', ics, 'text/calendar;charset=utf-8');
  };

  const handlePreviewAutoPlan = () => {
    onOpenPlanDay(anchorDate);
  };

  const openGaps = findOpenGaps(events, anchorDate, prefs, {
    respectCurrentTime: anchorDate === today,
    minGapMin: 30,
  });

  const agendaDates = Array.from({ length: 7 }, (_, i) => addDays(anchorDate, i));
  const ghostBlocks = ghostBlocksEnabled
    ? computeGhostBlocks(events, tasks, activeDates, prefs, energyMode)
    : [];

  return (
    <div className="view-enter">
      {/* Top Toolbar */}
      <div
        style={{
          padding: '20px clamp(16px, 3vw, 36px) 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
          <h1 className="display-md">
            {parseDateKey(anchorDate).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          </h1>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button type="button" className="btn btn-xs btn-soft" onClick={() => stepPeriod(-1)} aria-label="Previous">
              <IconChevronLeft size={13} />
            </button>
            <button type="button" className="btn btn-xs" onClick={() => onChangeAnchorDate(today)}>
              Today
            </button>
            <button type="button" className="btn btn-xs btn-soft" onClick={() => stepPeriod(1)} aria-label="Next">
              <IconChevronRight size={13} />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="seg-group">
            {(['day', 'week', 'agenda'] as CalMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`seg-btn ${mode === m ? 'active' : ''}`}
                style={{ textTransform: 'capitalize' }}
              >
                {m}
              </button>
            ))}
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".ics,text/calendar"
            onChange={handleIcsUpload}
            style={{ display: 'none' }}
          />

          <button type="button" className="btn btn-sm btn-accent" onClick={handlePreviewAutoPlan}>
            Plan {anchorDate === today ? 'today' : weekdayShort(dayOfWeekFromKey(anchorDate))}
          </button>

          {onShiftRestOfDay && mode === 'day' && anchorDate === today && (
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={() => onShiftRestOfDay(today, 15)}
              title="Push remaining flexible study/personal blocks forward 15 minutes (keeps classes & exams fixed)"
            >
              Shift +15m
            </button>
          )}

          {onToggleGhostBlocks && (
            <button
              type="button"
              className={`btn btn-sm ${ghostBlocksEnabled ? 'btn-soft' : 'btn-ghost'}`}
              onClick={onToggleGhostBlocks}
              title="Show suggested dotted time blocks in open gaps"
            >
              {ghostBlocksEnabled ? 'Ghost on' : 'Ghost blocks'}
            </button>
          )}

          {showAssistants && (
            <button
              type="button"
              className={`btn btn-sm ${agentBarOpen ? 'btn-soft' : 'btn-ghost'}`}
              onClick={() => setAgentBarOpen((v) => !v)}
              title="Ask Timekeeper"
              aria-label="Ask Timekeeper"
              aria-expanded={agentBarOpen}
            >
              ✦
            </button>
          )}

          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onCreateEvent({ date: anchorDate, startMin: 600, endMin: 660 })}
          >
            <IconPlus size={13} />
            Event
          </button>

          <div ref={calMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ width: 32, padding: 0, justifyContent: 'center' }}
              aria-label="Calendar options"
              aria-expanded={calMenuOpen}
              onClick={() => setCalMenuOpen((v) => !v)}
              title="Sync, import, or export calendar"
            >
              <IconDots size={16} />
            </button>
            {calMenuOpen && (
              <div className="notes-snippet-popover" style={{ left: 'auto', right: 0, width: 220 }}>
                {onShiftRestOfDay && (
                  <>
                    <div className="notes-menu-section">Running late?</div>
                    <button
                      type="button"
                      className="notes-snippet-item"
                      onClick={() => {
                        onShiftRestOfDay(anchorDate, 15);
                        setCalMenuOpen(false);
                      }}
                    >
                      <span>Shift flexible blocks +15m</span>
                    </button>
                    <button
                      type="button"
                      className="notes-snippet-item"
                      onClick={() => {
                        onShiftRestOfDay(anchorDate, 30);
                        setCalMenuOpen(false);
                      }}
                    >
                      <span>Shift flexible blocks +30m</span>
                    </button>
                  </>
                )}
                {onApplyEnergyReshuffle && (
                  <>
                    <div className="notes-menu-section">Energy reshuffle</div>
                    <button
                      type="button"
                      className="notes-snippet-item"
                      onClick={() => {
                        onApplyEnergyReshuffle('fried');
                        setCalMenuOpen(false);
                      }}
                    >
                      <span>I&apos;m fried tonight (lighten PM)</span>
                    </button>
                    <button
                      type="button"
                      className="notes-snippet-item"
                      onClick={() => {
                        onApplyEnergyReshuffle('locked_in');
                        setCalMenuOpen(false);
                      }}
                    >
                      <span>Locked in (pull deep work up)</span>
                    </button>
                  </>
                )}
                <div className="notes-menu-section">Calendar feeds</div>
                {googleCalendars.length > 0 && onToggleGoogleCalendar && (
                  <>
                    <div className="notes-menu-section" style={{ marginTop: 4 }}>Google Calendars</div>
                    <div style={{ maxHeight: 168, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
                      {googleCalendars.map((cal) => {
                        const key = googleCalendarKey(cal.accountEmail, cal.id);
                        const checked = !hiddenGoogleCalendarKeys.includes(key);
                        return (
                          <label
                            key={key}
                            className="notes-snippet-item"
                            style={{ cursor: 'pointer', gap: 8, alignItems: 'center', fontWeight: 400 }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleGoogleCalendar(key)}
                              style={{ accentColor: 'var(--accent)', flexShrink: 0 }}
                            />
                            <span
                              style={{
                                flex: 1,
                                minWidth: 0,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                opacity: checked ? 1 : 0.55,
                              }}
                              title={`${cal.name} (${cal.accountEmail})`}
                            >
                              {cal.name}
                            </span>
                            <span className="font-mono" style={{ fontSize: 9.5, color: 'var(--ink-faint)', flexShrink: 0 }}>
                              {cal.eventCount}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
                {hiddenEventCount > 0 && onRestoreAllHiddenEvents && (
                  <button
                    type="button"
                    className="notes-snippet-item"
                    onClick={() => {
                      onRestoreAllHiddenEvents();
                      setCalMenuOpen(false);
                    }}
                  >
                    <span>Show hidden events ({hiddenEventCount})</span>
                  </button>
                )}
                {feedCount > 0 && (
                  <button
                    type="button"
                    className="notes-snippet-item"
                    disabled={isSyncingFeeds}
                    onClick={() => {
                      onSyncAllFeeds();
                      setCalMenuOpen(false);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <IconRefresh size={13} /> {isSyncingFeeds ? 'Syncing…' : `Sync feeds (${feedCount})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className="notes-snippet-item"
                  onClick={() => {
                    onOpenCalendarSettings();
                    setCalMenuOpen(false);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <IconSliders size={13} /> {feedCount > 0 ? 'Manage feeds' : 'Link calendar feed'}
                  </span>
                </button>
                <div className="notes-menu-section">Files (.ics)</div>
                <button
                  type="button"
                  className="notes-snippet-item"
                  onClick={() => {
                    fileRef.current?.click();
                    setCalMenuOpen(false);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <IconUpload size={13} /> Import .ics file
                  </span>
                </button>
                <button
                  type="button"
                  className="notes-snippet-item"
                  onClick={() => {
                    handleIcsExport();
                    setCalMenuOpen(false);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <IconDownload size={13} /> Export .ics backup
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Optional compact Timekeeper Command Strip */}
      {showAssistants && agentBarOpen && (
        <div
          style={{
            padding: '0 clamp(16px, 3vw, 36px) 14px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <form onSubmit={handleAgentSubmit} style={{ display: 'flex', flex: 1, minWidth: 240, gap: 6 }}>
            <input
              type="text"
              autoFocus
              className="field-input"
              style={{ padding: '7px 11px', fontSize: 13 }}
              placeholder='Schedule something (e.g. "gym tomorrow 5pm")'
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={!agentPrompt.trim()}>
              Ask
            </button>
          </form>
        </div>
      )}

      {/* Mobile Compact 7-day strip */}
      <div
        className="show-mobile"
        style={{
          width: '100%',
          borderTop: '1px solid var(--rule-soft)',
          padding: '6px 8px',
          gap: 2,
        }}
      >
        {weekKeys.map((dk) => {
          const isSel = dk === anchorDate;
          const isToday = dk === today;
          const d = parseDateKey(dk);
          return (
            <button
              key={dk}
              type="button"
              className="cal-mobile-day-btn"
              onClick={() => onChangeAnchorDate(dk)}
              style={{
                padding: '6px 2px',
                textAlign: 'center',
                background: isSel ? 'var(--ink)' : 'transparent',
                color: isSel ? 'var(--paper)' : isToday ? 'var(--accent-ink)' : 'var(--ink)',
                fontFamily: 'var(--font-mono)',
                flex: 1,
                border: isToday && !isSel ? '1px solid var(--accent)' : '1px solid transparent',
              }}
            >
              <div style={{ fontSize: 9.5, opacity: 0.72 }}>{weekdayShort(d.getDay()).slice(0, 1)}</div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{d.getDate()}</div>
            </button>
          );
        })}
      </div>

      {/* Preview Auto-Plan Banner */}

      <div className="cal-shell">
        {/* Calendar Grid or Agenda */}
        <div key={`${mode}_${anchorDate}`} className="pane-enter" style={{ minWidth: 0, overflowX: 'auto' }}>
          {mode === 'agenda' ? (
            <div style={{ padding: '18px clamp(16px, 3vw, 32px) 48px' }}>
              {agendaDates.map((dk) => {
                const dayEvs = eventsOnDate(events, dk);
                const isToday = dk === today;
                return (
                  <div key={dk} style={{ marginBottom: 24 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'baseline',
                        paddingBottom: 6,
                        borderBottom: '1px solid var(--rule)',
                        marginBottom: 8,
                      }}
                    >
                      <span
                        className="font-display"
                        style={{
                          fontSize: 20,
                          color: isToday ? 'var(--accent-ink)' : 'var(--ink)',
                        }}
                      >
                        {formatDateShort(dk)}
                        {isToday ? ' · Today' : ''}
                      </span>
                      <button
                        type="button"
                        className="font-mono"
                        style={{ fontSize: 11, color: 'var(--ink-muted)' }}
                        onClick={() => onCreateEvent({ date: dk, startMin: 960, endMin: 1020 })}
                      >
                        + Add
                      </button>
                    </div>
                    {dayEvs.length === 0 ? (
                      <div style={{ fontSize: 13, color: 'var(--ink-faint)', padding: '6px 0' }}>
                        Nothing scheduled.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {dayEvs.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => onEditEvent(ev)}
                            className={eventClass(ev.category)}
                            style={{ padding: '9px 12px', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}
                          >
                            <div>
                              <span className="font-mono tabular" style={{ fontSize: 11, marginRight: 10 }}>
                                {formatMin(ev.startMin)}–{formatMin(ev.endMin)}
                              </span>
                              <span style={{ fontWeight: 600, fontSize: 14 }}>{ev.title}</span>
                            </div>
                            <span className="font-mono" style={{ fontSize: 10.5, opacity: 0.75 }}>
                              {ev.location || ev.category}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ minWidth: mode === 'week' ? 760 : 320 }}>
              {/* Column header row */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `58px repeat(${activeDates.length}, minmax(0, 1fr))`,
                  borderBottom: '1px solid var(--rule)',
                  position: 'sticky',
                  top: 0,
                  background: 'var(--paper)',
                  zIndex: 5,
                }}
              >
                <div style={{ borderRight: '1px solid var(--rule-soft)' }} />
                {activeDates.map((dk) => {
                  const d = parseDateKey(dk);
                  const isToday = dk === today;
                  return (
                    <button
                      key={dk}
                      type="button"
                      onClick={() => {
                        onChangeAnchorDate(dk);
                        if (mode === 'week') setMode('day');
                      }}
                      style={{
                        padding: '10px 8px',
                        borderRight: '1px solid var(--rule-soft)',
                        textAlign: 'left',
                        background: isToday ? 'var(--accent-wash)' : 'transparent',
                      }}
                    >
                      <div className="eyebrow" style={{ color: isToday ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
                        {weekdayShort(d.getDay())}
                      </div>
                      <div
                        className="font-display tabular"
                        style={{
                          fontSize: 22,
                          lineHeight: 1.1,
                          color: isToday ? 'var(--accent-ink)' : 'var(--ink)',
                        }}
                      >
                        {d.getDate()}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Time grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `58px repeat(${activeDates.length}, minmax(0, 1fr))`,
                  position: 'relative',
                }}
              >
                {/* Hour Labels */}
                <div style={{ borderRight: '1px solid var(--rule-soft)' }}>
                  {hours.map((h) => (
                    <div
                      key={h}
                      className="font-mono tabular"
                      style={{
                        height: HOUR_H,
                        padding: '2px 7px 0 0',
                        textAlign: 'right',
                        fontSize: 10.5,
                        color: 'var(--ink-faint)',
                        borderBottom: '1px solid var(--rule-soft)',
                      }}
                    >
                      {formatMin(h * 60, true)}
                    </div>
                  ))}
                </div>

                {/* Day Columns */}
                {activeDates.map((dk) => {
                  const dayEvs = eventsOnDate(events, dk);
                  const isToday = dk === today;
                  const nowTop = ((nowMin - START_HOUR * 60) / 60) * HOUR_H;
                  const showNowLine = isToday && nowMin >= START_HOUR * 60 && nowMin <= END_HOUR * 60;

                  return (
                    <div
                      key={dk}
                      style={{
                        position: 'relative',
                        borderRight: '1px solid var(--rule-soft)',
                        height: hours.length * HOUR_H,
                        background: isToday ? 'var(--today-col)' : 'transparent',
                      }}
                    >
                      {/* Clickable hour slots */}
                      {hours.map((h) => {
                        const slotKey = `${dk}_${h}`;
                        const isDragOver = dragOverSlot === slotKey;
                        return (
                          <div
                            key={h}
                            role="button"
                            tabIndex={0}
                            className={`cal-hour-slot${isDragOver ? ' drag-over' : ''}`}
                            aria-label={`Add block on ${dk} at ${formatMin(h * 60)}`}
                            onClick={() => onCreateEvent({ date: dk, startMin: h * 60, endMin: h * 60 + 60 })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onCreateEvent({ date: dk, startMin: h * 60, endMin: h * 60 + 60 });
                              }
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (dragOverSlot !== slotKey) setDragOverSlot(slotKey);
                            }}
                            onDragLeave={() => setDragOverSlot((prev) => (prev === slotKey ? null : prev))}
                            onDrop={(e) => handleSlotDrop(e, dk, h)}
                            style={{
                              height: HOUR_H,
                              borderBottom: '1px solid var(--rule-soft)',
                              cursor: 'crosshair',
                            }}
                            title={`Add block at ${formatMin(h * 60)}`}
                          />
                        );
                      })}

                      {/* Ghost Time-Blocks ("What Could Fit" dotted suggestions) */}
                      {ghostBlocksEnabled &&
                        onAcceptGhostBlock &&
                        ghostBlocks
                          .filter((g) => g.date === dk && g.endMin > START_HOUR * 60 && g.startMin < END_HOUR * 60)
                          .map((g) => {
                            const clampedStart = Math.max(START_HOUR * 60, g.startMin);
                            const clampedEnd = Math.min(END_HOUR * 60, g.endMin);
                            const top = ((clampedStart - START_HOUR * 60) / 60) * HOUR_H;
                            const height = Math.max(26, ((clampedEnd - clampedStart) / 60) * HOUR_H - 2);
                            return (
                              <button
                                key={g.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onAcceptGhostBlock(g);
                                }}
                                title={`Click to schedule "${g.title}" (${g.reason})`}
                                style={{
                                  position: 'absolute',
                                  top,
                                  left: 3,
                                  right: 3,
                                  height,
                                  border: '1.5px dashed var(--accent)',
                                  borderRadius: 6,
                                  background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
                                  color: 'var(--accent-ink)',
                                  padding: '3px 6px',
                                  fontSize: 10.5,
                                  textAlign: 'left',
                                  overflow: 'hidden',
                                  zIndex: 2,
                                  cursor: 'pointer',
                                  opacity: 0.88,
                                }}
                              >
                                <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  + {g.title}
                                </div>
                                {height >= 38 && (
                                  <div className="font-mono" style={{ fontSize: 9.5, opacity: 0.8 }}>
                                    {g.reason} · {g.estMinutes}m
                                  </div>
                                )}
                              </button>
                            );
                          })}

                      {/* Scheduled Events */}
                      {layoutOverlappingEvents(
                        dayEvs.filter((ev) => ev.endMin > START_HOUR * 60 && ev.startMin < END_HOUR * 60)
                      ).map(({ event: ev, col, totalCols }) => {
                        const clampedStart = Math.max(START_HOUR * 60, ev.startMin);
                        const clampedEnd = Math.min(END_HOUR * 60, Math.max(clampedStart + 25, ev.endMin));
                        const top = ((clampedStart - START_HOUR * 60) / 60) * HOUR_H;
                        const height = Math.max(26, ((clampedEnd - clampedStart) / 60) * HOUR_H - 2);
                        const isCompact = height < 42;
                        const isNarrow = mode === 'week' && totalCols >= 2;
                        const widthPct = 100 / totalCols;
                        const leftPct = col * widthPct;
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            draggable
                            onDragStart={() => setDragEventId(ev.id)}
                            onDragEnd={() => {
                              setDragEventId(null);
                              setDragOverSlot(null);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditEvent(ev);
                            }}
                            title={`${ev.title} (${formatMin(ev.startMin)}–${formatMin(ev.endMin)}${ev.location ? ` · ${ev.location}` : ''})`}
                            className={eventClass(ev.category)}
                            style={{
                              position: 'absolute',
                              top,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              height,
                              padding: isCompact || isNarrow ? '2px 5px' : '4px 7px',
                              overflow: 'hidden',
                              zIndex: 3,
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'flex-start',
                              textAlign: 'left',
                            }}
                          >
                            <div
                              style={{
                                fontSize: isNarrow ? 10 : isCompact ? 11 : 12,
                                fontWeight: 600,
                                lineHeight: 1.18,
                                whiteSpace: mode === 'day' && !isCompact ? 'normal' : 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                display: mode === 'day' && !isCompact ? '-webkit-box' : 'block',
                                WebkitLineClamp: mode === 'day' && !isCompact ? 2 : undefined,
                                WebkitBoxOrient: 'vertical',
                              }}
                            >
                              {ev.title}
                            </div>
                            {!isCompact && !isNarrow && (
                              <div className="font-mono tabular" style={{ fontSize: 10, opacity: 0.78, marginTop: 1 }}>
                                {formatMinShort(ev.startMin)}–{formatMinShort(ev.endMin)}
                                {ev.location && mode === 'day' ? ` · ${ev.location}` : ''}
                              </div>
                            )}
                          </button>
                        );
                      })}

                      {/* Current Time Hairline */}
                      {showNowLine && (
                        <div
                          style={{
                            position: 'absolute',
                            top: nowTop,
                            left: 0,
                            right: 0,
                            height: 2,
                            background: 'var(--accent)',
                            zIndex: 6,
                            pointerEvents: 'none',
                          }}
                        >
                          <span
                            style={{
                              position: 'absolute',
                              left: -4,
                              top: -3,
                              width: 8,
                              height: 8,
                              background: 'var(--accent)',
                              borderRadius: '999px',
                            }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Side Panel: Open Gaps + Drag-to-Calendar Task Backlog */}
        <aside className="cal-side">
          <div className="eyebrow" style={{ color: 'var(--ink)', paddingBottom: 8, borderBottom: '1px solid var(--rule)' }}>
            Open Gaps · {formatDateShort(anchorDate)}
          </div>
          <div style={{ marginTop: 10, marginBottom: 24, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {openGaps.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>No open windows left.</div>
            ) : (
              openGaps.map((g, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() =>
                    onCreateEvent({
                      date: anchorDate,
                      startMin: g.startMin,
                      endMin: Math.min(g.endMin, g.startMin + 60),
                      category: 'free',
                      title: 'Free time · Unscheduled',
                    })
                  }
                  style={{
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--paper-card)',
                    boxShadow: 'var(--shadow-soft)',
                    padding: '9px 11px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12.5,
                    transition: 'transform 260ms var(--ease-lux)',
                  }}
                >
                  <span className="font-mono tabular">
                    {formatMinShort(g.startMin)}–{formatMinShort(g.endMin)}
                  </span>
                  <span style={{ color: 'var(--accent-ink)', fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                    {formatDuration(g.durationMin)}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="eyebrow" style={{ color: 'var(--ink)', paddingBottom: 8, borderBottom: '1px solid var(--rule)' }}>
            Drag Tasks Onto Grid
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 6, marginBottom: 10 }}>
            Pull any assignment into an hour slot, or tap to block it on {formatDateShort(anchorDate)}.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {unscheduledTasks.map((t) => (
              <div
                key={t.id}
                draggable
                onDragStart={() => setDragTaskId(t.id)}
                onDragEnd={() => {
                  setDragTaskId(null);
                  setDragOverSlot(null);
                }}
                style={{
                  borderRadius: 'var(--radius-sm)',
                  padding: '10px 12px',
                  background: 'var(--paper-card)',
                  boxShadow: 'var(--shadow-soft)',
                  cursor: 'grab',
                  transition: 'transform 260ms var(--ease-lux)',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.3 }}>{t.title}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 5 }}>
                  <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    {courseCode(t.courseId) || 'Task'} · {t.estMinutes}m
                  </span>
                  <button
                    type="button"
                    className="font-mono"
                    style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}
                    onClick={() => {
                      const gap = openGaps.find((g) => g.durationMin >= Math.min(45, t.estMinutes)) || openGaps[0];
                      onDropTask(t.id, anchorDate, gap ? gap.startMin : 960);
                    }}
                  >
                    + Place
                  </button>
                </div>
              </div>
            ))}
          </div>

        </aside>
      </div>
    </div>
  );
};
