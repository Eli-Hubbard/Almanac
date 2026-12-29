import React, { useEffect, useState } from 'react';
import { CalendarEvent, Course, NoteItem, TaskItem, TaskStatus } from '../types';
import { formatDateShort, formatMin, formatRelativeDay, uid } from '../lib/date';
import { MarkdownNote } from './MarkdownNote';
import { IconCheckAnimated, IconEdit, IconTrash, IconX } from './Icons';

export type PeekTarget =
  | { kind: 'event'; eventId: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'note'; noteId: string }
  | null;

interface SidePeekDrawerProps {
  target: PeekTarget;
  courses: Course[];
  events: CalendarEvent[];
  tasks: TaskItem[];
  notes: NoteItem[];
  onClose: () => void;
  onEditEventFull: (event: CalendarEvent) => void;
  onHideEvent?: (event: CalendarEvent) => void;
  onDeleteEvent: (eventId: string) => void;
  onUpdateTask: (task: TaskItem) => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onScheduleTask: (task: TaskItem) => void;
  onStartFocus: (task: TaskItem) => void;
  onStartEventStudy?: (event: CalendarEvent, linkedTask?: TaskItem) => void;
  onSaveNote: (note: NoteItem) => void;
  onOpenNoteInVault: (noteId: string, editMode?: boolean) => void;
  onOpenNoteByTitle: (title: string) => void;
  onOpenWikilink: (target: string) => void;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'Not Started',
  in_progress: 'Started',
  waiting: 'Waiting',
  done: 'Completed',
};

export const SidePeekDrawer: React.FC<SidePeekDrawerProps> = ({
  target,
  courses,
  events,
  tasks,
  notes,
  onClose,
  onEditEventFull,
  onHideEvent,
  onDeleteEvent,
  onUpdateTask,
  onToggleTask,
  onDeleteTask,
  onScheduleTask,
  onStartFocus,
  onStartEventStudy,
  onSaveNote,
  onOpenNoteInVault,
  onOpenNoteByTitle,
  onOpenWikilink,
}) => {
  const [subtaskDraft, setSubtaskDraft] = useState('');

  useEffect(() => {
    if (!target) return;
    setSubtaskDraft('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target) return null;

  const courseName = (id?: string) => courses.find((c) => c.id === id)?.code;

  let body: React.ReactNode = null;
  let headingEyebrow = 'Peek';

  if (target.kind === 'event') {
    const ev = events.find((e) => e.id === target.eventId);
    if (!ev) return null;
    headingEyebrow = `Calendar · ${ev.category}`;
    const linkedTask = tasks.find((t) => t.scheduledEventId === ev.id);
    body = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <h2 className="display-sm" style={{ lineHeight: 1.2 }}>{ev.title}</h2>
          <div className="font-mono tabular" style={{ fontSize: 12, color: 'var(--accent-ink)', marginTop: 6 }}>
            {formatDateShort(ev.date)} · {formatMin(ev.startMin)} – {formatMin(ev.endMin)}
          </div>
          {ev.location && (
            <div style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginTop: 4 }}>{ev.location}</div>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {courseName(ev.courseId) && <span className="tag">{courseName(ev.courseId)}</span>}
            {ev.googleCalendarName && (
              <span className="tag font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                {ev.googleCalendarName}
              </span>
            )}
          </div>
        </div>

        {ev.notes && (
          <div style={{ padding: '12px 14px', borderRadius: 'var(--radius-sm)', background: 'var(--paper-tint)', fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
            {ev.notes}
          </div>
        )}

        {linkedTask && (
          <div style={{ padding: '12px 14px', borderRadius: 'var(--radius-sm)', background: 'var(--accent-wash)', display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className={`check-box ${linkedTask.status === 'done' ? 'checked' : ''}`}
              onClick={() => onToggleTask(linkedTask.id)}
              aria-label={`Toggle ${linkedTask.title}`}
            >
              {linkedTask.status === 'done' && <IconCheckAnimated size={11} />}
            </button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="eyebrow" style={{ fontSize: 9.5, color: 'var(--accent-ink)' }}>Linked task</div>
              <div style={{ fontSize: 13.5, fontWeight: 500 }}>{linkedTask.title}</div>
            </div>
            <button type="button" className="btn btn-xs btn-primary" onClick={() => onStartFocus(linkedTask)}>
              ▶ Focus
            </button>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 10, borderTop: '1px solid var(--rule-soft)', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {onHideEvent && (
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={() => {
                  onHideEvent(ev);
                  onClose();
                }}
                title="Hide this event in Almanac without deleting it from Google Calendar"
              >
                Hide in Almanac
              </button>
            )}
            {!ev.googleReadOnly ? (
              <button
                type="button"
                className="btn btn-xs btn-soft"
                style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)' }}
                onClick={() => {
                  onDeleteEvent(ev.id);
                  onClose();
                }}
              >
                <IconTrash size={12} /> Delete
              </button>
            ) : (
              <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', alignSelf: 'center' }}>
                View-only in Google
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {onStartEventStudy && (
              <button
                type="button"
                className="btn btn-sm btn-accent"
                onClick={() => {
                  onStartEventStudy(ev, linkedTask);
                  onClose();
                }}
              >
                ▶ Study
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onClose();
                onEditEventFull(ev);
              }}
            >
              <IconEdit size={13} /> Edit details
            </button>
          </div>
        </div>
      </div>
    );
  } else if (target.kind === 'task') {
    const task = tasks.find((t) => t.id === target.taskId);
    if (!task) return null;
    headingEyebrow = `Task · ${STATUS_LABELS[task.status]}`;
    const isDone = task.status === 'done';
    const addSub = () => {
      if (!subtaskDraft.trim()) return;
      onUpdateTask({
        ...task,
        subtasks: [...task.subtasks, { id: uid('st'), title: subtaskDraft.trim(), done: false }],
      });
      setSubtaskDraft('');
    };

    body = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11 }}>
          <button
            type="button"
            className={`check-box ${isDone ? 'checked' : ''}`}
            style={{ marginTop: 4 }}
            onClick={() => onToggleTask(task.id)}
            aria-label={`Toggle ${task.title}`}
          >
            {isDone && <IconCheckAnimated size={12} />}
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 className="display-sm" style={{ lineHeight: 1.25 }}>
              <span className={`task-title-wrap ${isDone ? 'done' : ''}`}>{task.title}</span>
            </h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {courseName(task.courseId) && <span className="tag">{courseName(task.courseId)}</span>}
              <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                {isDone ? 'Completed' : formatRelativeDay(task.dueDate)} · {task.estMinutes}m
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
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
        </div>

        <div>
          <label className="field-label">Notes</label>
          {task.notes?.startsWith('From note: ') && (
            <button
              type="button"
              className="font-mono"
              style={{ fontSize: 11.5, color: 'var(--accent-ink)', marginBottom: 6, textDecoration: 'underline', textUnderlineOffset: 3 }}
              onClick={() => {
                const title = task.notes!.slice('From note: '.length).split('\n')[0].trim();
                onClose();
                onOpenNoteByTitle(title);
              }}
            >
              Open source note: {task.notes.slice('From note: '.length).split('\n')[0].trim()}
            </button>
          )}
          <textarea
            className="field-textarea"
            rows={3}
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
                  onClick={() =>
                    onUpdateTask({
                      ...task,
                      subtasks: task.subtasks.map((s) => (s.id === st.id ? { ...s, done: !s.done } : s)),
                    })
                  }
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
                  onClick={() =>
                    onUpdateTask({
                      ...task,
                      subtasks: task.subtasks.filter((s) => s.id !== st.id),
                    })
                  }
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
              value={subtaskDraft}
              onChange={(e) => setSubtaskDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addSub();
                }
              }}
            />
            <button type="button" className="btn btn-xs" onClick={addSub}>
              Add
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 10, borderTop: '1px solid var(--rule-soft)', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-xs btn-soft"
            style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)' }}
            onClick={() => {
              onDeleteTask(task.id);
              onClose();
            }}
          >
            <IconTrash size={12} /> Delete
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            {!isDone && (
              <>
                <button type="button" className="btn btn-xs btn-accent" onClick={() => onStartFocus(task)}>
                  ▶ Focus
                </button>
                <button type="button" className="btn btn-xs btn-primary" onClick={() => onScheduleTask(task)}>
                  Block time
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  } else {
    const note = notes.find((n) => n.id === target.noteId);
    if (!note) return null;
    headingEyebrow = note.folderPath ? `Vault · /${note.folderPath}` : 'Vault · Note';
    body = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
          <h2 className="display-sm" style={{ lineHeight: 1.2 }}>{note.title}</h2>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => {
                onClose();
                onOpenNoteInVault(note.id, true);
              }}
            >
              <IconEdit size={12} /> Edit in Vault
            </button>
          </div>
        </div>
        <div style={{ fontSize: 15, paddingTop: 6 }}>
          <MarkdownNote
            content={note.content}
            onToggleCheckbox={(lineIdx) => {
              const lines = note.content.split('\n');
              const line = lines[lineIdx];
              if (!line) return;
              lines[lineIdx] = /\[x\]/i.test(line)
                ? line.replace(/\[[xX]\]/, '[ ]')
                : line.replace(/\[\s\]/, '[x]');
              onSaveNote({ ...note, content: lines.join('\n'), updatedAt: new Date().toISOString() });
            }}
            onOpenWikilink={(t) => {
              onOpenWikilink(t);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="backdrop backdrop-right peek-backdrop" onClick={onClose}>
      <aside
        className="drawer-panel peek-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Quick peek"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--rule-soft)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span className="eyebrow">{headingEyebrow}</span>
          <button type="button" onClick={onClose} aria-label="Close peek" style={{ padding: 4 }}>
            <IconX size={18} />
          </button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 22px 28px' }}>{body}</div>
      </aside>
    </div>
  );
};
