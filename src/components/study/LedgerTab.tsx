import React, { useEffect, useMemo, useState } from 'react';
import { Course, StudyState, TaskItem } from '../../types';
import {
  addDays,
  formatDateShort,
  formatDuration,
  parseDateKey,
  toDateKey,
  todayKey,
} from '../../lib/date';
import { isCardDue } from '../../lib/fsrs';
import { buildHeatmapData } from '../../lib/studyEngine';
import { playStampMark } from '../../lib/libraryAudio';
import { IconCheck, IconMoon } from '../Icons';

export interface LedgerTabProps {
  study: StudyState;
  courses: Course[];
  tasks: TaskItem[];
  onUpdateStudy: (updater: (prev: StudyState) => StudyState) => void;
  onShowToast: (text: string) => void;
}

const LEDGER_FALLBACK_CSS = `
@layer ledger-fallback {
  .ledger-tab {
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 4px 0 36px;
    min-width: 0;
  }

  .ledger-section {
    background: var(--paper-card);
    border: 1px solid var(--rule-soft);
    border-radius: var(--radius-lg);
    padding: clamp(18px, 3vw, 28px);
    box-shadow: var(--shadow-soft);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ledger-section-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--rule-soft);
  }

  .ledger-kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 12px;
  }

  .ledger-kpi {
    background: var(--paper-tint);
    border: 1px solid var(--rule-soft);
    border-radius: var(--radius);
    padding: 14px 16px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ledger-tone-sage {
    --ledger-tone-fg: #265942;
    --ledger-tone-bg: #e4efe9;
    --ledger-tone-border: rgba(38, 89, 66, 0.22);
  }
  :root[data-theme='dark'] .ledger-tone-sage {
    --ledger-tone-fg: #7fd1a6;
    --ledger-tone-bg: rgba(74, 158, 114, 0.14);
    --ledger-tone-border: rgba(127, 209, 166, 0.26);
  }

  .ledger-bar-track {
    width: 100%;
    height: 8px;
    border-radius: 999px;
    background: var(--paper-deep);
    overflow: hidden;
  }

  .ledger-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width 360ms var(--ease-lux);
  }

  .ledger-stamp {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 13px;
    border-radius: 6px;
    border: 1.5px solid var(--ledger-tone-border);
    outline: 1px dashed var(--ledger-tone-border);
    outline-offset: 2px;
    background: var(--ledger-tone-bg);
    color: var(--ledger-tone-fg);
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    transform: rotate(-1.5deg);
    white-space: nowrap;
  }
}
`;

export const LedgerTab: React.FC<LedgerTabProps> = ({
  study,
  courses,
  tasks,
  onUpdateStudy,
  onShowToast,
}) => {
  const today = todayKey();
  const [reflection, setReflection] = useState<string>(study.closeReflection ?? '');

  useEffect(() => {
    setReflection(study.closeReflection ?? '');
  }, [study.closeReflection]);

  const heatmap = useMemo(() => buildHeatmapData(study.logs, 91), [study.logs]);

  const courseLookup = useMemo(() => {
    const map = new Map<string, Course>();
    for (const c of courses) map.set(c.id, c);
    return map;
  }, [courses]);

  const wrapUpStats = useMemo(() => {
    let todayMinutes = 0;
    let todayCards = 0;
    for (const entry of study.logs) {
      if (entry.date === today) {
        todayMinutes += entry.minutes;
        todayCards += entry.cardsReviewed;
      }
    }

    let completedToday = 0;
    for (const task of tasks) {
      if (task.status !== 'done' || !task.completedAt) continue;
      const dt = new Date(task.completedAt);
      if (!Number.isNaN(dt.getTime()) && toDateKey(dt) === today) {
        completedToday += 1;
      }
    }

    const endOfTomorrow = parseDateKey(addDays(today, 1));
    endOfTomorrow.setHours(23, 59, 59, 999);
    const tomorrowDueCards = study.cards.filter((c) => isCardDue(c.fsrs, endOfTomorrow)).length;

    return { todayMinutes, todayCards, completedToday, tomorrowDueCards };
  }, [study.logs, study.cards, tasks, today]);

  const isClosedToday = study.lastCloseDate === today;

  const handleCloseDesk = () => {
    const trimmed = reflection.trim();
    onUpdateStudy((prev) => ({
      ...prev,
      lastCloseDate: todayKey(),
      closeReflection: trimmed,
    }));
    playStampMark();
    onShowToast('Desk closed for today.');
  };

  const maxCourseScore = Math.max(
    1,
    ...heatmap.byCourse.map((row) => row.minutes + row.cards)
  );

  return (
    <div className="ledger-tab pane-enter">
      <style>{LEDGER_FALLBACK_CSS}</style>

      {/* Section 1: 91-Day Ink Heatmap & Subject Hours */}
      <section className="ledger-section" aria-labelledby="ledger-heatmap-heading">
        <div className="ledger-section-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Desk Ledger · Rhythm</div>
            <h2
              id="ledger-heatmap-heading"
              className="display-sm"
              style={{ marginTop: 4 }}
            >
              91-day ink heatmap
            </h2>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginTop: 4 }}>
              Quietly tracks your focus blocks and card reviews across the last 13 weeks. No leaderboards.
            </p>
          </div>
          <div className="ledger-kpi-grid" style={{ width: 'min(420px, 100%)', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <div className="ledger-kpi">
              <div className="eyebrow">Streak</div>
              <div className="font-mono tabular" style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>
                {heatmap.streak}d
              </div>
            </div>
            <div className="ledger-kpi">
              <div className="eyebrow">Focus</div>
              <div className="font-mono tabular" style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>
                {formatDuration(heatmap.totalMinutes)}
              </div>
            </div>
            <div className="ledger-kpi">
              <div className="eyebrow">Cards</div>
              <div className="font-mono tabular" style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>
                {heatmap.totalCards}
              </div>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ overflowX: 'auto' }}>
            <div className="heatmap-grid" role="img" aria-label="91-day study activity heatmap">
              {Array.from({ length: 13 }, (_, colIdx) => (
                <div key={colIdx} className="heatmap-col">
                  {heatmap.grid.slice(colIdx * 7, colIdx * 7 + 7).map((day) => (
                    <div
                      key={day.date}
                      className={`heatmap-cell lvl-${day.level}`}
                      title={`${formatDateShort(day.date)}: ${formatDuration(day.minutes)} focus · ${day.cards} cards`}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="eyebrow">By Course</div>
            {heatmap.byCourse.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                Start a desk study timer or review cards to see your time split across courses.
              </p>
            ) : (
              heatmap.byCourse.map((row) => {
                const course = courseLookup.get(row.courseId);
                const label = course ? `${course.code} · ${course.name}` : 'General';
                const pct = Math.round(((row.minutes + row.cards) / maxCourseScore) * 100);
                return (
                  <div key={row.courseId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, fontSize: 12.5 }}>
                      <span style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{label}</span>
                      <span className="font-mono" style={{ fontSize: 11, color: 'var(--ink-muted)', flexShrink: 0 }}>
                        {formatDuration(row.minutes)} · {row.cards} cards
                      </span>
                    </div>
                    <div className="ledger-bar-track">
                      <div className="ledger-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Section 2: 30-Second Close the Desk Evening Wrap-Up */}
      <section className="ledger-section" aria-labelledby="ledger-close-heading">
        <div className="ledger-section-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Evening Ritual · Daily Wrap-Up</div>
            <h2
              id="ledger-close-heading"
              className="display-sm"
              style={{ marginTop: 4, display: 'inline-flex', alignItems: 'center', gap: 8 }}
            >
              <IconMoon size={18} />
              Close the Desk
            </h2>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginTop: 4 }}>
              Once logged here or on your Desk, the daily check-in tucks away until tomorrow.
            </p>
          </div>
          {isClosedToday && (
            <span className="ledger-stamp ledger-tone-sage">
              <IconCheck size={12} /> Desk closed for today
            </span>
          )}
        </div>

        <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="ledger-kpi-grid">
            <div className="ledger-kpi">
              <div className="eyebrow">Focus Today</div>
              <div className="font-mono tabular" style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>
                {formatDuration(wrapUpStats.todayMinutes)}
              </div>
            </div>
            <div className="ledger-kpi">
              <div className="eyebrow">Cards Reviewed</div>
              <div className="font-mono tabular" style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>
                {wrapUpStats.todayCards}
              </div>
            </div>
            <div className="ledger-kpi">
              <div className="eyebrow">Tasks Finished</div>
              <div className="font-mono tabular" style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>
                {wrapUpStats.completedToday}
              </div>
            </div>
            <div className="ledger-kpi">
              <div className="eyebrow">Due Tomorrow</div>
              <div className="font-mono tabular" style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>
                {wrapUpStats.tomorrowDueCards}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="ledger-reflection-input" className="field-label">
              One line on what you finished or want to recall tomorrow
            </label>
            <textarea
              id="ledger-reflection-input"
              className="field-textarea"
              rows={2}
              style={{ minHeight: 68 }}
              placeholder="e.g. Wrapped Stokes' theorem notes — drill orientation examples tomorrow morning."
              value={reflection}
              onChange={(e) => setReflection(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--ink-muted)' }}>
              <input
                type="checkbox"
                checked={study.ledgerReminderEnabled !== false}
                onChange={(e) =>
                  onUpdateStudy((prev) => ({
                    ...prev,
                    ledgerReminderEnabled: e.target.checked,
                  }))
                }
              />
              <span>Daily reminder at</span>
              <input
                type="time"
                aria-label="Daily Desk Ledger reminder time"
                className="field-input"
                style={{ width: 'auto', padding: '3px 7px', fontSize: 12 }}
                value={study.ledgerReminderTime ?? '20:00'}
                disabled={study.ledgerReminderEnabled === false}
                onChange={(e) =>
                  onUpdateStudy((prev) => ({
                    ...prev,
                    ledgerReminderTime: e.target.value || '20:00',
                    lastLedgerNotifDate: undefined,
                  }))
                }
              />
            </label>

            <button type="button" className="btn btn-primary btn-sm" onClick={handleCloseDesk}>
              {isClosedToday ? 'Update wrap-up' : 'Close the Desk'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
