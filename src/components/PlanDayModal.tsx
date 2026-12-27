import React, { useEffect, useState } from 'react';
import { CalendarEvent, ProposedBlock, SchedulePreferences, TaskItem } from '../types';
import { planStudyAndFreeTime, totalOpenMinutes } from '../agents/calendarAgent';
import { addDays, diffDays, formatDateShort, formatDuration, formatMin, formatRelativeDay, minToTimeInput, timeInputToMin, todayKey } from '../lib/date';
import { IconX } from './Icons';

interface PlanDayModalProps {
  open: boolean;
  initialDate?: string;
  prefs: SchedulePreferences;
  events: CalendarEvent[];
  tasks: TaskItem[];
  onClose: () => void;
  onSaveMealPrefs: (next: Partial<SchedulePreferences>) => void;
  onApplyPlan: (blocks: ProposedBlock[], planDate: string) => void;
  onUpdateTaskDate?: (taskId: string, dueDate: string | null) => void;
  onCompleteTask?: (taskId: string) => void;
}

const LUNCH_PRESETS = [
  { label: '11:30a', min: 690 },
  { label: '12:00p', min: 720 },
  { label: '12:30p', min: 750 },
  { label: '1:00p', min: 780 },
  { label: '1:30p', min: 810 },
];

const DINNER_PRESETS = [
  { label: '5:30p', min: 1050 },
  { label: '6:00p', min: 1080 },
  { label: '6:30p', min: 1110 },
  { label: '7:00p', min: 1140 },
  { label: '7:30p', min: 1170 },
];

export const PlanDayModal: React.FC<PlanDayModalProps> = ({
  open,
  initialDate,
  prefs,
  events,
  tasks,
  onClose,
  onSaveMealPrefs,
  onApplyPlan,
  onUpdateTaskDate,
  onCompleteTask,
}) => {
  const today = todayKey();
  const [date, setDate] = useState(initialDate ?? today);
  const [step, setStep] = useState<'ritual' | 'meals' | 'draft'>('ritual');
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => {
    const initial = tasks
      .filter((t) => t.status !== 'done' && t.dueDate && diffDays(initialDate ?? today, t.dueDate) <= 1)
      .slice(0, 4)
      .map((t) => t.id);
    return new Set(initial);
  });
  const [skipLunch, setSkipLunch] = useState(false);
  const [lunchStart, setLunchStart] = useState(prefs.lunchStartMin);
  const [lunchDur, setLunchDur] = useState(Math.max(30, prefs.lunchEndMin - prefs.lunchStartMin));
  const [skipDinner, setSkipDinner] = useState(false);
  const [dinnerStart, setDinnerStart] = useState(prefs.dinnerStartMin);
  const [dinnerDur, setDinnerDur] = useState(Math.max(30, prefs.dinnerEndMin - prefs.dinnerStartMin));
  const [freeTarget, setFreeTarget] = useState(prefs.dailyFreeTargetMin);
  const [addMealMarkers, setAddMealMarkers] = useState(true);
  const [draft, setDraft] = useState<ProposedBlock[] | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const lunchWindow = skipLunch ? null : { startMin: lunchStart, endMin: lunchStart + lunchDur };
  const dinnerWindow = skipDinner ? null : { startMin: dinnerStart, endMin: dinnerStart + dinnerDur };
  const openTasks = tasks.filter((t) => t.status !== 'done');
  const rolloverTasks = openTasks.filter((t) => t.dueDate && diffDays(date, t.dueDate) < 0);
  const focusCandidates = openTasks
    .filter((t) => !t.dueDate || diffDays(date, t.dueDate) >= 0)
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))
    .slice(0, 8);

  const selectedMin = openTasks
    .filter((t) => selectedTaskIds.has(t.id))
    .reduce((sum, t) => sum + t.estMinutes, 0);
  const effectiveCapacityPrefs: SchedulePreferences = {
    ...prefs,
    lunchStartMin: lunchWindow ? lunchWindow.startMin : 0,
    lunchEndMin: lunchWindow ? lunchWindow.endMin : 0,
    dinnerStartMin: dinnerWindow ? dinnerWindow.startMin : 0,
    dinnerEndMin: dinnerWindow ? dinnerWindow.endMin : 0,
  };
  const capacityMin = totalOpenMinutes(events, date, effectiveCapacityPrefs, date === today);
  const loadPct = capacityMin > 0 ? Math.min(100, Math.round((selectedMin / capacityMin) * 100)) : selectedMin > 0 ? 100 : 0;
  const overloaded = selectedMin > capacityMin && selectedMin > 0;

  const toggleSelectTask = (id: string) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const buildDraft = () => {
    const pickedTasks = openTasks.filter((t) => selectedTaskIds.has(t.id));
    const pool = pickedTasks.length > 0 ? pickedTasks : openTasks;
    const proposed = planStudyAndFreeTime(pool, events, date, prefs, {
      reserveFreeMin: freeTarget,
      maxStudyBlocks: Math.max(4, pickedTasks.length),
      lunchWindow,
      dinnerWindow,
      includeMealBlocks: addMealMarkers,
    });
    setDraft(proposed);
    setStep('draft');
  };

  const buildQuickDraft = () => {
    const pickedTasks = openTasks.filter((t) => selectedTaskIds.has(t.id));
    const pool = pickedTasks.length > 0 ? pickedTasks : openTasks;
    const proposed = planStudyAndFreeTime(pool, events, date, prefs, {
      reserveFreeMin: prefs.dailyFreeTargetMin,
      maxStudyBlocks: Math.max(3, pickedTasks.length),
      lunchWindow: { startMin: prefs.lunchStartMin, endMin: prefs.lunchEndMin },
      dinnerWindow: { startMin: prefs.dinnerStartMin, endMin: prefs.dinnerEndMin },
      includeMealBlocks: true,
    });
    setDraft(proposed);
    setStep('draft');
  };

  const handleConfirm = () => {
    if (!draft || draft.length === 0) return;
    onSaveMealPrefs({
      ...(lunchWindow ? { lunchStartMin: lunchWindow.startMin, lunchEndMin: lunchWindow.endMin } : {}),
      ...(dinnerWindow ? { dinnerStartMin: dinnerWindow.startMin, dinnerEndMin: dinnerWindow.endMin } : {}),
      dailyFreeTargetMin: freeTarget,
    });
    onApplyPlan(draft, date);
    setDraft(null);
    onClose();
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 590 }} role="dialog" aria-modal="true" aria-label="Daily planning ritual" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
          <div>
            <div className="eyebrow" style={{ color: 'var(--accent-ink)', marginBottom: 4 }}>
              Daily Ritual · Step {step === 'ritual' ? '1' : step === 'meals' ? '2' : '3'} of 3
            </div>
            <h2 className="display-sm">
              {step === 'ritual'
                ? `Plan ${formatDateShort(date)}`
                : step === 'meals'
                ? 'Meals & breathing room'
                : `Draft schedule · ${formatDateShort(date)}`}
            </h2>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginTop: 3 }}>
              {step === 'ritual'
                ? 'Clear overdue work and pick tasks for today’s open hours.'
                : step === 'meals'
                ? 'Set lunch, dinner, and downtime before study blocks.'
                : 'Review blocks before adding them to your calendar.'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ padding: 4 }}>
            <IconX size={18} />
          </button>
        </div>

        {/* Step 1: Rollover + Reality Check */}
        {step === 'ritual' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className={`chip-btn ${date === today ? 'active' : ''}`} onClick={() => setDate(today)}>
                Today
              </button>
              <button type="button" className={`chip-btn ${date === addDays(today, 1) ? 'active' : ''}`} onClick={() => setDate(addDays(today, 1))}>
                Tomorrow
              </button>
              <input
                type="date"
                className="field-input"
                style={{ width: 'auto', padding: '5px 9px', fontSize: 12.5 }}
                value={date}
                onChange={(e) => e.target.value && setDate(e.target.value)}
              />
            </div>

            {/* Reality Check Meter */}
            <div style={{ borderRadius: 'var(--radius)', padding: '12px 14px', background: overloaded ? 'var(--accent-wash)' : 'var(--paper-tint)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, marginBottom: 6 }} className="font-mono">
                <span style={{ color: overloaded ? 'var(--accent-ink)' : 'var(--ink)', fontWeight: 600 }}>
                  {formatDuration(selectedMin)} planned / {formatDuration(capacityMin)} open
                </span>
                <span style={{ color: overloaded ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
                  {overloaded ? 'Overbooked' : 'Realistic'}
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: 'var(--paper-deep)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${loadPct}%`,
                    height: '100%',
                    background: overloaded ? 'var(--accent)' : 'var(--ink)',
                    borderRadius: 999,
                    transition: 'width 280ms var(--ease-lux)',
                  }}
                />
              </div>
            </div>

            {rolloverTasks.length > 0 && (
              <div>
                <div className="eyebrow" style={{ color: 'var(--accent-ink)', marginBottom: 6 }}>
                  Overdue / Rollover ({rolloverTasks.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {rolloverTasks.map((t) => (
                    <div
                      key={t.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--paper-tint)',
                      }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1, cursor: 'pointer', fontSize: 13 }}>
                        <input type="checkbox" checked={selectedTaskIds.has(t.id)} onChange={() => toggleSelectTask(t.id)} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                      </label>
                      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                        {onUpdateTaskDate && (
                          <button type="button" className="btn btn-xs btn-soft" onClick={() => onUpdateTaskDate(t.id, addDays(date, 1))}>
                            Tomorrow
                          </button>
                        )}
                        {onCompleteTask && (
                          <button type="button" className="btn btn-xs btn-soft" onClick={() => onCompleteTask(t.id)}>
                            Done
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                Focus tasks for {formatDateShort(date)}
              </div>
              {focusCandidates.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>No open tasks yet — proceed to anchor meals and free time.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                  {focusCandidates.map((t) => (
                    <label
                      key={t.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: selectedTaskIds.has(t.id) ? 'var(--accent-wash)' : 'var(--paper-tint)',
                        cursor: 'pointer',
                        fontSize: 13,
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <input type="checkbox" checked={selectedTaskIds.has(t.id)} onChange={() => toggleSelectTask(t.id)} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                      </span>
                      <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', flexShrink: 0 }}>
                        {formatRelativeDay(t.dueDate)} · {t.estMinutes}m
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 4, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-accent"
                onClick={buildQuickDraft}
                title="Skip meal questions and draft right away using your defaults"
              >
                Quick plan
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm btn-soft" onClick={onClose}>
                  Cancel
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setStep('meals')}>
                  Next: Meals &amp; rest
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'meals' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

            {/* Lunch */}
            <div style={{ borderRadius: 'var(--radius)', padding: '15px 16px', background: 'var(--paper-tint)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: skipLunch ? 0 : 10 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>When do you want lunch?</span>
                <button
                  type="button"
                  className={`chip-btn ${skipLunch ? 'active-accent' : ''}`}
                  onClick={() => setSkipLunch((v) => !v)}
                >
                  {skipLunch ? 'Skipped' : 'Skip'}
                </button>
              </div>
              {!skipLunch && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {LUNCH_PRESETS.map((p) => (
                      <button
                        key={p.min}
                        type="button"
                        className={`chip-btn ${lunchStart === p.min ? 'active' : ''}`}
                        onClick={() => setLunchStart(p.min)}
                      >
                        {p.label}
                      </button>
                    ))}
                    <input
                      type="time"
                      className="field-input"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      value={minToTimeInput(lunchStart)}
                      onChange={(e) => setLunchStart(timeInputToMin(e.target.value))}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      Length:
                    </span>
                    {[30, 45, 60].map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`chip-btn ${lunchDur === d ? 'active-accent' : ''}`}
                        onClick={() => setLunchDur(d)}
                      >
                        {d}m
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Dinner */}
            <div style={{ borderRadius: 'var(--radius)', padding: '15px 16px', background: 'var(--paper-tint)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: skipDinner ? 0 : 10 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>When do you want dinner?</span>
                <button
                  type="button"
                  className={`chip-btn ${skipDinner ? 'active-accent' : ''}`}
                  onClick={() => setSkipDinner((v) => !v)}
                >
                  {skipDinner ? 'Skipped' : 'Skip'}
                </button>
              </div>
              {!skipDinner && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {DINNER_PRESETS.map((p) => (
                      <button
                        key={p.min}
                        type="button"
                        className={`chip-btn ${dinnerStart === p.min ? 'active' : ''}`}
                        onClick={() => setDinnerStart(p.min)}
                      >
                        {p.label}
                      </button>
                    ))}
                    <input
                      type="time"
                      className="field-input"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      value={minToTimeInput(dinnerStart)}
                      onChange={(e) => setDinnerStart(timeInputToMin(e.target.value))}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      Length:
                    </span>
                    {[30, 45, 60, 90].map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`chip-btn ${dinnerDur === d ? 'active-accent' : ''}`}
                        onClick={() => setDinnerDur(d)}
                      >
                        {d}m
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Evening free time */}
            <div>
              <label className="field-label">Protected free time tonight</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[0, 60, 90, 120, 150].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip-btn ${freeTarget === m ? 'active' : ''}`}
                    onClick={() => setFreeTarget(m)}
                  >
                    {m === 0 ? 'None' : formatDuration(m)}
                  </button>
                ))}
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink-muted)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={addMealMarkers}
                onChange={(e) => setAddMealMarkers(e.target.checked)}
              />
              Show Lunch and Dinner directly on the calendar grid
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, paddingTop: 6 }}>
              <button type="button" className="btn btn-sm btn-soft" onClick={() => setStep('ritual')}>
                Back
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm btn-soft" onClick={onClose}>
                  Cancel
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={buildDraft}>
                  Draft schedule
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'draft' && draft && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {draft.length === 0 ? (
              <div style={{ padding: '18px 14px', border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)', color: 'var(--ink-muted)', fontSize: 13.5 }}>
                No open windows remain on {formatDateShort(date)} with those meal times. Try another day or shorter meal breaks.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {draft.map((b) => (
                  <div
                    key={b.id}
                    className={b.category === 'free' ? 'ev-free' : 'ev-study'}
                    style={{
                      padding: '10px 12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{b.title}</div>
                      <div className="font-mono" style={{ fontSize: 10.5, opacity: 0.78, marginTop: 2 }}>
                        {b.reason}
                      </div>
                    </div>
                    <span className="font-mono tabular" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                      {formatMin(b.startMin, true)}–{formatMin(b.endMin, true)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, paddingTop: 6 }}>
              <button type="button" className="btn btn-sm btn-soft" onClick={() => setStep('meals')}>
                Adjust meals
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm btn-soft" onClick={onClose}>
                  Cancel
                </button>
                <button type="button" className="btn btn-sm btn-primary" disabled={draft.length === 0} onClick={handleConfirm}>
                  {`Apply ${draft.length} ${draft.length === 1 ? 'block' : 'blocks'}`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
