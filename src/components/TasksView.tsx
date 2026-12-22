import React, { useState } from 'react';
import { Course, TaskItem, TaskStatus } from '../types';
import { extractTasksFromText } from '../agents/courseAgent';
import { diffDays, formatDuration, formatRelativeDay, todayKey, uid } from '../lib/date';
import { IconCheck, IconClock, IconPlus, IconTrash, IconX } from './Icons';

interface TasksViewProps {
  sprintLabel: string;
  courses: Course[];
  tasks: TaskItem[];
  onQuickAdd: (text: string, defaultCourseId?: string) => void;
  onBulkAdd: (items: TaskItem[]) => void;
  onUpdateTask: (task: TaskItem) => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onScheduleTask: (task: TaskItem) => void;
}

type LayoutMode = 'list' | 'board';

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  waiting: 'Waiting',
  done: 'Done',
};

export const TasksView: React.FC<TasksViewProps> = ({
  sprintLabel,
  courses,
  tasks,
  onQuickAdd,
  onBulkAdd,
  onUpdateTask,
  onToggleTask,
  onDeleteTask,
  onScheduleTask,
}) => {
  const [layout, setLayout] = useState<LayoutMode>('list');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [input, setInput] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [newSubtask, setNewSubtask] = useState('');
  const [syllabusOpen, setSyllabusOpen] = useState(false);
  const [syllabusText, setSyllabusText] = useState('');
  const [syllabusCourse, setSyllabusCourse] = useState<string>('');

  const today = todayKey();
  const courseById = (id?: string) => courses.find((c) => c.id === id);

  const filtered = tasks.filter((t) => courseFilter === 'all' || t.courseId === courseFilter);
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
    onQuickAdd(input.trim(), courseFilter === 'all' ? undefined : courseFilter);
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
    if (!newSubtask.trim()) return;
    onUpdateTask({
      ...task,
      subtasks: [...task.subtasks, { id: uid('st'), title: newSubtask.trim(), done: false }],
    });
    setNewSubtask('');
  };

  return (
    <div className="page-pad">
      {/* Header + Cycle Bar */}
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
          <div style={{ height: 4, background: 'var(--paper-deep)', position: 'relative' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)', transition: 'width 200ms var(--ease)' }} />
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
            className={`btn btn-xs ${courseFilter === 'all' ? 'btn-primary' : 'btn-soft'}`}
            onClick={() => setCourseFilter('all')}
          >
            All courses
          </button>
          {courses.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn btn-xs ${courseFilter === c.id ? 'btn-primary' : 'btn-soft'}`}
              onClick={() => setCourseFilter(c.id)}
            >
              {c.code}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="btn btn-xs btn-soft" onClick={() => setSyllabusOpen(true)}>
            <IconPlus size={12} /> Paste syllabus
          </button>
          <div style={{ display: 'inline-flex', border: '1px solid var(--rule)' }}>
            {(['list', 'board'] as LayoutMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLayout(m)}
                style={{
                  padding: '5px 10px',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10.5,
                  textTransform: 'uppercase',
                  background: layout === m ? 'var(--ink)' : 'var(--paper)',
                  color: layout === m ? 'var(--paper)' : 'var(--ink)',
                }}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Add Bar */}
      <form
        onSubmit={handleAdd}
        style={{
          display: 'flex',
          gap: 8,
          padding: '14px 0 22px',
          alignItems: 'center',
        }}
      >
        <input
          className="field-input"
          placeholder='Quick add — try "Draft lab abstract for BIO by thu 60m !high"'
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={!input.trim()}>
          Add task
        </button>
      </form>

      {layout === 'list' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
          {groups.map((g) =>
            g.items.length === 0 ? null : (
              <section key={g.title}>
                <div className="section-label">
                  <span
                    className="eyebrow"
                    style={{ color: g.accent ? 'var(--accent-ink)' : 'var(--ink)' }}
                  >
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
                    const subDone = task.subtasks.filter((s) => s.done).length;
                    return (
                      <div key={task.id} style={{ borderBottom: '1px solid var(--rule-soft)' }}>
                        <div className="ledger-row" style={{ borderBottom: 'none', alignItems: 'center' }}>
                          <button
                            type="button"
                            className={`check-box ${task.status === 'done' ? 'checked' : ''}`}
                            onClick={() => onToggleTask(task.id)}
                            aria-label={`Toggle ${task.title}`}
                          >
                            {task.status === 'done' && <IconCheck size={12} />}
                          </button>

                          <button
                            type="button"
                            style={{ flex: 1, minWidth: 0 }}
                            onClick={() => setExpandedId(isOpen ? null : task.id)}
                          >
                            <div
                              style={{
                                fontSize: 14.5,
                                fontWeight: 500,
                                textDecoration: task.status === 'done' ? 'line-through' : 'none',
                                color: task.status === 'done' ? 'var(--ink-faint)' : 'var(--ink)',
                              }}
                            >
                              {task.title}
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
                              {course && <span className="tag">{course.code}</span>}
                              {task.priority === 'high' && task.status !== 'done' && (
                                <span className="tag tag-accent">High</span>
                              )}
                              {task.status !== 'todo' && task.status !== 'done' && (
                                <span className="tag">{STATUS_LABELS[task.status]}</span>
                              )}
                              <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                {formatRelativeDay(task.dueDate)}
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

                          {task.status !== 'done' && (
                            <button
                              type="button"
                              className="btn btn-xs btn-soft hide-mobile"
                              onClick={() => onScheduleTask(task)}
                            >
                              Schedule
                            </button>
                          )}
                        </div>

                        {isOpen && (
                          <div
                            style={{
                              padding: '12px 16px 16px 32px',
                              background: 'var(--paper-tint)',
                              borderTop: '1px solid var(--rule-soft)',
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
                                <label className="field-label">Course</label>
                                <select
                                  className="field-select"
                                  value={task.courseId ?? ''}
                                  onChange={(e) => onUpdateTask({ ...task, courseId: e.target.value || undefined })}
                                >
                                  <option value="">General</option>
                                  {courses.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.code}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div>
                              <label className="field-label">Notes</label>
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
                                      style={{ width: 15, height: 15 }}
                                      onClick={() => toggleSubtask(task, st.id)}
                                    >
                                      {st.done && <IconCheck size={10} />}
                                    </button>
                                    <span
                                      style={{
                                        fontSize: 13.5,
                                        textDecoration: st.done ? 'line-through' : 'none',
                                        color: st.done ? 'var(--ink-faint)' : 'var(--ink)',
                                      }}
                                    >
                                      {st.title}
                                    </span>
                                  </div>
                                ))}
                              </div>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <input
                                  className="field-input"
                                  style={{ padding: '6px 9px', fontSize: 13 }}
                                  placeholder="Add a step..."
                                  value={newSubtask}
                                  onChange={(e) => setNewSubtask(e.target.value)}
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

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6 }}>
                              <button
                                type="button"
                                className="btn btn-xs btn-soft"
                                style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)' }}
                                onClick={() => onDeleteTask(task.id)}
                              >
                                <IconTrash size={12} /> Delete
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-primary"
                                onClick={() => onScheduleTask(task)}
                              >
                                Schedule block
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )
          )}
        </div>
      ) : (
        <div className="board-grid">
          {(['todo', 'in_progress', 'waiting', 'done'] as TaskStatus[]).map((status) => {
            const colItems = filtered.filter((t) => t.status === status);
            return (
              <div key={status} className="board-col">
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--rule)', marginBottom: 12 }}>
                  <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                    {STATUS_LABELS[status]}
                  </span>
                  <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    {colItems.length}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {colItems.map((task) => {
                    const course = courseById(task.courseId);
                    return (
                      <div
                        key={task.id}
                        style={{
                          border: '1px solid var(--rule-soft)',
                          background: 'var(--paper)',
                          padding: '10px 12px',
                        }}
                      >
                        <div style={{ fontSize: 13.5, fontWeight: 500, lineHeight: 1.35 }}>{task.title}</div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                          {course && <span className="tag">{course.code}</span>}
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                            {formatRelativeDay(task.dueDate)} · {task.estMinutes}m
                          </span>
                        </div>
                        <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <select
                            className="field-select"
                            style={{ padding: '3px 6px', fontSize: 11, fontFamily: 'var(--font-mono)' }}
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
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Paste Syllabus Modal */}
      {syllabusOpen && (
        <div className="backdrop" onClick={() => setSyllabusOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 className="display-sm">Extract tasks from syllabus</h2>
              <button type="button" onClick={() => setSyllabusOpen(false)} aria-label="Close">
                <IconX size={18} />
              </button>
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginBottom: 14 }}>
              Paste lines from a syllabus, rubric, or assignment email. Course Clerk pulls out due dates, durations, and priorities.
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
