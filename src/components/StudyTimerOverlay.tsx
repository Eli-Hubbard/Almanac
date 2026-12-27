import React, { useEffect, useMemo, useState } from 'react';
import { CalendarEvent, Course, TaskItem } from '../types';
import { formatDuration, formatMin, formatRelativeDay, nowMinutes, todayKey } from '../lib/date';
import {
  IconCheck,
  IconCheckAnimated,
  IconMinimize,
  IconPause,
  IconPlay,
  IconX,
} from './Icons';

export interface ActiveStudySession {
  taskId?: string;
  taskTitle: string;
  secondsLeft: number;
  totalSeconds: number;
  running: boolean;
  phase?: 'focus' | 'break';
  breakMinutes?: number;
}

interface StudyTimerOverlayProps {
  mode: 'setup' | 'active';
  session: ActiveStudySession | null;
  tasks: TaskItem[];
  courses: Course[];
  events: CalendarEvent[];
  inLibrary: boolean;
  onStartSession: (title: string, workMin: number, breakMin: number, taskId?: string) => void;
  onAttachTask: (taskId?: string, title?: string) => void;
  onToggleRun: () => void;
  onAddMinutes: (minutes: number) => void;
  onCompleteTask: (taskId: string) => void;
  onToggleSubtask: (task: TaskItem, subtaskId: string) => void;
  onMinimize: () => void;
  onClose: () => void;
}

type PresetId = '25' | '45' | '50' | 'next';

const BASE_PRESETS: Record<'25' | '45' | '50', { work: number; rest: number; label: string }> = {
  '25': { work: 25, rest: 5, label: '25 / 5m' },
  '45': { work: 45, rest: 10, label: '45 / 10m' },
  '50': { work: 50, rest: 10, label: '50 / 10m' },
};

export const StudyTimerOverlay: React.FC<StudyTimerOverlayProps> = ({
  mode,
  session,
  tasks,
  courses,
  events,
  inLibrary,
  onStartSession,
  onAttachTask,
  onToggleRun,
  onAddMinutes,
  onCompleteTask,
  onToggleSubtask,
  onMinimize,
  onClose,
}) => {
  const [preset, setPreset] = useState<PresetId>('25');
  const [pickedTaskId, setPickedTaskId] = useState('');

  const openTasks = useMemo(() => tasks.filter((t) => t.status !== 'done'), [tasks]);
  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code;

  // Smart preset: "Until next class" based on today's remaining calendar blocks
  const nextEventInfo = useMemo(() => {
    const today = todayKey();
    const now = nowMinutes();
    const upcoming = events
      .filter((e) => e.date === today && e.startMin > now + 12)
      .sort((a, b) => a.startMin - b.startMin)[0];
    if (!upcoming) return null;
    const rawMin = upcoming.startMin - now - 5; // 5m walking/prep buffer
    if (rawMin < 10 || rawMin > 180) return null;
    return {
      title: upcoming.title,
      startMin: upcoming.startMin,
      studyMin: Math.round(rawMin / 5) * 5 || 15,
    };
  }, [events]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (mode === 'active') onMinimize();
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onMinimize, onClose]);

  const activeWorkMin =
    preset === 'next' && nextEventInfo
      ? nextEventInfo.studyMin
      : BASE_PRESETS[preset === 'next' ? '25' : preset].work;
  const activeRestMin =
    preset === 'next' ? 5 : BASE_PRESETS[preset].rest;

  const activeTask = useMemo(() => {
    const tid = mode === 'active' ? session?.taskId : pickedTaskId;
    return tid ? tasks.find((t) => t.id === tid) ?? null : null;
  }, [mode, session?.taskId, pickedTaskId, tasks]);

  const handleLaunch = () => {
    const picked = openTasks.find((t) => t.id === pickedTaskId);
    onStartSession(
      picked ? picked.title : 'Library study',
      activeWorkMin,
      activeRestMin,
      picked?.id
    );
  };

  // Ring progress calculation for active countdown
  const ringR = 112;
  const ringC = 2 * Math.PI * ringR;
  const totalSec =
    mode === 'active' && session
      ? Math.max(1, session.totalSeconds || session.secondsLeft || 1)
      : activeWorkMin * 60;
  const leftSec =
    mode === 'active' && session ? Math.max(0, session.secondsLeft) : activeWorkMin * 60;
  const ratio = Math.min(1, Math.max(0, leftSec / totalSec));
  const dashOffset = ringC * (1 - ratio);

  const mins = Math.floor(leftSec / 60);
  const secs = leftSec % 60;
  const clockStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const eyebrowText =
    mode === 'setup'
      ? inLibrary
        ? 'Seated at study desk'
        : 'Study session'
      : !session?.running
        ? 'Paused'
        : session.phase === 'break'
          ? 'Break time'
          : 'Focusing';

  return (
    <div
      className="study-zoom-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Study timer"
      onClick={() => {
        if (mode === 'active') onMinimize();
        else onClose();
      }}
    >
      <div className="study-zoom-card" onClick={(e) => e.stopPropagation()}>
        {/* Header Bar */}
        <div className="study-zoom-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span
              className={`focus-pulse ${mode === 'active' && session?.running ? 'running' : ''}`}
              aria-hidden="true"
            />
            <span className="eyebrow" style={{ color: 'var(--accent-ink)', fontSize: 10.5 }}>
              {eyebrowText}
            </span>
            {mode === 'active' && session?.breakMinutes ? (
              <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                · {session.phase === 'break' ? 'Rest' : `${session.breakMinutes}m break next`}
              </span>
            ) : null}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {mode === 'active' && (
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={onMinimize}
                title="Minimize to floating bar (Esc)"
              >
                <IconMinimize size={12} /> Minimize
              </button>
            )}
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={onClose}
              aria-label={inLibrary ? 'Stand up' : 'Close study timer'}
              title={inLibrary ? 'Stand up from desk' : 'Close'}
            >
              <IconX size={15} />
            </button>
          </div>
        </div>

        {/* Two-Column Big Timer + Task Side-by-Side */}
        <div className="study-zoom-grid">
          {/* LEFT: Big Zoomed Clock */}
          <div className="study-zoom-clock-col">
            <div className="study-ring-wrap">
              <svg width="260" height="260" viewBox="0 0 260 260" className="study-ring-svg" aria-hidden="true">
                <circle
                  cx="130"
                  cy="130"
                  r={ringR}
                  fill="none"
                  stroke="color-mix(in srgb, var(--ink) 10%, transparent)"
                  strokeWidth="8"
                />
                <circle
                  cx="130"
                  cy="130"
                  r={ringR}
                  fill="none"
                  stroke={session?.phase === 'break' ? 'var(--ink-muted)' : 'var(--accent)'}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 130 130)"
                  style={{ transition: 'stroke-dashoffset 650ms linear' }}
                />
              </svg>
              <div className="study-ring-center">
                <div className="study-big-digits font-mono tabular">{clockStr}</div>
                <div className="font-mono" style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>
                  {mode === 'setup'
                    ? preset === 'next' && nextEventInfo
                      ? `Before ${formatMin(nextEventInfo.startMin, true)}`
                      : `${activeWorkMin}m focus · ${activeRestMin}m break`
                    : session?.running
                      ? session.phase === 'break'
                        ? 'Rest your eyes'
                        : 'Stay at the desk'
                      : 'Ready when you are'}
                </div>
              </div>
            </div>

            {mode === 'setup' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {(['25', '45', '50'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`chip-btn font-mono ${preset === k ? 'active-accent' : ''}`}
                      onClick={() => setPreset(k)}
                    >
                      {BASE_PRESETS[k].label}
                    </button>
                  ))}
                  {nextEventInfo && (
                    <button
                      type="button"
                      className={`chip-btn font-mono ${preset === 'next' ? 'active-accent' : ''}`}
                      onClick={() => setPreset('next')}
                      title={`Until ${nextEventInfo.title} at ${formatMin(nextEventInfo.startMin)}`}
                    >
                      {nextEventInfo.studyMin}m · next class
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                  <button type="button" className="btn btn-soft btn-sm" onClick={onClose}>
                    {inLibrary ? 'Stand up' : 'Cancel'}
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleLaunch}>
                    <IconPlay size={12} /> Start studying
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={onToggleRun}>
                  {session?.running ? (
                    <>
                      <IconPause size={12} /> Pause
                    </>
                  ) : (
                    <>
                      <IconPlay size={12} /> Resume
                    </>
                  )}
                </button>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => onAddMinutes(5)}>
                  +5m
                </button>
                {session?.taskId && (
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() => onCompleteTask(session.taskId!)}
                  >
                    <IconCheck size={12} /> Mark done
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                  {inLibrary ? 'Stand up' : 'End'}
                </button>
              </div>
            )}
          </div>

          {/* RIGHT: Task Panel right beside the timer */}
          <div className="study-zoom-task-col">
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              {mode === 'setup' ? 'What are you working on?' : 'Current focus'}
            </div>

            {mode === 'setup' ? (
              <div className="study-task-picker">
                <button
                  type="button"
                  className={`study-task-option ${pickedTaskId === '' ? 'active' : ''}`}
                  onClick={() => setPickedTaskId('')}
                >
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>General study</span>
                  <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                    Open reading
                  </span>
                </button>
                {openTasks.slice(0, 10).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`study-task-option ${pickedTaskId === t.id ? 'active' : ''}`}
                    onClick={() => setPickedTaskId(t.id)}
                  >
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <div style={{ fontWeight: 500, fontSize: 13.5, lineHeight: 1.3 }}>{t.title}</div>
                      <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 2 }}>
                        {[courseCode(t.courseId), formatRelativeDay(t.dueDate), `${t.estMinutes}m`]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            ) : activeTask ? (
              <div className="study-active-task-card">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  {courseCode(activeTask.courseId) && <span className="tag">{courseCode(activeTask.courseId)}</span>}
                  <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', alignSelf: 'center' }}>
                    {formatRelativeDay(activeTask.dueDate)} · {formatDuration(activeTask.estMinutes)}
                  </span>
                </div>

                <h3 className="font-display" style={{ fontSize: 22, lineHeight: 1.22, marginBottom: 10 }}>
                  {activeTask.title}
                </h3>

                {activeTask.notes && (
                  <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 12, whiteSpace: 'pre-wrap' }}>
                    {activeTask.notes}
                  </p>
                )}

                {activeTask.subtasks.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--rule-soft)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
                    <div className="eyebrow" style={{ fontSize: 9.5 }}>
                      Steps ({activeTask.subtasks.filter((s) => s.done).length}/{activeTask.subtasks.length})
                    </div>
                    {activeTask.subtasks.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onToggleSubtask(activeTask, st.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', fontSize: 13 }}
                      >
                        <span className={`check-box ${st.done ? 'checked' : ''}`} style={{ width: 16, height: 16 }}>
                          {st.done && <IconCheckAnimated size={10} />}
                        </span>
                        <span className={`task-title-wrap ${st.done ? 'done' : ''}`}>{st.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="study-active-task-card">
                <h3 className="font-display" style={{ fontSize: 22, lineHeight: 1.22, marginBottom: 6 }}>
                  {session?.taskTitle || 'Library study'}
                </h3>
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', marginBottom: 14 }}>
                  Deep focus block — minimize anytime to walk the library or open Notes.
                </p>
                {openTasks.length > 0 && (
                  <div>
                    <label className="field-label" htmlFor="attach-study-task">
                      Attach a task
                    </label>
                    <select
                      id="attach-study-task"
                      className="field-select"
                      style={{ fontSize: 12.5, padding: '7px 10px' }}
                      value=""
                      onChange={(e) => {
                        const hit = openTasks.find((t) => t.id === e.target.value);
                        if (hit) onAttachTask(hit.id, hit.title);
                      }}
                    >
                      <option value="">Pick an open task…</option>
                      {openTasks.slice(0, 12).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
