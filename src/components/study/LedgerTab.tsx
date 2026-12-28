import React, { useEffect, useMemo, useState } from 'react';
import {
  Course,
  GradeCategory,
  GradeCourseData,
  StudyState,
  TaskItem,
} from '../../types';
import {
  addDays,
  formatDateShort,
  formatDuration,
  parseDateKey,
  toDateKey,
  todayKey,
  uid,
} from '../../lib/date';
import { isCardDue } from '../../lib/fsrs';
import {
  buildHeatmapData,
  computeCourseGrade,
  ensureGradeTemplate,
} from '../../lib/studyEngine';
import { playStampMark } from '../../lib/libraryAudio';
import { IconCheck, IconMoon, IconPlus, IconTrash } from '../Icons';

export interface LedgerTabProps {
  study: StudyState;
  courses: Course[];
  tasks: TaskItem[];
  onUpdateStudy: (updater: (prev: StudyState) => StudyState) => void;
  onShowToast: (text: string) => void;
}

const TARGET_PRESETS: Array<{ label: string; value: number }> = [
  { label: '93 A', value: 93 },
  { label: '90 A-', value: 90 },
  { label: '87 B+', value: 87 },
  { label: '83 B', value: 83 },
  { label: '80 B-', value: 80 },
  { label: '73 C', value: 73 },
];

const LEDGER_FALLBACK_CSS = `
@layer ledger-fallback {
  .ledger-tab {
    display: flex;
    flex-direction: column;
    gap: 28px;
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

  .ledger-tone-amber {
    --ledger-tone-fg: #8c5a11;
    --ledger-tone-bg: #f6eedc;
    --ledger-tone-border: rgba(140, 90, 17, 0.24);
  }
  :root[data-theme='dark'] .ledger-tone-amber {
    --ledger-tone-fg: #e7bc6c;
    --ledger-tone-bg: rgba(214, 162, 66, 0.14);
    --ledger-tone-border: rgba(231, 188, 108, 0.26);
  }

  .ledger-tone-rose {
    --ledger-tone-fg: #a23b1e;
    --ledger-tone-bg: var(--accent-wash);
    --ledger-tone-border: color-mix(in srgb, var(--accent) 30%, transparent);
  }
  :root[data-theme='dark'] .ledger-tone-rose {
    --ledger-tone-fg: #f09572;
    --ledger-tone-bg: rgba(224, 99, 56, 0.14);
    --ledger-tone-border: rgba(240, 149, 114, 0.28);
  }

  .ledger-outcome-card {
    border-radius: var(--radius-lg);
    border: 1px solid var(--rule-soft);
    background: var(--paper);
    padding: clamp(16px, 2.6vw, 24px);
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 18px;
    align-items: stretch;
  }

  .ledger-solver-panel {
    border-radius: var(--radius);
    padding: 16px 18px;
    border: 1px solid var(--ledger-tone-border, var(--rule-soft));
    background: var(--ledger-tone-bg, var(--paper-tint));
    color: var(--ledger-tone-fg, var(--ink));
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ledger-cat-header {
    display: grid;
    grid-template-columns: minmax(150px, 2.2fr) minmax(72px, 0.8fr) minmax(72px, 0.8fr) minmax(72px, 0.8fr) minmax(60px, 0.65fr) 36px;
    gap: 10px;
    padding: 0 8px 8px;
    border-bottom: 1px solid var(--rule-soft);
  }

  .ledger-cat-row {
    display: grid;
    grid-template-columns: minmax(150px, 2.2fr) minmax(72px, 0.8fr) minmax(72px, 0.8fr) minmax(72px, 0.8fr) minmax(60px, 0.65fr) 36px;
    gap: 10px;
    align-items: center;
    padding: 10px 8px;
    border-bottom: 1px solid var(--rule-soft);
  }

  .ledger-cat-row:last-child {
    border-bottom: none;
  }

  .ledger-cat-footer-cell {
    display: flex;
    align-items: center;
    justify-content: flex-end;
  }

  .ledger-cat-mobile-label {
    display: none;
  }

  .ledger-warning-strip {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 9px 13px;
    border-radius: var(--radius-sm);
    background: var(--ledger-tone-bg);
    border: 1px solid var(--ledger-tone-border);
    color: var(--ledger-tone-fg);
    font-size: 12.5px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .heatmap-grid {
    display: grid;
    grid-template-rows: repeat(7, minmax(12px, 1fr));
    grid-auto-flow: column;
    grid-template-columns: repeat(13, minmax(12px, 1fr));
    gap: 4px;
    width: 100%;
    max-width: 560px;
  }

  .heatmap-cell {
    aspect-ratio: 1;
    width: 100%;
    min-width: 10px;
    border-radius: 3px;
    background: var(--paper-tint);
    box-shadow: inset 0 0 0 1px var(--rule-soft);
    transition: transform 140ms var(--ease-lux), box-shadow 140ms var(--ease-lux);
  }

  .heatmap-cell:hover {
    transform: scale(1.16);
    box-shadow: 0 0 0 1px var(--rule-strong);
    z-index: 2;
    position: relative;
  }

  .heatmap-cell.lvl-0 {
    background: var(--paper-tint);
  }
  .heatmap-cell.lvl-1 {
    background: color-mix(in srgb, var(--accent) 24%, var(--paper-tint));
    box-shadow: none;
  }
  .heatmap-cell.lvl-2 {
    background: color-mix(in srgb, var(--accent) 48%, var(--paper-tint));
    box-shadow: none;
  }
  .heatmap-cell.lvl-3 {
    background: color-mix(in srgb, var(--accent) 74%, var(--paper-tint));
    box-shadow: none;
  }
  .heatmap-cell.lvl-4 {
    background: var(--accent);
    box-shadow: none;
  }

  .ledger-bar-track {
    width: 100%;
    height: 8px;
    border-radius: 999px;
    background: var(--paper-tint);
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

  .ledger-num-input {
    padding: 8px 10px;
    font-size: 13px;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  .ledger-text-input {
    padding: 8px 10px;
    font-size: 13.5px;
  }

  @media (max-width: 720px) {
    .ledger-cat-header {
      display: none;
    }
    .ledger-cat-row {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      padding: 12px;
      border: 1px solid var(--rule-soft);
      border-radius: var(--radius);
      margin-bottom: 10px;
      background: var(--paper);
    }
    .ledger-cat-name-cell {
      grid-column: 1 / -1;
    }
    .ledger-cat-footer-cell {
      grid-column: 1 / -1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-top: 4px;
      border-top: 1px solid var(--rule-soft);
    }
    .ledger-cat-mobile-label {
      display: block;
      font-family: var(--font-sans);
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink-faint);
      margin-bottom: 4px;
    }
  }
}
`;

function parseOptionalNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, n) : null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export const LedgerTab: React.FC<LedgerTabProps> = ({
  study,
  courses,
  tasks,
  onUpdateStudy,
  onShowToast,
}) => {
  const today = todayKey();
  const [selectedCourseId, setSelectedCourseId] = useState<string>(() => courses[0]?.id ?? '');
  const [reflection, setReflection] = useState<string>(study.closeReflection ?? '');

  useEffect(() => {
    setReflection(study.closeReflection ?? '');
  }, [study.closeReflection]);

  useEffect(() => {
    if (courses.length === 0) {
      if (selectedCourseId !== '') setSelectedCourseId('');
      return;
    }
    if (!courses.some((c) => c.id === selectedCourseId)) {
      setSelectedCourseId(courses[0].id);
    }
  }, [courses, selectedCourseId]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? courses[0] ?? null,
    [courses, selectedCourseId]
  );

  // Build default template deterministically per selected course without mutating state until user edits.
  const fallbackTemplate = useMemo<GradeCourseData | null>(
    () => (activeCourse ? ensureGradeTemplate(activeCourse) : null),
    [activeCourse]
  );

  const activeGrade: GradeCourseData | null = useMemo(() => {
    if (!activeCourse) return null;
    const saved = study.grades.find((g) => g.courseId === activeCourse.id);
    return saved ?? fallbackTemplate;
  }, [activeCourse, study.grades, fallbackTemplate]);

  const gradeResult = useMemo(
    () => (activeGrade ? computeCourseGrade(activeGrade) : null),
    [activeGrade]
  );

  const updateCourseGrade = (updater: (current: GradeCourseData) => GradeCourseData) => {
    if (!activeCourse || !fallbackTemplate) return;
    onUpdateStudy((prev) => {
      const idx = prev.grades.findIndex((g) => g.courseId === activeCourse.id);
      const base = idx >= 0 ? prev.grades[idx] : fallbackTemplate;
      const updated = updater(base);
      const nextGrades =
        idx >= 0
          ? prev.grades.map((g, i) => (i === idx ? updated : g))
          : [...prev.grades, updated];
      return { ...prev, grades: nextGrades };
    });
  };

  const handleCategoryChange = (catId: string, patch: Partial<GradeCategory>) => {
    updateCourseGrade((curr) => ({
      ...curr,
      categories: curr.categories.map((cat) => (cat.id === catId ? { ...cat, ...patch } : cat)),
    }));
  };

  const handleAddCategory = () => {
    updateCourseGrade((curr) => ({
      ...curr,
      categories: [
        ...curr.categories,
        { id: uid('gc'), name: 'New category', weight: 10, earned: null, possible: 100 },
      ],
    }));
  };

  const handleRemoveCategory = (catId: string) => {
    updateCourseGrade((curr) => ({
      ...curr,
      categories: curr.categories.filter((cat) => cat.id !== catId),
    }));
  };

  // --- Section 2: 91-Day Ink Heatmap & Subject Hours ---
  const heatmap = useMemo(() => buildHeatmapData(study.logs, 91), [study.logs]);

  const courseLookup = useMemo(() => {
    const map = new Map<string, Course>();
    for (const c of courses) map.set(c.id, c);
    return map;
  }, [courses]);

  // --- Section 3: 30-Second Evening Wrap-Up ---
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
    onShowToast('Desk closed for today');
  };

  const weightSum =
    activeGrade && gradeResult ? round1(gradeResult.totalWeight + activeGrade.finalWeight) : 0;

  const solverToneClass = (() => {
    if (!gradeResult || !activeGrade || activeGrade.finalWeight <= 0 || gradeResult.gradedWeight === 0) {
      return '';
    }
    if (gradeResult.neededOnFinal === null) return '';
    if (gradeResult.neededOnFinal <= 85) return 'ledger-tone-sage';
    if (gradeResult.neededOnFinal <= 100) return 'ledger-tone-amber';
    return 'ledger-tone-rose';
  })();

  return (
    <div className="ledger-tab pane-enter">
      <style>{LEDGER_FALLBACK_CSS}</style>

      {/* Section 1: Weighted Grade Ledger & Final Exam Solver */}
      <section className="ledger-section" aria-labelledby="ledger-grades-heading">
        <div className="ledger-section-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Ledger I · Course Standing</div>
            <h2
              id="ledger-grades-heading"
              className="display-sm"
              style={{ marginTop: 4, color: 'var(--ink)' }}
            >
              Weighted Grade Ledger &amp; Final Exam Solver
            </h2>
            <p style={{ marginTop: 4, fontSize: 13.5, color: 'var(--ink-muted)', maxWidth: '62ch' }}>
              Keep a calm running estimate of each course and see exactly what score on the final
              reaches your goal. Changes are saved automatically when you edit.
            </p>
          </div>
          {activeCourse && (
            <span className="tag font-mono" style={{ alignSelf: 'center' }}>
              {activeCourse.code}
            </span>
          )}
        </div>

        {courses.length === 0 || !activeCourse || !activeGrade || !gradeResult ? (
          <div
            style={{
              marginTop: 18,
              padding: '24px 18px',
              borderRadius: 'var(--radius)',
              background: 'var(--paper-tint)',
              color: 'var(--ink-muted)',
              fontSize: 14,
              textAlign: 'center',
            }}
          >
            Add a course in Settings to start tracking weighted grades and final exam targets.
          </div>
        ) : (
          <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* Course Selector Tabs */}
            <div
              role="tablist"
              aria-label="Select course for grade ledger"
              style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
            >
              {courses.map((course) => {
                const isSelected = course.id === activeCourse.id;
                return (
                  <button
                    key={course.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`chip-btn${isSelected ? ' active' : ''}`}
                    title={course.name}
                    onClick={() => setSelectedCourseId(course.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    <span className="font-mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
                      {course.code}
                    </span>
                    <span style={{ opacity: 0.45 }} aria-hidden="true">·</span>
                    <span style={{ opacity: isSelected ? 0.92 : 0.78 }}>{course.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Target Grade & Final Exam Weight Controls */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 16,
                padding: '16px',
                borderRadius: 'var(--radius)',
                background: 'var(--paper)',
                border: '1px solid var(--rule-soft)',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <label className="field-label" htmlFor="ledger-target-grade">
                  Target Grade (%)
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    id="ledger-target-grade"
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    className="field-input ledger-num-input"
                    style={{ width: 92, flexShrink: 0 }}
                    value={activeGrade.targetGrade}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const parsed = raw === '' ? 0 : Number(raw);
                      if (!Number.isFinite(parsed)) return;
                      const clamped = Math.max(0, Math.min(100, parsed));
                      updateCourseGrade((curr) => ({ ...curr, targetGrade: clamped }));
                    }}
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {TARGET_PRESETS.map((preset) => {
                      const active = activeGrade.targetGrade === preset.value;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          className={`chip-btn${active ? ' active-accent' : ''}`}
                          style={{ padding: '4px 9px', fontSize: 11.5 }}
                          onClick={() =>
                            updateCourseGrade((curr) => ({ ...curr, targetGrade: preset.value }))
                          }
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div style={{ minWidth: 0, maxWidth: 260 }}>
                <label className="field-label" htmlFor="ledger-final-weight">
                  Final Exam Weight (%)
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    id="ledger-final-weight"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    className="field-input ledger-num-input"
                    style={{ width: 96 }}
                    value={activeGrade.finalWeight}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const parsed = raw === '' ? 0 : Number(raw);
                      if (!Number.isFinite(parsed)) return;
                      const clamped = Math.max(0, Math.min(100, parsed));
                      updateCourseGrade((curr) => ({ ...curr, finalWeight: clamped }));
                    }}
                  />
                  <span style={{ fontSize: 12.5, color: 'var(--ink-faint)' }}>
                    of course total
                  </span>
                </div>
              </div>
            </div>

            {/* Weight sum notice */}
            {weightSum !== 100 && (
              <div className="ledger-warning-strip ledger-tone-amber" role="status">
                <span>
                  Weights currently sum to{' '}
                  <strong className="font-mono">{weightSum}%</strong> (categories{' '}
                  <span className="font-mono">{round1(gradeResult.totalWeight)}%</span> + final{' '}
                  <span className="font-mono">{round1(activeGrade.finalWeight)}%</span>). Adjust to
                  100% for an exact syllabus projection.
                </span>
              </div>
            )}

            {/* Editorial Outcome Summary Card */}
            <div className="ledger-outcome-card">
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  gap: 6,
                  minWidth: 0,
                  overflowWrap: 'anywhere',
                }}
              >
                <div className="eyebrow">Current Weighted Standing</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                  <span className="display-md tabular" style={{ color: 'var(--ink)' }}>
                    {gradeResult.currentPct !== null ? `${gradeResult.currentPct.toFixed(1)}%` : '—'}
                  </span>
                  <span
                    className="tag font-mono"
                    style={{
                      fontSize: 12.5,
                      padding: '4px 11px',
                      background:
                        gradeResult.currentPct !== null ? 'var(--ink)' : 'var(--paper-tint)',
                      color:
                        gradeResult.currentPct !== null ? 'var(--paper)' : 'var(--ink-faint)',
                    }}
                  >
                    {gradeResult.letter}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                  <span className="font-mono">{round1(gradeResult.gradedWeight)}%</span> graded weight
                  recorded
                  {gradeResult.totalWeight > gradeResult.gradedWeight && (
                    <span>
                      {' '}
                      · <span className="font-mono">{round1(gradeResult.totalWeight - gradeResult.gradedWeight)}%</span>{' '}
                      still open
                    </span>
                  )}
                </div>
              </div>

              <div className={`ledger-solver-panel ${solverToneClass}`}>
                <div
                  className="eyebrow"
                  style={{ color: 'currentColor', opacity: 0.78 }}
                >
                  What do I need on the final?
                </div>

                {activeGrade.finalWeight <= 0 ? (
                  <>
                    <div className="display-sm tabular">—</div>
                    <p style={{ fontSize: 12.5, opacity: 0.85 }}>
                      Set a final exam weight above 0% to solve for your target of{' '}
                      <span className="font-mono">{activeGrade.targetGrade}%</span>.
                    </p>
                  </>
                ) : gradeResult.gradedWeight === 0 ? (
                  <>
                    <div className="display-sm tabular">—</div>
                    <p style={{ fontSize: 12.5, opacity: 0.85 }}>
                      Enter at least one graded category below to calculate the exact final score
                      needed for <span className="font-mono">{activeGrade.targetGrade}%</span>.
                    </p>
                  </>
                ) : gradeResult.neededOnFinal !== null ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                      <span className="display-md tabular">
                        {gradeResult.neededOnFinal.toFixed(1)}%
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 500, opacity: 0.86 }}>
                        for {activeGrade.targetGrade}%
                      </span>
                    </div>
                    <p style={{ fontSize: 12.5, lineHeight: 1.45, opacity: 0.9 }}>
                      {gradeResult.neededOnFinal <= 0
                        ? 'Your target is already secured — any score on the final keeps you at or above your goal.'
                        : gradeResult.neededOnFinal <= 85
                        ? 'Comfortably within reach with steady review.'
                        : gradeResult.neededOnFinal <= 100
                        ? 'High-effort target — prioritize weak cards and past midterms.'
                        : 'Over 100% is needed, which is out of reach without extra credit or adjusting the target grade.'}
                    </p>
                    {gradeResult.gradedWeight < gradeResult.totalWeight && (
                      <p style={{ fontSize: 11.5, opacity: 0.78, marginTop: 2 }}>
                        Assumes only the {round1(gradeResult.gradedWeight)}% graded weight entered so
                        far.
                      </p>
                    )}
                  </>
                ) : null}
              </div>
            </div>

            {/* Syllabus Categories Editor */}
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  marginBottom: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div className="eyebrow">Syllabus Categories</div>
                <button
                  type="button"
                  className="btn btn-sm btn-soft"
                  onClick={handleAddCategory}
                >
                  <IconPlus size={13} />
                  Add category
                </button>
              </div>

              {activeGrade.categories.length === 0 ? (
                <div
                  style={{
                    padding: '18px 14px',
                    borderRadius: 'var(--radius)',
                    background: 'var(--paper-tint)',
                    fontSize: 13.5,
                    color: 'var(--ink-muted)',
                  }}
                >
                  No categories yet. Click &ldquo;Add category&rdquo; to model your syllabus.
                </div>
              ) : (
                <div>
                  <div className="ledger-cat-header" aria-hidden="true">
                    <span className="eyebrow">Category</span>
                    <span className="eyebrow">Weight %</span>
                    <span className="eyebrow">Earned</span>
                    <span className="eyebrow">Out of</span>
                    <span className="eyebrow" style={{ textAlign: 'right' }}>
                      Score
                    </span>
                    <span />
                  </div>

                  {activeGrade.categories.map((cat) => {
                    const hasEarned =
                      cat.earned !== null && cat.earned !== undefined && !Number.isNaN(cat.earned);
                    const rowPct = hasEarned
                      ? cat.possible && cat.possible > 0
                        ? (cat.earned! / cat.possible) * 100
                        : cat.earned!
                      : null;

                    return (
                      <div key={cat.id} className="ledger-cat-row">
                        <div className="ledger-cat-name-cell" style={{ minWidth: 0 }}>
                          <span className="ledger-cat-mobile-label">Category</span>
                          <input
                            type="text"
                            aria-label="Category name"
                            className="field-input ledger-text-input"
                            value={cat.name}
                            placeholder="Category name"
                            onChange={(e) => handleCategoryChange(cat.id, { name: e.target.value })}
                          />
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <span className="ledger-cat-mobile-label">Weight %</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            aria-label={`${cat.name} weight percent`}
                            className="field-input ledger-num-input"
                            value={cat.weight}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const parsed = raw === '' ? 0 : Number(raw);
                              if (!Number.isFinite(parsed)) return;
                              handleCategoryChange(cat.id, {
                                weight: Math.max(0, Math.min(100, parsed)),
                              });
                            }}
                          />
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <span className="ledger-cat-mobile-label">Earned</span>
                          <input
                            type="number"
                            min={0}
                            step={0.5}
                            aria-label={`${cat.name} points earned`}
                            className="field-input ledger-num-input"
                            placeholder="—"
                            value={cat.earned ?? ''}
                            onChange={(e) =>
                              handleCategoryChange(cat.id, {
                                earned: parseOptionalNumber(e.target.value),
                              })
                            }
                          />
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <span className="ledger-cat-mobile-label">Out of</span>
                          <input
                            type="number"
                            min={0}
                            step={0.5}
                            aria-label={`${cat.name} points possible`}
                            className="field-input ledger-num-input"
                            placeholder="100"
                            value={cat.possible ?? ''}
                            onChange={(e) =>
                              handleCategoryChange(cat.id, {
                                possible: parseOptionalNumber(e.target.value),
                              })
                            }
                          />
                        </div>

                        <div className="ledger-cat-footer-cell">
                          <span className="ledger-cat-mobile-label" style={{ marginBottom: 0 }}>
                            Row Score
                          </span>
                          <span
                            className="font-mono tabular"
                            style={{
                              fontSize: 12.5,
                              color: rowPct !== null ? 'var(--ink)' : 'var(--ink-faint)',
                            }}
                          >
                            {rowPct !== null ? `${rowPct.toFixed(1)}%` : '—'}
                          </span>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            aria-label={`Remove ${cat.name || 'category'}`}
                            title="Remove category"
                            onClick={() => handleRemoveCategory(cat.id)}
                          >
                            <IconTrash size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Section 2: 91-Day Ink Heatmap & Subject Hours */}
      <section className="ledger-section" aria-labelledby="ledger-heatmap-heading">
        <div className="ledger-section-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Ledger II · Personal Study Log</div>
            <h2
              id="ledger-heatmap-heading"
              className="display-sm"
              style={{ marginTop: 4, color: 'var(--ink)' }}
            >
              91-Day Ink Heatmap &amp; Subject Hours
            </h2>
            <p style={{ marginTop: 4, fontSize: 13.5, color: 'var(--ink-muted)', maxWidth: '62ch' }}>
              A quiet record of your own rhythm over the past thirteen weeks — no rankings, no
              leaderboards, just ink on the page.
            </p>
          </div>
        </div>

        <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 22 }}>
          {/* Calm summary metrics */}
          <div className="ledger-kpi-grid">
            <div className="ledger-kpi">
              <div className="eyebrow">Current Streak</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {heatmap.streak} {heatmap.streak === 1 ? 'day' : 'days'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Gentle count — rests today if not yet logged
              </div>
            </div>

            <div className="ledger-kpi">
              <div className="eyebrow">Total Focus Time</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {formatDuration(heatmap.totalMinutes)}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Across all logged sessions
              </div>
            </div>

            <div className="ledger-kpi">
              <div className="eyebrow">Total Cards Reviewed</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {heatmap.totalCards.toLocaleString()}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Active recall &amp; cram reps
              </div>
            </div>
          </div>

          {/* 13-week × 7-day heatmap */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
              <div className="heatmap-grid" role="img" aria-label="91-day study activity heatmap">
                {heatmap.grid.map((day) => {
                  const cardWord = day.cards === 1 ? 'card' : 'cards';
                  const tooltip = `${formatDateShort(day.date)} · ${formatDuration(day.minutes)} focus · ${day.cards} ${cardWord} reviewed`;
                  return (
                    <div
                      key={day.date}
                      className={`heatmap-cell lvl-${day.level}`}
                      title={tooltip}
                      aria-label={tooltip}
                    />
                  );
                })}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                maxWidth: 560,
                fontSize: 11.5,
                color: 'var(--ink-faint)',
              }}
            >
              <span className="font-mono">
                {heatmap.grid.length > 0 ? formatDateShort(heatmap.grid[0].date) : ''} — Today
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span>Less</span>
                {([0, 1, 2, 3, 4] as const).map((lvl) => (
                  <span
                    key={lvl}
                    className={`heatmap-cell lvl-${lvl}`}
                    style={{ width: 11, height: 11, minWidth: 11, transform: 'none' }}
                    aria-hidden="true"
                  />
                ))}
                <span>More</span>
              </div>
            </div>
          </div>

          {/* Per-course horizontal bar chart */}
          <div
            style={{
              paddingTop: 18,
              borderTop: '1px solid var(--rule-soft)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div className="eyebrow">Share by Subject</div>
            {heatmap.byCourse.length === 0 ? (
              <p style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
                No study sessions logged yet. Completed focus timers, card reviews, blurts, and cram
                rounds will populate your subject distribution.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {heatmap.byCourse.map((row) => {
                  const isGeneral = row.courseId === '__general';
                  const course = isGeneral ? undefined : courseLookup.get(row.courseId);
                  const label = isGeneral
                    ? 'General'
                    : course
                    ? `${course.code} · ${course.name}`
                    : 'General';
                  const rawShare =
                    heatmap.totalMinutes > 0
                      ? (row.minutes / heatmap.totalMinutes) * 100
                      : heatmap.totalCards > 0
                      ? (row.cards / heatmap.totalCards) * 100
                      : 0;
                  const pct = Math.round(rawShare);
                  const barWidth =
                    row.minutes > 0 || row.cards > 0 ? Math.max(2, Math.min(100, rawShare)) : 0;

                  return (
                    <div
                      key={row.courseId}
                      style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'baseline',
                          justifyContent: 'space-between',
                          gap: 12,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span
                          style={{
                            fontSize: 13.5,
                            fontWeight: 500,
                            color: 'var(--ink)',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {label}
                        </span>
                        <span
                          className="font-mono tabular"
                          style={{ fontSize: 12, color: 'var(--ink-muted)' }}
                        >
                          {formatDuration(row.minutes)} ({pct}%) · {row.cards}{' '}
                          {row.cards === 1 ? 'card' : 'cards'}
                        </span>
                      </div>
                      <div className="ledger-bar-track" aria-hidden="true">
                        <div className="ledger-bar-fill" style={{ width: `${barWidth}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Section 3: 30-Second "Close the Desk" Evening Wrap-Up */}
      <section className="ledger-section" aria-labelledby="ledger-close-heading">
        <div className="ledger-section-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Ledger III · Evening Shutdown Ritual</div>
            <h2
              id="ledger-close-heading"
              className="display-sm"
              style={{
                marginTop: 4,
                color: 'var(--ink)',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                flexWrap: 'wrap',
              }}
            >
              <IconMoon size={18} />
              <span>30-Second &ldquo;Close the Desk&rdquo; Wrap-Up</span>
            </h2>
            <p style={{ marginTop: 4, fontSize: 13.5, color: 'var(--ink-muted)', maxWidth: '62ch' }}>
              Set a clean boundary at the end of the day: note what you moved forward, glance at
              tomorrow&rsquo;s stack, and step away.
            </p>
          </div>

          {isClosedToday && (
            <div className="ledger-stamp ledger-tone-sage" role="status">
              <IconCheck size={12} />
              <span>Desk closed for today</span>
            </div>
          )}
        </div>

        <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="ledger-kpi-grid">
            <div className="ledger-kpi">
              <div className="eyebrow">Today&rsquo;s Focus</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {formatDuration(wrapUpStats.todayMinutes)}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Logged minutes today
              </div>
            </div>

            <div className="ledger-kpi">
              <div className="eyebrow">Cards Reviewed Today</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {wrapUpStats.todayCards}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Index cards touched
              </div>
            </div>

            <div className="ledger-kpi">
              <div className="eyebrow">Tasks Completed Today</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {wrapUpStats.completedToday}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Marked done since midnight
              </div>
            </div>

            <div className="ledger-kpi">
              <div className="eyebrow">Due Tomorrow</div>
              <div className="display-sm tabular" style={{ marginTop: 6, color: 'var(--ink)' }}>
                {wrapUpStats.tomorrowDueCards}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginTop: 3 }}>
                Index cards waiting tomorrow
              </div>
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="ledger-close-reflection">
              Short Evening Note (optional)
            </label>
            <textarea
              id="ledger-close-reflection"
              className="field-textarea"
              rows={2}
              style={{ minHeight: 72 }}
              placeholder="One thing you finished or want to remember tomorrow…"
              value={reflection}
              onChange={(e) => setReflection(e.target.value)}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ fontSize: 12.5, color: 'var(--ink-faint)', overflowWrap: 'anywhere' }}>
              {isClosedToday
                ? `Stamped for ${formatDateShort(today)}. You can update your note anytime.`
                : 'Saves your note locally and marks today complete.'}
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleCloseDesk}
            >
              <IconCheck size={14} />
              <span>{isClosedToday ? 'Update Wrap-Up' : 'Close the Desk'}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
