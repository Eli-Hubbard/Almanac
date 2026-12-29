import React, { useEffect, useState } from 'react';
import { Course, TaskItem, TaskStatus } from '../types';
import { extractTasksFromText } from '../agents/courseAgent';
import { addDays, diffDays, formatDuration, formatRelativeDay, todayKey, uid } from '../lib/date';
import { IconArrowLeft, IconArrowRight, IconCheckAnimated, IconClock, IconPlus, IconTrash, IconX } from './Icons';

interface TasksViewProps {
  sprintLabel: string;
  courses: Course[];
  tasks: TaskItem[];
  completingIds: Set<string>;
  activeFocusTaskId?: string | null;
  onQuickAdd: (text: string, defaultCourseId?: string) => void;
  onBulkAdd: (items: TaskItem[]) => void;
  onUpdateTask: (task: TaskItem) => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onScheduleTask: (task: TaskItem) => void;
  onStartFocus: (task: TaskItem) => void;
  onOpenNoteByTitle?: (title: string) => void;
  onOpenCourseSettings?: () => void;
  completedTaskPolicy?: 'midnight' | 'immediate' | 'keep';
  onChangeCompletedPolicy?: (policy: 'midnight' | 'immediate' | 'keep') => void;
  onClearCompleted?: () => void;
}

type LayoutMode = 'list' | 'kanban';
type KanbanColId = 'not_started' | 'started' | 'waiting' | 'completed';

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'Not Started',
  in_progress: 'Started',
  waiting: 'Waiting',
  done: 'Completed',
};

const KANBAN_COLS: Array<{ id: KanbanColId; label: string; targetStatus: TaskStatus; desc: string }> = [
  { id: 'not_started', label: 'Not Started', targetStatus: 'todo', desc: 'Queued up next' },
  { id: 'started', label: 'Started', targetStatus: 'in_progress', desc: 'Active work' },
  { id: 'waiting', label: 'Waiting', targetStatus: 'waiting', desc: 'Blocked / awaiting reply' },
  { id: 'completed', label: 'Completed', targetStatus: 'done', desc: 'Finished' },
];

function colForStatus(status: TaskStatus): KanbanColId {
  if (status === 'done') return 'completed';
  if (status === 'in_progress') return 'started';
  if (status === 'waiting') return 'waiting';
  return 'not_started';
}

export const TasksView: React.FC<TasksViewProps> = ({
  sprintLabel,
  courses,
  tasks,
  completingIds,
  activeFocusTaskId,
  onQuickAdd,
  onBulkAdd,
  onUpdateTask,
  onToggleTask,
  onDeleteTask,
  onScheduleTask,
  onStartFocus,
  onOpenNoteByTitle,
  onOpenCourseSettings,
  completedTaskPolicy = 'midnight',
  onChangeCompletedPolicy,
  onClearCompleted,
}) => {
  const [layout, setLayout] = useState<LayoutMode>('list');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [input, setInput] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<string, string>>({});
  const [syllabusOpen, setSyllabusOpen] = useState(false);
  const [syllabusText, setSyllabusText] = useState('');
  const [syllabusCourse, setSyllabusCourse] = useState<string>('');
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<KanbanColId | null>(null);

  useEffect(() => {
    if (!syllabusOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSyllabusOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [syllabusOpen]);

  const today = todayKey();
  const courseById = (id?: string) => courses.find((c) => c.id === id);

  const filtered = tasks.filter((t) =>
    courseFilter === 'all'
      ? true
      : courseFilter === 'personal'
        ? !t.courseId
        : t.courseId === courseFilter
  );
  const doneCount = filtered.filter((t) => t.status === 'done').length;
  const remainingMin = filtered
    .filter((t) => t.status !== 'done')
    .reduce((sum, t) => sum + t.estMinutes, 0);
  const pct = filtered.length > 0 ? Math.round((doneCount / filtered.length) * 100) : 0;

  const groups: Array<{ title: string; items: TaskItem[]; accent?: boolean }> = [
    {
      title: 'Overdue',
      accent: true,
      items: filtered.filter((t) => t.status !== 'done' && t.dueDate && diffDays(today, t.dueDate) < 0),
    },
    {
      title: 'Today',
      accent: true,
      items: filtered.filter((t) => t.status !== 'done' && t.dueDate && diffDays(today, t.dueDate) === 0),
    },
    {
      title: 'This Week',
      items: filtered.filter(
        (t) => t.status !== 'done' && t.dueDate && diffDays(today, t.dueDate) > 0 && diffDays(today, t.dueDate) <= 7
      ),
    },
    {
      title: 'Later & Undated',
      items: filtered.filter(
        (t) => t.status !== 'done' && (!t.dueDate || diffDays(today, t.dueDate) > 7)
      ),
    },
    {
      title: 'Completed',
      items: filtered.filter((t) => t.status === 'done'),
    },
  ];

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    onQuickAdd(input.trim(), courseFilter === 'all' || courseFilter === 'personal' ? undefined : courseFilter);
    setInput('');
  };

  const handleSyllabusImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!syllabusText.trim()) return;
    const parsed = extractTasksFromText(syllabusText, courses, syllabusCourse || undefined);
    const items: TaskItem[] = parsed.map((p) => ({
      id: uid('task'),
      title: p.title,
      courseId: p.courseId,
      dueDate: p.dueDate,
      estMinutes: p.estMinutes,
      priority: p.priority,
      status: 'todo',
      subtasks: [],
      createdAt: new Date().toISOString(),
    }));
    onBulkAdd(items);
    setSyllabusText('');
    setSyllabusOpen(false);
  };

  const toggleSubtask = (task: TaskItem, subId: string) => {
    onUpdateTask({
      ...task,
      subtasks: task.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s)),
    });
  };

  const addSubtask = (task: TaskItem) => {
    const draft = (subtaskDrafts[task.id] ?? '').trim();
    if (!draft) return;
    onUpdateTask({
      ...task,
      subtasks: [...task.subtasks, { id: uid('st'), title: draft, done: false }],
    });
    setSubtaskDrafts((prev) => ({ ...prev, [task.id]: '' }));
  };

  const deleteSubtask = (task: TaskItem, subId: string) => {
    onUpdateTask({
      ...task,
      subtasks: task.subtasks.filter((s) => s.id !== subId),
    });
  };

  const moveKanban = (task: TaskItem, col: KanbanColId) => {
    const targetStatus = KANBAN_COLS.find((c) => c.id === col)?.targetStatus ?? 'todo';
    if (col === 'completed' && task.status !== 'done') {
      onToggleTask(task.id);
    } else if (col !== 'completed' && task.status === 'done') {
      onUpdateTask({ ...task, status: targetStatus });
    } else {
      onUpdateTask({ ...task, status: targetStatus });
    }
  };

  return (
    <div className="page-pad view-enter">
      {/* Header + Progress */}
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
          gap: 16,
          paddingBottom: 18,
          borderBottom: '1px solid var(--rule)',
        }}
      >
        <div>
          <div className="eyebrow" style={{ marginBottom: 6 }}>
            {sprintLabel}
          </div>
          <h1 className="display-md">Tasks</h1>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 220, flex: '0 1 320px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }} className="font-mono">
            <span>
              {doneCount}/{filtered.length} done ({pct}%)
            </span>
            <span style={{ color: 'var(--ink-muted)' }}>{formatDuration(remainingMin)} left</span>
          </div>
          <div style={{ height: 5, background: 'var(--paper-deep)', borderRadius: 999, overflow: 'hidden' }}>
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                background: 'var(--accent)',
                borderRadius: 999,
                transition: 'width 420ms var(--ease-lux)',
              }}
            />
          </div>
        </div>
      </header>

      {/* Filter & View Strip */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          padding: '14px 0',
          borderBottom: '1px solid var(--rule-soft)',
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`chip-btn ${courseFilter === 'all' ? 'active' : ''}`}
            onClick={() => setCourseFilter('all')}
          >
            All courses
          </button>
          <button
            type="button"
            className={`chip-btn ${courseFilter === 'personal' ? 'active' : ''}`}
            onClick={() => setCourseFilter('personal')}
          >
            Personal
          </button>
          {courses.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`chip-btn ${courseFilter === c.id ? 'active' : ''}`}
              onClick={() => setCourseFilter(c.id)}
            >
              {c.code}
            </button>
          ))}
          {onOpenCourseSettings && (
            <button
              type="button"
              className="chip-btn"
              onClick={onOpenCourseSettings}
              title="Add or manage courses"
              style={{ borderStyle: 'dashed', color: 'var(--ink-muted)' }}
            >
              + Course
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="btn btn-xs btn-soft" onClick={() => setSyllabusOpen(true)}>
            <IconPlus size={12} /> Paste syllabus
          </button>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${layout === 'list' ? 'active' : ''}`}
              onClick={() => setLayout('list')}
            >
              List
            </button>
            <button
              type="button"
              className={`seg-btn ${layout === 'kanban' ? 'active' : ''}`}
              onClick={() => setLayout('kanban')}
            >
              Board
            </button>
          </div>
        </div>
      </div>

      {/* Quick Add Bar */}
      <form
        onSubmit={handleAdd}
        style={{
          display: 'flex',
          gap: 8,
          padding: '14px 0 10px',
          alignItems: 'center',
        }}
      >
        <input
          className="field-input"
          placeholder='Add task (e.g. "Lab abstract BIO thu 60m !high")'
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={!input.trim()}>
          Add task
        </button>
      </form>

      {/* Quiet Done-Task Retention Control */}
      {(onChangeCompletedPolicy || (doneCount > 0 && onClearCompleted)) && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            paddingBottom: 18,
            fontSize: 12,
            color: 'var(--ink-muted)',
          }}
        >
          {onChangeCompletedPolicy ? (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Completed
              </span>
              <select
                className="field-select"
                aria-label="Completed task cleanup policy"
                style={{ width: 'auto', padding: '3px 8px', fontSize: 12 }}
                value={completedTaskPolicy}
                onChange={(e) =>
                  onChangeCompletedPolicy(e.target.value as 'midnight' | 'immediate' | 'keep')
                }
              >
                <option value="midnight">Clear at 12:00 AM</option>
                <option value="immediate">Clear right away</option>
                <option value="keep">Keep</option>
              </select>
            </label>
          ) : (
            <span />
          )}

          {doneCount > 0 && onClearCompleted && (
            <button type="button" className="btn btn-xs btn-ghost" onClick={onClearCompleted}>
              Clear done ({doneCount})
            </button>
          )}
        </div>
      )}

      {layout === 'list' ? (
        <div key="list" className="pane-enter" style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
          {groups.map((g) =>
            g.items.length === 0 ? null : (
              <section key={g.title}>
                <div className="section-label">
                  <span className="eyebrow" style={{ color: g.accent ? 'var(--accent-ink)' : 'var(--ink)' }}>
                    {g.title}
                  </span>
                  <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    {g.items.length}
                  </span>
                </div>

                <div>
                  {g.items.map((task) => {
                    const course = courseById(task.courseId);
                    const isOpen = expandedId === task.id;
                    const isCompleting = completingIds.has(task.id);
                    const visualDone = task.status === 'done' || isCompleting;
                    const subDone = task.subtasks.filter((s) => s.done).length;
                    return (
                      <div
                        key={task.id}
                        className={isCompleting ? 'task-completing' : ''}
                        style={{ borderBottom: '1px solid var(--rule-soft)' }}
                      >
                        <div className="ledger-row" style={{ borderBottom: 'none', alignItems: 'center' }}>
                          <button
                            type="button"
                            className={`check-box ${visualDone ? 'checked' : ''}`}
                            onClick={() => onToggleTask(task.id)}
                            aria-label={`Toggle ${task.title}`}
                          >
                            {visualDone && <IconCheckAnimated size={12} />}
                          </button>

                          <button
                            type="button"
                            style={{ flex: 1, minWidth: 0 }}
                            onClick={() => setExpandedId(isOpen ? null : task.id)}
                          >
                            <div style={{ fontSize: 14.5, fontWeight: 500, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                              <span className={`task-title-wrap ${visualDone ? 'done' : ''}`}>
                                {task.title}
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
                              {course ? (
                                <span className="tag">{course.code}</span>
                              ) : (
                                <span className="tag" style={{ color: 'var(--ink-faint)' }}>Personal</span>
                              )}
                              {task.priority === 'high' && !visualDone && (
                                <span className="tag tag-accent">High</span>
                              )}
                              {task.energy && !visualDone && (
                                <span className="tag font-mono" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                                  {task.energy === 'deep' ? 'Deep' : task.energy === 'light' ? 'Light' : 'Errand'}
                                </span>
                              )}
                              {task.status !== 'todo' && task.status !== 'done' && (
                                <span className="tag">{STATUS_LABELS[task.status]}</span>
                              )}
                              <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                {visualDone ? 'Completed' : formatRelativeDay(task.dueDate)}
                              </span>
                              <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-faint)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                <IconClock size={11} /> {task.estMinutes}m
                              </span>
                              {task.subtasks.length > 0 && (
                                <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                                  {subDone}/{task.subtasks.length} steps
                                </span>
                              )}
                            </div>
                          </button>

                          {!visualDone && (
                            <div style={{ display: 'flex', gap: 5, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }} className="hide-mobile">
                              {task.dueDate && diffDays(today, task.dueDate) < 0 && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-xs btn-ghost"
                                    onClick={() => onUpdateTask({ ...task, dueDate: addDays(today, 1) })}
                                    title="Snooze due date to tomorrow"
                                  >
                                    Tomorrow
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-xs btn-ghost"
                                    onClick={() => onUpdateTask({ ...task, dueDate: addDays(today, 7) })}
                                    title="Snooze due date by 1 week"
                                  >
                                    +1wk
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className={`btn btn-xs ${activeFocusTaskId === task.id ? 'btn-accent' : 'btn-ghost'}`}
                                onClick={() => onStartFocus(task)}
                                title="Start focus timer"
                              >
                                {activeFocusTaskId === task.id ? 'Focusing' : '▶ Focus'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-soft"
                                onClick={() => onScheduleTask(task)}
                              >
                                Schedule
                              </button>
                            </div>
                          )}
                        </div>

                        <div className={`accordion ${isOpen ? 'open' : ''}`}>
                          <div className="accordion-inner">
                            <div
                              style={{
                                padding: '14px 16px 16px 34px',
                                background: 'var(--paper-tint)',
                                borderTop: '1px solid var(--rule-soft)',
                                borderRadius: '0 0 var(--radius) var(--radius)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 12,
                              }}
                            >
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                                <div>
                                  <label className="field-label">Status</label>
                                  <select
                                    className="field-select"
                                    value={task.status}
                                    onChange={(e) => onUpdateTask({ ...task, status: e.target.value as TaskStatus })}
                                  >
                                    {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
                                      <option key={k} value={k}>
                                        {lbl}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="field-label">Due Date</label>
                                  <input
                                    type="date"
                                    className="field-input"
                                    value={task.dueDate ?? ''}
                                    onChange={(e) => onUpdateTask({ ...task, dueDate: e.target.value || null })}
                                  />
                                </div>
                                <div>
                                  <label className="field-label">Estimate (min)</label>
                                  <input
                                    type="number"
                                    min={15}
                                    max={360}
                                    step={15}
                                    className="field-input"
                                    value={task.estMinutes}
                                    onChange={(e) =>
                                      onUpdateTask({ ...task, estMinutes: Math.max(15, Number(e.target.value) || 30) })
                                    }
                                  />
                                </div>
                                <div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                    <label className="field-label" style={{ marginBottom: 4 }}>Course</label>
                                    {onOpenCourseSettings && (
                                      <button
                                        type="button"
                                        className="font-mono"
                                        style={{ fontSize: 10, color: 'var(--accent-ink)', marginBottom: 4, textDecoration: 'underline', textUnderlineOffset: 2 }}
                                        onClick={onOpenCourseSettings}
                                      >
                                        Manage
                                      </button>
                                    )}
                                  </div>
                                  <select
                                    className="field-select"
                                    value={task.courseId ?? ''}
                                    onChange={(e) => onUpdateTask({ ...task, courseId: e.target.value || undefined })}
                                  >
                                    <option value="">Personal</option>
                                    {courses.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.code}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="field-label">Energy</label>
                                  <select
                                    className="field-select"
                                    value={task.energy ?? 'deep'}
                                    onChange={(e) =>
                                      onUpdateTask({ ...task, energy: e.target.value as 'deep' | 'light' | 'errand' })
                                    }
                                  >
                                    <option value="deep">Deep focus</option>
                                    <option value="light">Light read/review</option>
                                    <option value="errand">Errand / admin</option>
                                  </select>
                                </div>
                              </div>

                              <div>
                                <label className="field-label">Notes</label>
                                {task.notes?.startsWith('From note: ') && onOpenNoteByTitle && (
                                  <button
                                    type="button"
                                    className="font-mono"
                                    style={{ fontSize: 11.5, color: 'var(--accent-ink)', marginBottom: 6, textDecoration: 'underline', textUnderlineOffset: 3 }}
                                    onClick={() => onOpenNoteByTitle(task.notes!.slice('From note: '.length).split('\n')[0].trim())}
                                  >
                                    Open source note: {task.notes.slice('From note: '.length).split('\n')[0].trim()}
                                  </button>
                                )}
                                <textarea
                                  className="field-textarea"
                                  rows={2}
                                  style={{ minHeight: 56 }}
                                  value={task.notes ?? ''}
                                  onChange={(e) => onUpdateTask({ ...task, notes: e.target.value })}
                                  placeholder="Links, rubric notes, or reminders..."
                                />
                              </div>

                              <div>
                                <label className="field-label">Subtasks</label>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
                                  {task.subtasks.map((st) => (
                                    <div key={st.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                      <button
                                        type="button"
                                        className={`check-box ${st.done ? 'checked' : ''}`}
                                        style={{ width: 16, height: 16 }}
                                        onClick={() => toggleSubtask(task, st.id)}
                                      >
                                        {st.done && <IconCheckAnimated size={10} />}
                                      </button>
                                      <span className={`task-title-wrap ${st.done ? 'done' : ''}`} style={{ fontSize: 13.5, flex: 1 }}>
                                        {st.title}
                                      </span>
                                      <button
                                        type="button"
                                        className="btn btn-xs btn-ghost"
                                        style={{ padding: '0 4px', minHeight: 22, color: 'var(--ink-faint)' }}
                                        onClick={() => deleteSubtask(task, st.id)}
                                        aria-label={`Remove step ${st.title}`}
                                      >
                                        <IconX size={11} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <input
                                    className="field-input"
                                    style={{ padding: '6px 9px', fontSize: 13 }}
                                    placeholder="Add a step..."
                                    value={subtaskDrafts[task.id] ?? ''}
                                    onChange={(e) => setSubtaskDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        addSubtask(task);
                                      }
                                    }}
                                  />
                                  <button type="button" className="btn btn-xs" onClick={() => addSubtask(task)}>
                                    Add
                                  </button>
                                </div>
                              </div>

                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, flexWrap: 'wrap', gap: 8, position: 'relative', zIndex: 2 }}>
                                <button
                                  type="button"
                                  className="btn btn-xs btn-soft"
                                  style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)' }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedId(null);
                                    onDeleteTask(task.id);
                                  }}
                                >
                                  <IconTrash size={12} /> Delete
                                </button>
                                <div style={{ display: 'flex', gap: 6 }}>
                                  {!visualDone && (
                                    <button
                                      type="button"
                                      className="btn btn-xs btn-accent"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onStartFocus(task);
                                      }}
                                    >
                                      ▶ Focus timer
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-xs btn-primary"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onScheduleTask(task);
                                    }}
                                  >
                                    Schedule block
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )
          )}
        </div>
      ) : (
        /* 4-Column Kanban Board: Not Started / Started / Waiting / Completed */
        <div key="kanban" className="board-grid pane-enter">
          {KANBAN_COLS.map((col, colIdx) => {
            const colItems = filtered.filter((t) => colForStatus(t.status) === col.id);
            const isOver = dragOverCol === col.id;
            return (
              <div
                key={col.id}
                className={`board-col ${isOver ? 'drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCol(col.id);
                }}
                onDragLeave={() => setDragOverCol(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  const id = dragTaskId || e.dataTransfer.getData('text/plain');
                  const target = tasks.find((t) => t.id === id);
                  if (target) moveKanban(target, col.id);
                  setDragTaskId(null);
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    paddingBottom: 10,
                    borderBottom: `2px solid ${col.id === 'started' ? 'var(--accent)' : col.id === 'completed' ? 'var(--ink-faint)' : 'var(--rule)'}`,
                    marginBottom: 12,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{col.label}</div>
                    <div className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                      {col.desc}
                    </div>
                  </div>
                  <span className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)', fontWeight: 600 }}>
                    {colItems.length}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {colItems.length === 0 ? (
                    <div
                      style={{
                        border: '1px dashed var(--rule-soft)',
                        borderRadius: 'var(--radius)',
                        padding: '22px 12px',
                        textAlign: 'center',
                        fontSize: 12,
                        color: 'var(--ink-faint)',
                      }}
                    >
                      Drop a task here
                    </div>
                  ) : (
                    colItems.map((task) => {
                      const course = courseById(task.courseId);
                      const isCompleting = completingIds.has(task.id);
                      const visualDone = task.status === 'done' || isCompleting;
                      return (
                        <div
                          key={task.id}
                          draggable
                          onDragStart={(e) => {
                            setDragTaskId(task.id);
                            e.dataTransfer.setData('text/plain', task.id);
                          }}
                          onDragEnd={() => {
                            setDragTaskId(null);
                            setDragOverCol(null);
                          }}
                          className={`board-card item-enter ${isCompleting ? 'task-completing' : ''}`}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
                            <button
                              type="button"
                              className={`check-box ${visualDone ? 'checked' : ''}`}
                              style={{ width: 17, height: 17, marginTop: 2 }}
                              onClick={() => onToggleTask(task.id)}
                              aria-label={`Toggle ${task.title}`}
                            >
                              {visualDone && <IconCheckAnimated size={11} />}
                            </button>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 13.5, fontWeight: 500, lineHeight: 1.35, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                                <span className={`task-title-wrap ${visualDone ? 'done' : ''}`}>
                                  {task.title}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 9 }}>
                            {course && <span className="tag">{course.code}</span>}
                            {task.priority === 'high' && !visualDone && <span className="tag tag-accent">High</span>}
                            <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                              {visualDone ? 'Done' : formatRelativeDay(task.dueDate)} · {task.estMinutes}m
                            </span>
                          </div>

                          <div
                            style={{
                              marginTop: 10,
                              paddingTop: 8,
                              borderTop: '1px solid var(--paper-tint)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-xs btn-ghost"
                              disabled={colIdx === 0}
                              onClick={() => moveKanban(task, KANBAN_COLS[colIdx - 1].id)}
                              title={colIdx > 0 ? `Move to ${KANBAN_COLS[colIdx - 1].label}` : undefined}
                            >
                              <IconArrowLeft size={12} />
                            </button>

                            <span
                              className="font-mono"
                              style={{
                                fontSize: 9.5,
                                color: 'var(--ink-faint)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {col.label}
                            </span>

                            <button
                              type="button"
                              className="btn btn-xs btn-ghost"
                              disabled={colIdx === KANBAN_COLS.length - 1}
                              onClick={() => moveKanban(task, KANBAN_COLS[colIdx + 1].id)}
                              title={colIdx < KANBAN_COLS.length - 1 ? `Move to ${KANBAN_COLS[colIdx + 1].label}` : undefined}
                            >
                              <IconArrowRight size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Paste Syllabus Modal */}
      {syllabusOpen && (
        <div className="backdrop" onClick={() => setSyllabusOpen(false)}>
          <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Extract tasks from syllabus" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 className="display-sm">Extract tasks from syllabus</h2>
              <button type="button" onClick={() => setSyllabusOpen(false)} aria-label="Close">
                <IconX size={18} />
              </button>
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginBottom: 14 }}>
              Paste lines from a syllabus, rubric, or assignment email. Archivist pulls out due dates, durations, and priorities.
            </p>
            <form onSubmit={handleSyllabusImport} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label className="field-label">Default course (optional)</label>
                <select
                  className="field-select"
                  value={syllabusCourse}
                  onChange={(e) => setSyllabusCourse(e.target.value)}
                >
                  <option value="">Detect automatically</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label">Assignment lines</label>
                <textarea
                  className="field-textarea"
                  rows={7}
                  placeholder={`- Read chapter 14 before Tuesday 45m\n- Submit lab worksheet by Friday 30m !high\n- Draft final essay introduction due 12/28 60m`}
                  value={syllabusText}
                  onChange={(e) => setSyllabusText(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => setSyllabusOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Create tasks
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
