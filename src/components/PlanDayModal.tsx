import React, { useState } from 'react';
import { CalendarEvent, ProposedBlock, SchedulePreferences, TaskItem } from '../types';
import { planStudyAndFreeTime } from '../agents/calendarAgent';
import { addDays, formatDateShort, formatDuration, formatMin, minToTimeInput, timeInputToMin, todayKey } from '../lib/date';
import { IconX } from './Icons';

interface PlanDayModalProps {
  open: boolean;
  initialDate?: string;
  prefs: SchedulePreferences;
  events: CalendarEvent[];
  tasks: TaskItem[];
  onClose: () => void;
  onSaveMealPrefs: (next: Partial<SchedulePreferences>) => void;
  onApplyPlan: (blocks: ProposedBlock[]) => void;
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
}) => {
  const today = todayKey();
  const [date, setDate] = useState(initialDate ?? today);
  const [skipLunch, setSkipLunch] = useState(false);
  const [lunchStart, setLunchStart] = useState(prefs.lunchStartMin);
  const [lunchDur, setLunchDur] = useState(Math.max(30, prefs.lunchEndMin - prefs.lunchStartMin));
  const [skipDinner, setSkipDinner] = useState(false);
  const [dinnerStart, setDinnerStart] = useState(prefs.dinnerStartMin);
  const [dinnerDur, setDinnerDur] = useState(Math.max(30, prefs.dinnerEndMin - prefs.dinnerStartMin));
  const [freeTarget, setFreeTarget] = useState(prefs.dailyFreeTargetMin);
  const [addMealMarkers, setAddMealMarkers] = useState(true);
  const [draft, setDraft] = useState<ProposedBlock[] | null>(null);

  if (!open) return null;

  const lunchWindow = skipLunch ? null : { startMin: lunchStart, endMin: lunchStart + lunchDur };
  const dinnerWindow = skipDinner ? null : { startMin: dinnerStart, endMin: dinnerStart + dinnerDur };

  const buildDraft = () => {
    onSaveMealPrefs({
      ...(lunchWindow ? { lunchStartMin: lunchWindow.startMin, lunchEndMin: lunchWindow.endMin } : {}),
      ...(dinnerWindow ? { dinnerStartMin: dinnerWindow.startMin, dinnerEndMin: dinnerWindow.endMin } : {}),
      dailyFreeTargetMin: freeTarget,
    });
    const proposed = planStudyAndFreeTime(tasks, events, date, prefs, {
      reserveFreeMin: freeTarget,
      maxStudyBlocks: 4,
      lunchWindow,
      dinnerWindow,
      includeMealBlocks: addMealMarkers,
    });
    setDraft(proposed);
  };

  const handleConfirm = () => {
    if (!draft || draft.length === 0) return;
    onApplyPlan(draft);
    setDraft(null);
    onClose();
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 18 }}>
          <div>
            <div className="eyebrow" style={{ color: 'var(--accent-ink)', marginBottom: 4 }}>
              Timekeeper
            </div>
            <h2 className="display-sm">{draft ? `Draft schedule · ${formatDateShort(date)}` : 'Plan my day'}</h2>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginTop: 3 }}>
              {draft
                ? 'Look over the meal windows, homework blocks, and downtime before adding them.'
                : 'Tell me when you want to eat lunch and dinner, and I’ll fit your homework and free time around them.'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ padding: 4 }}>
            <IconX size={18} />
          </button>
        </div>

        {!draft ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* Day selector */}
            <div>
              <label className="field-label">Day to plan</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`chip-btn ${date === today ? 'active' : ''}`}
                  onClick={() => setDate(today)}
                >
                  Today
                </button>
                <button
                  type="button"
                  className={`chip-btn ${date === addDays(today, 1) ? 'active' : ''}`}
                  onClick={() => setDate(addDays(today, 1))}
                >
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
            </div>

            {/* Lunch */}
            <div style={{ border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)', padding: '14px 15px', background: 'var(--paper-elevated)' }}>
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
            <div style={{ border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)', padding: '14px 15px', background: 'var(--paper-elevated)' }}>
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

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 6 }}>
              <button type="button" className="btn btn-sm btn-soft" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={buildDraft}>
                Draft schedule
              </button>
            </div>
          </div>
        ) : (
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
              <button type="button" className="btn btn-sm btn-soft" onClick={() => setDraft(null)}>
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
