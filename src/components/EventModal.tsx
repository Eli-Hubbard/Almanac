import React, { useEffect, useState } from 'react';
import { CalendarEvent, Course, EventCategory } from '../types';
import { findConflicts } from '../agents/calendarAgent';
import { addDays, dayOfWeekFromKey, formatMin, minToTimeInput, timeInputToMin, todayKey, uid } from '../lib/date';
import { IconTrash, IconX } from './Icons';

interface EventModalProps {
  initial: Partial<CalendarEvent> | null;
  courses: Course[];
  events: CalendarEvent[];
  onClose: () => void;
  onSave: (eventsToSave: CalendarEvent[], isEdit: boolean) => void;
  onHide?: (event: CalendarEvent) => void;
  onDelete: (id: string) => void;
}

const CATEGORIES: Array<{ id: EventCategory; label: string }> = [
  { id: 'class', label: 'Class' },
  { id: 'extracurricular', label: 'Club / Sport' },
  { id: 'study', label: 'Homework / Study' },
  { id: 'free', label: 'Free Time' },
  { id: 'exam', label: 'Exam / Deadline' },
  { id: 'personal', label: 'Personal / Meeting' },
];

const WEEKDAYS = [
  { short: 'S', full: 'Sunday' },
  { short: 'M', full: 'Monday' },
  { short: 'T', full: 'Tuesday' },
  { short: 'W', full: 'Wednesday' },
  { short: 'T', full: 'Thursday' },
  { short: 'F', full: 'Friday' },
  { short: 'S', full: 'Saturday' },
];

export const EventModal: React.FC<EventModalProps> = ({
  initial,
  courses,
  events,
  onClose,
  onSave,
  onHide,
  onDelete,
}) => {
  const isEdit = !!initial?.id;
  const [title, setTitle] = useState(initial?.title ?? '');
  const [date, setDate] = useState(initial?.date ?? todayKey());
  const [startStr, setStartStr] = useState(minToTimeInput(initial?.startMin ?? 600));
  const [endStr, setEndStr] = useState(minToTimeInput(initial?.endMin ?? 660));
  const [category, setCategory] = useState<EventCategory>(initial?.category ?? 'study');
  const [courseId, setCourseId] = useState(initial?.courseId ?? '');
  const [location, setLocation] = useState(initial?.location ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [repeatDays, setRepeatDays] = useState<number[]>(initial?.recurringDays ?? []);

  useEffect(() => {
    if (!initial) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [initial, onClose]);

  if (!initial) return null;

  const startMin = timeInputToMin(startStr);
  const rawEnd = timeInputToMin(endStr);
  const endMin = rawEnd === 0 && startMin >= 720 ? 1440 : Math.min(1440, rawEnd);
  const invalidTime = endMin <= startMin;
  const conflicts = !invalidTime ? findConflicts(events, { date, startMin, endMin, excludeId: initial.id }) : [];

  const toggleRepeatDay = (d: number) => {
    setRepeatDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || invalidTime) return;

    const base: CalendarEvent = {
      ...(isEdit ? (initial as CalendarEvent) : {}),
      id: initial.id ?? uid('ev'),
      title: title.trim(),
      date,
      startMin,
      endMin,
      category,
      courseId: courseId || undefined,
      location: location.trim() || undefined,
      notes: notes.trim() || undefined,
      source: initial.source ?? 'manual',
    };

    if (!isEdit && repeatDays.length > 0) {
      const list: CalendarEvent[] = [];
      for (let i = 0; i < 28; i++) {
        const dk = addDays(date, i);
        if (repeatDays.includes(dayOfWeekFromKey(dk))) {
          list.push({
            ...base,
            id: i === 0 ? base.id : uid('ev'),
            date: dk,
            source: 'recurring',
            recurringDays: repeatDays,
          });
        }
      }
      onSave(list.length > 0 ? list : [base], false);
    } else {
      onSave([base], isEdit);
    }
    onClose();
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label={isEdit ? 'Edit block' : 'New calendar block'} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <div>
            <h2 className="display-sm">{isEdit ? 'Edit block' : 'New calendar block'}</h2>
            {isEdit && initial.googleCalendarName && (
              <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 2 }}>
                From: {initial.googleCalendarName}{initial.googleReadOnly ? ' · view-only in Google' : ''}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div>
            <label className="field-label" htmlFor="event-title">Title</label>
            <input
              id="event-title"
              className="field-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Robotics practice, Essay draft, Rest"
              autoFocus
              required
            />
          </div>

          <div className="event-modal-times">
            <div>
              <label className="field-label" htmlFor="event-date">Date</label>
              <input id="event-date" type="date" className="field-input" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="event-start">Start</label>
              <input id="event-start" type="time" className="field-input" value={startStr} onChange={(e) => setStartStr(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="event-end">End</label>
              <input id="event-end" type="time" className="field-input" value={endStr} onChange={(e) => setEndStr(e.target.value)} />
            </div>
          </div>

          {invalidTime && (
            <div
              style={{
                border: '1px solid var(--accent)',
                background: 'var(--accent-wash)',
                padding: '8px 11px',
                fontSize: 12,
                color: 'var(--accent-ink)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              End time must be after start time.
            </div>
          )}

          {conflicts.length > 0 && (
            <div
              style={{
                border: '1px solid var(--accent)',
                background: 'var(--accent-wash)',
                padding: '8px 11px',
                fontSize: 12,
                color: 'var(--accent-ink)',
                fontFamily: 'var(--font-mono)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              Overlaps with "{conflicts[0].title}" ({formatMin(conflicts[0].startMin)}–{formatMin(conflicts[0].endMin)}).
            </div>
          )}

          <div className="event-modal-pair">
            <div>
              <label className="field-label" htmlFor="event-category">Type</label>
              <select
                id="event-category"
                className="field-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as EventCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="event-course">Course</label>
              <select id="event-course" className="field-select" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                <option value="">Personal</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="event-location">Location</label>
            <input
              id="event-location"
              className="field-input"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Room, fieldhouse, library..."
            />
          </div>

          {!isEdit && (
            <div>
              <label className="field-label">Repeat weekly (next 4 weeks)</label>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {WEEKDAYS.map((day, idx) => {
                  const active = repeatDays.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      className="repeat-day-btn"
                      aria-label={day.full}
                      aria-pressed={active}
                      onClick={() => toggleRepeatDay(idx)}
                      style={{
                        width: 34,
                        height: 34,
                        border: '1px solid var(--rule)',
                        background: active ? 'var(--ink)' : 'var(--paper)',
                        color: active ? 'var(--paper)' : 'var(--ink)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        textAlign: 'center',
                      }}
                    >
                      {day.short}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="event-notes">Notes</label>
            <textarea
              id="event-notes"
              className="field-textarea"
              rows={2}
              style={{ minHeight: 58 }}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Prep items, zoom link, reminders..."
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 8, flexWrap: 'wrap' }}>
            {isEdit && initial.id ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {onHide && (
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    onClick={() => {
                      onHide(initial as CalendarEvent);
                      onClose();
                    }}
                    title="Hide this event in Almanac without deleting it from Google Calendar"
                  >
                    Hide in Almanac
                  </button>
                )}
                {!initial.googleReadOnly && (
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)' }}
                    onClick={() => {
                      onDelete(initial.id!);
                      onClose();
                    }}
                  >
                    <IconTrash size={13} /> Delete
                  </button>
                )}
              </div>
            ) : (
              <span />
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-sm btn-soft" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={invalidTime}>
                {isEdit ? 'Save changes' : repeatDays.length > 0 ? 'Add recurring' : 'Add block'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
