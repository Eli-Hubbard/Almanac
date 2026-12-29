import React, { useEffect, useRef, useState } from 'react';
import {
  AgentId,
  CalendarEvent,
  ClassFile,
  Course,
  EmailMessage,
  NoteItem,
  SchedulePreferences,
  TaskItem,
  ViewId,
} from '../types';
import {
  diffDays,
  formatDateHeading,
  formatDuration,
  formatMin,
  formatRelativeDay,
  nowMinutes,
  todayKey,
} from '../lib/date';
import { eventsOnDate, findOpenGaps, totalOpenMinutes } from '../agents/calendarAgent';
import { plural } from '../lib/utils';
import { IconArrowRight, IconCheck, IconCheckAnimated, IconDownload, IconPlus } from './Icons';

interface DeskViewProps {
  studentName: string;
  termLabel: string;
  courses: Course[];
  events: CalendarEvent[];
  emails: EmailMessage[];
  tasks: TaskItem[];
  notes: NoteItem[];
  files: ClassFile[];
  prefs: SchedulePreferences;
  completingIds: Set<string>;
  showAssistants: boolean;
  onNavigate: (view: ViewId, openAttachments?: boolean) => void;
  onOpenEmail: (emailId: string, openComposer?: boolean) => void;
  onArchiveEmail: (emailId: string) => void;
  onToggleTask: (taskId: string) => void;
  onQuickAddTask: (text: string) => void;
  onScheduleTask: (task: TaskItem) => void;
  onPeekTask: (taskId: string) => void;
  onPeekEvent: (eventId: string) => void;
  onOpenEventModal: (preset?: Partial<CalendarEvent>) => void;
  onOpenNote: (noteId: string) => void;
  onDownloadFile: (file: ClassFile) => void;
  onOpenAgent: (agent: AgentId, prompt?: string) => void;
  onOpenPlanDay: (dateKey?: string) => void;
  ledgerClosedToday?: boolean;
  ledgerMinutesToday?: number;
  ledgerCardsToday?: number;
  ledgerDueTomorrow?: number;
  ledgerReminderTime?: string;
  ledgerReminderEnabled?: boolean;
  onLogDailyLedger?: (reflection: string) => void;
  onUpdateLedgerReminder?: (time: string, enabled: boolean) => void;
  onOpenLedger?: () => void;
  triageCount?: number;
  onOpenTriage?: () => void;
  onOpenWeeklyReceipt?: () => void;
  onOpenRehearsal?: () => void;
  onOpenQuickCapture?: () => void;
  undoCount?: number;
  onUndo?: () => void;
}

export const DeskView: React.FC<DeskViewProps> = ({
  courses,
  events,
  emails,
  tasks,
  notes,
  files,
  prefs,
  completingIds,
  showAssistants,
  onNavigate,
  onOpenEmail,
  onArchiveEmail,
  onToggleTask,
  onQuickAddTask,
  onScheduleTask,
  onPeekTask,
  onPeekEvent,
  onOpenEventModal,
  onOpenNote,
  onDownloadFile,
  onOpenAgent,
  onOpenPlanDay,
  ledgerClosedToday = true,
  ledgerMinutesToday = 0,
  ledgerCardsToday = 0,
  ledgerDueTomorrow = 0,
  ledgerReminderTime = '20:00',
  ledgerReminderEnabled = true,
  onLogDailyLedger,
  onUpdateLedgerReminder,
  onOpenLedger,
  triageCount = 0,
  onOpenTriage,
  onOpenWeeklyReceipt,
  onOpenRehearsal,
  onOpenQuickCapture,
  undoCount = 0,
  onUndo,
}) => {
  const [whatsNewDismissed, setWhatsNewDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('almanac_whats_new_v2') === '1';
    } catch {
      return true;
    }
  });
  const [quickTask, setQuickTask] = useState('');
  const [ledgerDraft, setLedgerDraft] = useState('');
  const [sealedReceipt, setSealedReceipt] = useState<{ minutes: number; cards: number } | null>(null);
  const receiptTimerRef = useRef<number | null>(null);
  const today = todayKey();
  const nowMin = nowMinutes();
  const nextBestTask = tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const da = a.dueDate ? diffDays(today, a.dueDate) : 99;
      const db = b.dueDate ? diffDays(today, b.dueDate) : 99;
      return da - db;
    })[0];

  useEffect(() => {
    return () => {
      if (receiptTimerRef.current !== null) {
        window.clearTimeout(receiptTimerRef.current);
      }
    };
  }, []);

  const handleCloseDesk = () => {
    setSealedReceipt({ minutes: ledgerMinutesToday, cards: ledgerCardsToday });
    if (receiptTimerRef.current !== null) {
      window.clearTimeout(receiptTimerRef.current);
    }
    receiptTimerRef.current = window.setTimeout(() => {
      setSealedReceipt(null);
      receiptTimerRef.current = null;
    }, 2600);
    onLogDailyLedger?.(ledgerDraft.trim());
    setLedgerDraft('');
  };

  const courseById = (id?: string) => courses.find((c) => c.id === id);

  const replyEmails = emails
    .filter((e) => !e.done && e.needsReply)
    .sort((a, b) => (b.urgencyScore ?? 0) - (a.urgencyScore ?? 0));

  const openTasks = tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const ad = a.dueDate ? diffDays(today, a.dueDate) : 999;
      const bd = b.dueDate ? diffDays(today, b.dueDate) : 999;
      if (ad !== bd) return ad - bd;
      const pw = { high: 0, normal: 1, low: 2 };
      return pw[a.priority] - pw[b.priority];
    });

  const dueSoonTasks = openTasks.filter((t) => !t.dueDate || diffDays(today, t.dueDate) <= 3).slice(0, 6);
  const dueTodayCount = openTasks.filter((t) => t.dueDate && diffDays(today, t.dueDate) <= 0).length;

  const todayEvents = eventsOnDate(events, today);
  const gaps = findOpenGaps(events, today, prefs, { respectCurrentTime: true, minGapMin: 30 });
  const openMinToday = totalOpenMinutes(events, today, prefs, true);

  // Merge today's events & notable open gaps chronologically
  type TimelineItem =
    | { kind: 'event'; event: CalendarEvent; sortMin: number }
    | { kind: 'gap'; startMin: number; endMin: number; durationMin: number; sortMin: number };

  const timelineItems: TimelineItem[] = [
    ...todayEvents.map((event) => ({ kind: 'event' as const, event, sortMin: event.startMin })),
    ...gaps
      .filter((g) => g.durationMin >= 45)
      .slice(0, 3)
      .map((g) => ({
        kind: 'gap' as const,
        startMin: g.startMin,
        endMin: g.endMin,
        durationMin: g.durationMin,
        sortMin: g.startMin,
      })),
  ].sort((a, b) => a.sortMin - b.sortMin);

  const recentNotes = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 2);
  const recentNoteTitles = new Set(recentNotes.map((n) => n.title.toLowerCase().replace(/\.(md|markdown|txt)$/i, '')));
  const pinnedFiles = files
    .filter((f) => f.pinned && !recentNoteTitles.has(f.name.toLowerCase().replace(/\.(md|markdown|txt)$/i, '')))
    .slice(0, 3);
  const dueTodayMin = openTasks
    .filter((t) => t.dueDate && diffDays(today, t.dueDate) <= 0)
    .reduce((sum, t) => sum + t.estMinutes, 0);
  const capacityRatio = openMinToday > 0 ? Math.min(100, Math.round((dueTodayMin / openMinToday) * 100)) : dueTodayMin > 0 ? 100 : 0;
  const isTight = dueTodayMin > openMinToday && dueTodayMin > 0;

  const headlineSummary = [
    replyEmails.length === 0
      ? 'No emails waiting on you.'
      : `${plural(replyEmails.length, 'email')} waiting for a reply.`,
    dueTodayCount > 0 ? `${plural(dueTodayCount, 'task')} due today.` : `${plural(openTasks.length, 'task')} on your list.`,
    openMinToday > 0 ? `${formatDuration(openMinToday)} open today.` : 'Calendar is packed.',
  ].join(' ');

  const handleTaskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTask.trim()) return;
    onQuickAddTask(quickTask.trim());
    setQuickTask('');
  };

  return (
    <div className="page-pad view-enter">
      {/* Masthead */}
      <header className="desk-masthead">
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Desk · Today
          </div>
          <h1 className="display-lg">{formatDateHeading(today)}</h1>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'flex-start' }}>
          <p style={{ fontSize: 15.5, color: 'var(--ink-muted)', maxWidth: '46ch', lineHeight: 1.5 }}>
            {headlineSummary}
          </p>
          {nextBestTask && (
            <button
              type="button"
              className="font-mono"
              style={{ fontSize: 11.5, color: 'var(--accent-ink)', textAlign: 'left', textDecoration: 'underline', textUnderlineOffset: 3 }}
              onClick={() => onPeekTask(nextBestTask.id)}
            >
              Next up: {nextBestTask.title} ({nextBestTask.dueDate ? formatRelativeDay(nextBestTask.dueDate) : `${nextBestTask.estMinutes}m`})
            </button>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenPlanDay(today)}
            >
              Plan my day
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenEventModal({ date: today })}>
              <IconPlus size={13} />
              New event
            </button>
            {showAssistants && (
              <button type="button" className="btn btn-soft btn-sm" onClick={() => onOpenAgent('inbox')}>
                Ask Postmaster
              </button>
            )}
            {onOpenTriage && triageCount > 0 && (
              <button type="button" className="btn btn-soft btn-sm" onClick={onOpenTriage}>
                Morning triage ({triageCount})
              </button>
            )}
            {onOpenRehearsal && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenRehearsal}>
                Rehearsal
              </button>
            )}
            {onOpenWeeklyReceipt && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenWeeklyReceipt}>
                Weekly receipt
              </button>
            )}
            {onOpenQuickCapture && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenQuickCapture} title="Quick capture anywhere (⌘J)">
                + Capture <span className="kbd" style={{ marginLeft: 4 }}>⌘J</span>
              </button>
            )}
            {onUndo && undoCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onUndo} title="Undo last action (⌘Z)">
                Undo ({undoCount})
              </button>
            )}
          </div>
          {!whatsNewDismissed && (
            <div
              style={{
                width: '100%',
                maxWidth: 460,
                padding: '10px 12px',
                borderTop: '1px solid var(--rule-soft)',
                borderBottom: '1px solid var(--rule-soft)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                fontSize: 12,
                color: 'var(--ink-muted)',
              }}
            >
              <span>
                <strong style={{ color: 'var(--ink)' }}>New:</strong>{' '}
                <code>⌘J</code> Capture, <strong>Ghost blocks</strong> on Calendar, <strong>Margin notes</strong> in Vault, and Library <strong>Sky/Audio</strong> + <strong>Room</strong> codes.
              </span>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => {
                  setWhatsNewDismissed(true);
                  try {
                    window.localStorage.setItem('almanac_whats_new_v2', '1');
                  } catch {
                    // ignore
                  }
                }}
              >
                Got it
              </button>
            </div>
          )}
          {dueTodayMin > 0 && (
            <div style={{ width: '100%', maxWidth: 320, marginTop: 2 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, marginBottom: 4 }} className="font-mono">
                <span style={{ color: isTight ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
                  {formatDuration(dueTodayMin)} due today
                </span>
                <span style={{ color: 'var(--ink-faint)' }}>
                  {formatDuration(openMinToday)} open
                </span>
              </div>
              <div style={{ height: 4, borderRadius: 999, background: 'var(--paper-deep)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${capacityRatio}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: isTight ? 'var(--accent)' : 'var(--ink)',
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Asymmetric Two-Column Editorial Grid */}
      <div className="desk-grid">
        {/* LEFT: Inbox Digest + Priority Tasks */}
        <section className="desk-col-left">
          {/* Inbox needing reply */}
          <div style={{ marginBottom: 38 }}>
            <div className="section-label">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {replyEmails.length > 0 && <span className="dot-accent" />}
                <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                  Inbox · Needs Reply
                </span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {replyEmails.length}
                </span>
              </div>
              <button
                type="button"
                className="font-mono"
                style={{ fontSize: 11, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => onNavigate('inbox')}
              >
                Open inbox <IconArrowRight size={12} />
              </button>
            </div>

            {replyEmails.length === 0 ? (
              <div style={{ padding: '22px 0', color: 'var(--ink-muted)', fontSize: 14 }}>
                Nothing waiting on a reply. Check class updates whenever you have a minute.
              </div>
            ) : (
              <div>
                {replyEmails.slice(0, 3).map((em) => {
                  const course = courseById(em.courseId);
                  return (
                    <article key={em.id} className="ledger-row" style={{ flexDirection: 'column', gap: 6 }}>
                      <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span style={{ fontWeight: 600, fontSize: 14.5 }}>{em.from}</span>
                          {course && <span className="tag">{course.code}</span>}
                        </div>
                        <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}>
                          {em.detectedDue ? `BY ${formatRelativeDay(em.detectedDue).toUpperCase()}` : 'REPLY'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenEmail(em.id)}
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontSize: 18,
                          lineHeight: 1.25,
                          letterSpacing: '-0.01em',
                          minWidth: 0,
                          overflowWrap: 'anywhere',
                          wordBreak: 'break-word',
                        }}
                      >
                        {em.subject}
                      </button>

                      <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', lineHeight: 1.48, maxWidth: '62ch' }}>
                        {em.summary}
                      </p>

                      <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-xs btn-primary" onClick={() => onOpenEmail(em.id, true)}>
                          Reply
                        </button>
                        <button type="button" className="btn btn-xs btn-soft" onClick={() => onArchiveEmail(em.id)}>
                          Done
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Priority Tasks */}
          <div>
            <div className="section-label">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                  Tasks · Next 72 Hours
                </span>
                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {openTasks.length} open
                </span>
              </div>
              <button
                type="button"
                className="font-mono"
                style={{ fontSize: 11, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => onNavigate('tasks')}
              >
                All tasks <IconArrowRight size={12} />
              </button>
            </div>

            <form
              onSubmit={handleTaskSubmit}
              style={{
                display: 'flex',
                gap: 8,
                padding: '12px 0',
                borderBottom: '1px solid var(--rule-soft)',
              }}
            >
              <input
                type="text"
                className="field-input"
                style={{ border: 'none', background: 'transparent', padding: '4px 0', fontSize: 14 }}
                placeholder='Add task (e.g. "Bio summary thu 45m !high")'
                value={quickTask}
                onChange={(e) => setQuickTask(e.target.value)}
              />
              <button type="submit" className="btn btn-xs" disabled={!quickTask.trim()}>
                Add
              </button>
            </form>

            {dueSoonTasks.length === 0 ? (
              <div style={{ padding: '22px 0', color: 'var(--ink-muted)', fontSize: 14 }}>
                Clear for the next three days. Enjoy the breathing room.
              </div>
            ) : (
              <div>
                {dueSoonTasks.map((task) => {
                  const course = courseById(task.courseId);
                  const days = task.dueDate ? diffDays(today, task.dueDate) : null;
                  const urgent = days !== null && days <= 0;
                  const isCompleting = completingIds.has(task.id);
                  return (
                    <div
                      key={task.id}
                      className={`ledger-row ${isCompleting ? 'task-completing' : ''}`}
                      style={{ alignItems: 'center' }}
                    >
                      <button
                        type="button"
                        className={`check-box ${isCompleting ? 'checked' : ''}`}
                        onClick={() => onToggleTask(task.id)}
                        aria-label={`Mark "${task.title}" complete`}
                      >
                        {isCompleting && <IconCheckAnimated size={12} />}
                      </button>
                      <button type="button" style={{ flex: 1, minWidth: 0 }} onClick={() => onPeekTask(task.id)}>
                        <div style={{ fontSize: 14.5, fontWeight: 500, lineHeight: 1.35 }}>
                          <span className={`task-title-wrap ${isCompleting ? 'done' : ''}`}>
                            {task.title}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 }}>
                          {course && <span className="tag">{course.code}</span>}
                          <span
                            className="font-mono"
                            style={{
                              fontSize: 11,
                              color: urgent ? 'var(--accent-ink)' : 'var(--ink-muted)',
                              fontWeight: urgent ? 600 : 400,
                            }}
                          >
                            {formatRelativeDay(task.dueDate)}
                          </span>
                          <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                            {task.estMinutes}m
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="btn btn-xs btn-soft hide-mobile"
                        onClick={() => onScheduleTask(task)}
                        title="Find an open time block for this task"
                      >
                        Block time
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT: Today's Schedule Sheet + Notes & Files */}
        <section className="desk-col-right">
          <div style={{ marginBottom: 34 }}>
            <div className="section-label">
              <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                Schedule · Day Sheet
              </span>
              <button
                type="button"
                className="font-mono"
                style={{ fontSize: 11, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => onNavigate('calendar')}
              >
                Full calendar <IconArrowRight size={12} />
              </button>
            </div>

            {timelineItems.length === 0 ? (
              <div style={{ padding: '22px 0', color: 'var(--ink-muted)', fontSize: 14 }}>
                Nothing on the calendar today. Add a class, club, or rest block.
              </div>
            ) : (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {timelineItems.map((item, idx) => {
                  if (item.kind === 'gap') {
                    return (
                      <button
                        key={`gap_${idx}`}
                        type="button"
                        onClick={() =>
                          onOpenEventModal({
                            date: today,
                            startMin: item.startMin,
                            endMin: Math.min(item.endMin, item.startMin + 60),
                            category: 'study',
                          })
                        }
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '68px 1fr',
                          gap: 12,
                          alignItems: 'center',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--paper-tint)',
                          color: 'var(--ink-muted)',
                          transition: 'background-color 280ms var(--ease-lux)',
                        }}
                      >
                        <span className="font-mono tabular" style={{ fontSize: 11 }}>
                          {formatMin(item.startMin, false)}
                        </span>
                        <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 13 }}>
                          <span style={{ fontFamily: 'var(--font-display)', fontStyle: 'italic' }}>
                            Open · {formatDuration(item.durationMin)}
                          </span>
                          <span style={{ fontSize: 11.5, color: 'var(--accent-ink)', fontWeight: 500 }}>
                            + Fill
                          </span>
                        </span>
                      </button>
                    );
                  }

                  const ev = item.event;
                  const isPast = ev.endMin < nowMin;
                  const isNow = ev.startMin <= nowMin && nowMin < ev.endMin;
                  const cls =
                    ev.category === 'class'
                      ? 'ev-class'
                      : ev.category === 'extracurricular'
                      ? 'ev-extracurricular'
                      : ev.category === 'study'
                      ? 'ev-study'
                      : ev.category === 'free'
                      ? 'ev-free'
                      : ev.category === 'exam'
                      ? 'ev-exam'
                      : 'ev-personal';

                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onPeekEvent(ev.id)}
                      className={cls}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '68px minmax(0, 1fr)',
                        gap: 12,
                        alignItems: 'start',
                        padding: '10px 12px',
                        opacity: isPast ? 0.56 : 1,
                        position: 'relative',
                      }}
                    >
                      <span className="font-mono tabular" style={{ fontSize: 11.5, paddingTop: 2 }}>
                        {formatMin(ev.startMin, false)}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, fontSize: 13.5, lineHeight: 1.25 }}>
                            {ev.title}
                          </span>
                          {isNow && <span className="tag tag-solid-accent">NOW</span>}
                        </div>
                        <div
                          className="font-mono"
                          style={{
                            fontSize: 10.5,
                            marginTop: 3,
                            opacity: ev.category === 'exam' ? 0.85 : 0.72,
                          }}
                        >
                          {formatMin(ev.startMin)}–{formatMin(ev.endMin)}
                          {ev.location ? ` · ${ev.location}` : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 14, fontSize: 10.5 }} className="font-mono">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--ink-muted)' }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--paper-tint)', borderLeft: '3px solid var(--ink)', display: 'inline-block' }} />
                Class
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--ink-muted)' }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: 'var(--paper-card)', backgroundImage: 'repeating-linear-gradient(-45deg, var(--hatch-ink), var(--hatch-ink) 2px, transparent 2px, transparent 5px)', borderLeft: '2.5px solid var(--ink-muted)', boxShadow: 'inset 0 0 0 1px var(--rule-soft)', display: 'inline-block' }} />
                Club/Sport
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--ink-muted)' }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--accent-wash)', borderLeft: '3px solid var(--accent)', display: 'inline-block' }} />
                Study
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--ink-muted)' }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, border: '1px dashed var(--rule-strong)', display: 'inline-block' }} />
                Free
              </span>
            </div>
          </div>

          {/* Daily Desk Ledger Check-in (shows brief waxed-ink receipt, then hides until tomorrow) */}
          {sealedReceipt ? (
            <div
              role="status"
              aria-live="polite"
              style={{
                marginBottom: 24,
                padding: '12px 0',
                borderTop: '1px solid var(--rule-soft)',
                borderBottom: '1px solid var(--rule-soft)',
                background: 'transparent',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                animation: 'fadeIn 220ms var(--ease-lux) both',
              }}
            >
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  background: 'var(--accent-wash)',
                  color: 'var(--accent-ink)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <IconCheck size={11} />
              </span>
              <span className="font-mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                Desk closed · {sealedReceipt.minutes}m focused · {sealedReceipt.cards} cards — see you tomorrow
              </span>
            </div>
          ) : (
            !ledgerClosedToday && onLogDailyLedger && (
              <div
                style={{
                  marginBottom: 24,
                  padding: '14px 0',
                  borderTop: '1px solid var(--rule-soft)',
                  borderBottom: '1px solid var(--rule-soft)',
                  background: 'transparent',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>
                    Desk Ledger · Daily Check-in
                  </span>
                  {onOpenLedger && (
                    <button
                      type="button"
                      className="font-mono"
                      style={{ fontSize: 10.5, color: 'var(--ink-muted)', textDecoration: 'underline', textUnderlineOffset: 2 }}
                      onClick={onOpenLedger}
                    >
                      Open full ledger
                    </button>
                  )}
                </div>

                <div className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {ledgerMinutesToday}m focused · {ledgerCardsToday} cards · {ledgerDueTomorrow} due tomorrow
                </div>

                <input
                  className="field-input"
                  style={{ fontSize: 13 }}
                  placeholder="One line: what you finished or want to recall…"
                  value={ledgerDraft}
                  onChange={(e) => setLedgerDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCloseDesk();
                    }
                  }}
                />

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {onUpdateLedgerReminder ? (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      <input
                        type="checkbox"
                        checked={ledgerReminderEnabled}
                        onChange={(e) => onUpdateLedgerReminder(ledgerReminderTime, e.target.checked)}
                      />
                      <span className="font-mono" style={{ fontSize: 10.5 }}>Remind</span>
                      <input
                        type="time"
                        aria-label="Daily Desk Ledger reminder time"
                        className="field-input"
                        style={{ width: 'auto', padding: '2px 6px', fontSize: 11 }}
                        value={ledgerReminderTime}
                        disabled={!ledgerReminderEnabled}
                        onChange={(e) => onUpdateLedgerReminder(e.target.value, ledgerReminderEnabled)}
                      />
                    </label>
                  ) : (
                    <span />
                  )}

                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={handleCloseDesk}
                  >
                    Log &amp; close desk
                  </button>
                </div>
              </div>
            )
          )}

          {/* Pinned Class Downloads */}
          <div style={{ marginBottom: 30 }}>
            <div className="section-label">
              <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                Class Downloads · Pinned
              </span>
              <button
                type="button"
                className="font-mono"
                style={{ fontSize: 11, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => onNavigate('notes', true)}
              >
                Attachments <IconArrowRight size={12} />
              </button>
            </div>
            <div>
              {pinnedFiles.map((f) => {
                const c = courseById(f.courseId);
                return (
                  <div key={f.id} className="ledger-row" style={{ alignItems: 'center' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f.name}
                      </div>
                      <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {c ? c.code : 'General'} · {f.kind.replace('_', ' ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-soft"
                      onClick={() => onDownloadFile(f)}
                      aria-label={`Download ${f.name}`}
                    >
                      <IconDownload size={12} />
                      Save
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recent Notes */}
          <div>
            <div className="section-label">
              <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                Notes · Recent
              </span>
              <button
                type="button"
                className="font-mono"
                style={{ fontSize: 11, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => onNavigate('notes')}
              >
                All notes <IconArrowRight size={12} />
              </button>
            </div>
            <div>
              {recentNotes.map((n) => {
                const c = courseById(n.courseId);
                return (
                  <button
                    key={n.id}
                    type="button"
                    className="ledger-row"
                    style={{ width: '100%', flexDirection: 'column', gap: 3 }}
                    onClick={() => onOpenNote(n.id)}
                  >
                    <span className="font-display" style={{ fontSize: 17, fontWeight: 500 }}>
                      {n.title}
                    </span>
                    <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      {c ? c.code : 'General'} · {n.tags.slice(0, 2).join(', ') || 'note'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Subtle Sprint Marker */}
          <div style={{ marginTop: 26, paddingTop: 14, borderTop: '1px solid var(--rule-soft)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }} className="font-mono">
            <span style={{ color: 'var(--ink-muted)' }}>
              {tasks.filter((t) => t.status === 'done').length} of {tasks.length} tasks done
            </span>
            <span style={{ color: 'var(--ink)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <IconCheck size={12} />
              {openMinToday >= prefs.dailyFreeTargetMin ? 'Free time looks good' : 'Tight day — protect rest'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
