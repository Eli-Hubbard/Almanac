import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Course,
  FsrsRating,
  NoteItem,
  OcclusionPlate,
  OcclusionRect,
  StudyCard,
  StudyState,
} from '../../types';
import { createNewFsrs, isCardDue, previewIntervals, reviewFsrs } from '../../lib/fsrs';
import { BlurtResult, evaluateBlurt, extractNoteConcepts } from '../../lib/studyEngine';
import { deleteFileBlob, getFileBlob, putFileBlob } from '../../lib/storage';
import { uid } from '../../lib/date';
import { playCardFlip, playStampMark } from '../../lib/libraryAudio';
import {
  IconBook,
  IconCheck,
  IconClock,
  IconEdit,
  IconPause,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconUpload,
  IconX,
} from '../Icons';

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const RATING_OPTIONS: Array<{ rating: FsrsRating; label: string; hint: string; color: string }> = [
  { rating: 1, label: 'Again', hint: 'Missed', color: '#c24930' },
  { rating: 2, label: 'Hard', hint: 'Shaky', color: '#b3731f' },
  { rating: 3, label: 'Good', hint: 'Solid', color: '#3e8a64' },
  { rating: 4, label: 'Easy', hint: 'Instant', color: '#2f6b9a' },
];

function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function fileBaseTitle(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim() || 'Untitled Plate';
}

function loadImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = {
        width: img.naturalWidth || img.width || 1200,
        height: img.naturalHeight || img.height || 800,
      };
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 1200, height: 800 });
    };
    img.src = url;
  });
}

// ============================================================================
// BlurtTab — Recall Sheet: hide a note, type what you remember & check gaps
// ============================================================================

export interface BlurtTabProps {
  notes: NoteItem[];
  courses: Course[];
  onAddCards: (cards: StudyCard[]) => void;
  onLogActivity: (entry: { minutes: number; cardsReviewed: number; courseId?: string; kind: 'blurt' }) => void;
  onOpenNote?: (noteId: string) => void;
  onShowToast: (text: string) => void;
}

type BlurtMode = 'blank' | 'cues';

export const BlurtTab: React.FC<BlurtTabProps> = ({
  notes,
  courses,
  onAddCards,
  onLogActivity,
  onOpenNote,
  onShowToast,
}) => {
  const courseMap = useMemo(() => {
    const map = new Map<string, Course>();
    for (const c of courses) map.set(c.id, c);
    return map;
  }, [courses]);

  const groupedNotes = useMemo(() => {
    const sorted = [...notes].sort((a, b) => a.title.localeCompare(b.title));
    const groups: Array<{ key: string; label: string; items: NoteItem[] }> = [];
    const byCourse = new Map<string, NoteItem[]>();
    const unfiled: NoteItem[] = [];

    for (const note of sorted) {
      if (note.courseId && courseMap.has(note.courseId)) {
        const list = byCourse.get(note.courseId) ?? [];
        list.push(note);
        byCourse.set(note.courseId, list);
      } else {
        unfiled.push(note);
      }
    }

    for (const c of courses) {
      const items = byCourse.get(c.id);
      if (items && items.length > 0) {
        groups.push({ key: c.id, label: `${c.code} — ${c.name}`, items });
      }
    }
    if (unfiled.length > 0) {
      groups.push({ key: '__unfiled', label: 'General & Unfiled', items: unfiled });
    }
    return groups;
  }, [notes, courses, courseMap]);

  const [selectedNoteId, setSelectedNoteId] = useState<string>(() => notes[0]?.id ?? '');
  const [mode, setMode] = useState<BlurtMode>('blank');
  const [draft, setDraft] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerActive, setTimerActive] = useState(false);
  const [result, setResult] = useState<BlurtResult | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [savedForAttempt, setSavedForAttempt] = useState(false);

  // Keep selection valid if notes list changes
  const activeNote = useMemo(() => {
    if (notes.length === 0) return null;
    return notes.find((n) => n.id === selectedNoteId) ?? notes[0];
  }, [notes, selectedNoteId]);

  useEffect(() => {
    if (activeNote && activeNote.id !== selectedNoteId) {
      setSelectedNoteId(activeNote.id);
    }
  }, [activeNote, selectedNoteId]);

  // Reset sheet when switching notes
  const handleSelectNote = useCallback((nextId: string) => {
    setSelectedNoteId(nextId);
    setDraft('');
    setElapsedSec(0);
    setTimerActive(false);
    setResult(null);
    setShowOriginal(false);
    setSavedForAttempt(false);
  }, []);

  // Soft elapsed timer ticking once per second while active and ungraded
  useEffect(() => {
    if (!timerActive || result) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerActive, result]);

  const headingCues = useMemo(() => {
    if (!activeNote) return [];
    return extractNoteConcepts(activeNote).filter((c) => c.kind === 'heading');
  }, [activeNote]);

  const wordCount = useMemo(() => countWords(draft), [draft]);
  const matchedConcepts = useMemo(() => (result ? result.concepts.filter((c) => c.matched) : []), [result]);
  const missedConcepts = useMemo(() => (result ? result.missedTerms : []), [result]);

  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setDraft(val);
    if (!timerActive && !result && val.length > 0) {
      setTimerActive(true);
    }
  };

  const handleGrade = () => {
    if (!activeNote) return;
    if (!draft.trim()) {
      onShowToast('Write a few remembered lines before checking your Recall Sheet.');
      return;
    }
    const graded = evaluateBlurt(activeNote, draft);
    playStampMark();
    setResult(graded);
    setTimerActive(false);
    setSavedForAttempt(false);
    const loggedMinutes = Math.max(1, Math.round(elapsedSec / 60));
    onLogActivity({
      minutes: loggedMinutes,
      cardsReviewed: graded.matchedCount,
      courseId: activeNote.courseId,
      kind: 'blurt',
    });
  };

  const handleSaveMissedCards = () => {
    if (!activeNote || !result || result.missedTerms.length === 0 || savedForAttempt) return;
    const newCards: StudyCard[] = result.missedTerms.map((concept, idx) => ({
      id: uid('sc'),
      front:
        concept.kind === 'heading'
          ? `${concept.label} — explain key points`
          : concept.label,
      back: concept.snippet && concept.snippet !== concept.label ? concept.snippet : concept.label,
      kind: 'blurt',
      sourceNoteId: activeNote.id,
      sourceNoteTitle: activeNote.title,
      courseId: activeNote.courseId,
      folderPath: activeNote.folderPath ?? '',
      tags: activeNote.tags,
      fsrs: createNewFsrs(),
      starred: false,
      orderIndex: idx,
    }));
    onAddCards(newCards);
    setSavedForAttempt(true);
    playStampMark();
    onShowToast(
      `Saved ${newCards.length} missed ${newCards.length === 1 ? 'concept' : 'concepts'} to Card Stacks.`
    );
  };

  const handleTryAgain = () => {
    setDraft('');
    setElapsedSec(0);
    setTimerActive(false);
    setResult(null);
    setShowOriginal(false);
    setSavedForAttempt(false);
  };

  if (notes.length === 0 || !activeNote) {
    return (
      <div
        className="study-blurt-empty"
        style={{
          background: 'var(--paper-card)',
          border: '1px solid var(--rule)',
          borderRadius: 'var(--radius-lg)',
          padding: '48px 28px',
          textAlign: 'center',
          maxWidth: 640,
          margin: '24px auto',
          boxShadow: 'var(--shadow-soft)',
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: '50%',
            background: 'var(--paper-tint)',
            border: '1px solid var(--rule)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--ink-muted)',
            marginBottom: 14,
          }}
        >
          <IconBook size={20} />
        </div>
        <h3
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: 24,
            fontWeight: 500,
            margin: '0 0 8px',
            color: 'var(--ink)',
          }}
        >
          No Vault notes for Recall Sheet yet
        </h3>
        <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: 14, lineHeight: 1.55 }}>
          Hide a note, type what you remember &amp; check gaps in red ink. Create or connect a note in your Vault with headings, bold terms, or highlights to get started.
        </p>
      </div>
    );
  }

  const activeCourse = activeNote.courseId ? courseMap.get(activeNote.courseId) : undefined;

  return (
    <div
      className="study-blurt-wrap"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        maxWidth: 1080,
        margin: '0 auto',
      }}
    >
      {/* Compact Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 500, margin: 0, color: 'var(--ink)' }}>
          Recall Sheet
        </h2>
        <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
          Hide a note, type what you remember &amp; check gaps in red ink
        </span>
      </div>

      {/* Top Toolbar */}
      <div
        className="study-blurt-toolbar"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '14px 16px',
          background: 'var(--paper-card)',
          border: '1px solid var(--rule)',
          borderRadius: 'var(--radius)',
          boxShadow: 'var(--shadow-soft)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: '1 1 280px' }}>
          <label
            htmlFor="blurt-note-select"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: 'var(--ink-faint)',
            }}
          >
            Sheet
          </label>
          <select
            id="blurt-note-select"
            className="study-blurt-select"
            value={activeNote.id}
            onChange={(e) => handleSelectNote(e.target.value)}
            style={{
              flex: '1 1 220px',
              maxWidth: 420,
              background: 'var(--paper-elevated)',
              color: 'var(--ink)',
              border: '1px solid var(--rule-strong)',
              borderRadius: 'var(--radius-sm)',
              padding: '8px 10px',
              fontFamily: 'var(--font-sans)',
              fontSize: 13.5,
            }}
          >
            {groupedNotes.map((group) => (
              <optgroup key={group.key} label={group.label}>
                {group.items.map((note) => {
                  const course = note.courseId ? courseMap.get(note.courseId) : undefined;
                  return (
                    <option key={note.id} value={note.id}>
                      {course ? `[${course.code}] ` : ''}
                      {note.title}
                    </option>
                  );
                })}
              </optgroup>
            ))}
          </select>
        </div>

        {/* Mode Toggle */}
        <div
          className="study-blurt-mode-toggle"
          role="group"
          aria-label="Recall Sheet mode"
          style={{
            display: 'inline-flex',
            background: 'var(--paper-tint)',
            border: '1px solid var(--rule)',
            borderRadius: 'var(--radius-pill)',
            padding: 3,
            gap: 2,
          }}
        >
          <button
            type="button"
            onClick={() => setMode('blank')}
            style={{
              border: 'none',
              borderRadius: 'var(--radius-pill)',
              padding: '6px 13px',
              fontSize: 12.5,
              fontWeight: mode === 'blank' ? 600 : 500,
              background: mode === 'blank' ? 'var(--paper-elevated)' : 'transparent',
              color: mode === 'blank' ? 'var(--ink)' : 'var(--ink-muted)',
              boxShadow: mode === 'blank' ? 'var(--shadow-soft)' : 'none',
              cursor: 'pointer',
              transition: 'all 160ms var(--ease)',
            }}
          >
            Blank Sheet
          </button>
          <button
            type="button"
            onClick={() => setMode('cues')}
            style={{
              border: 'none',
              borderRadius: 'var(--radius-pill)',
              padding: '6px 13px',
              fontSize: 12.5,
              fontWeight: mode === 'cues' ? 600 : 500,
              background: mode === 'cues' ? 'var(--paper-elevated)' : 'transparent',
              color: mode === 'cues' ? 'var(--ink)' : 'var(--ink-muted)',
              boxShadow: mode === 'cues' ? 'var(--shadow-soft)' : 'none',
              cursor: 'pointer',
              transition: 'all 160ms var(--ease)',
            }}
          >
            Heading Cues
          </button>
        </div>

        {/* Soft Elapsed Timer + Word Count */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            color: 'var(--ink-muted)',
          }}
        >
          <span
            title="Elapsed writing time"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 9px',
              background: 'var(--paper-tint)',
              border: '1px solid var(--rule-soft)',
              borderRadius: 'var(--radius-sm)',
              color: timerActive ? 'var(--accent-ink)' : 'var(--ink-muted)',
            }}
          >
            <IconClock size={13} />
            {formatElapsed(elapsedSec)}
          </span>
          {!result && (elapsedSec > 0 || timerActive) && (
            <button
              type="button"
              onClick={() => setTimerActive((prev) => !prev)}
              title={timerActive ? 'Pause timer' : 'Resume timer'}
              style={{
                border: '1px solid var(--rule)',
                background: 'var(--paper-elevated)',
                color: 'var(--ink-muted)',
                borderRadius: 'var(--radius-sm)',
                width: 28,
                height: 28,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              {timerActive ? <IconPause size={12} /> : <IconPlay size={12} />}
            </button>
          )}
          <span style={{ color: 'var(--ink-faint)' }}>
            {wordCount} {wordCount === 1 ? 'word' : 'words'}
          </span>
        </div>
      </div>

      {/* Main Writing Sheet (before grading) */}
      {!result && (
        <div
          className="study-blurt-stage"
          style={{
            display: 'grid',
            gridTemplateColumns: mode === 'cues' ? 'minmax(220px, 280px) minmax(0, 1fr)' : 'minmax(0, 1fr)',
            gap: 16,
            alignItems: 'stretch',
          }}
        >
          {mode === 'cues' && (
            <aside
              className="study-blurt-cues"
              style={{
                background: 'var(--paper-tint)',
                border: '1px solid var(--rule)',
                borderRadius: 'var(--radius)',
                padding: '18px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10.5,
                  textTransform: 'uppercase',
                  letterSpacing: '0.1em',
                  color: 'var(--ink-faint)',
                  borderBottom: '1px solid var(--rule)',
                  paddingBottom: 8,
                }}
              >
                Cornell Cue Column
              </div>
              {headingCues.length > 0 ? (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {headingCues.map((cue, idx) => (
                    <li
                      key={`${cue.label}-${idx}`}
                      style={{
                        fontFamily: 'var(--font-display)',
                        fontSize: 15,
                        lineHeight: 1.38,
                        color: 'var(--ink)',
                        paddingLeft: 10,
                        borderLeft: '2px solid var(--accent)',
                      }}
                    >
                      {cue.label}
                    </li>
                  ))}
                </ul>
              ) : (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
                  No <code>##</code> or <code>###</code> headings found in this note. Try <strong>Blank Sheet</strong> mode or add section headings to the note.
                </p>
              )}
            </aside>
          )}

          <div
            className="study-blurt-sheet"
            style={{
              background: 'var(--paper-card)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-lg)',
              boxShadow: 'var(--shadow-soft)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '16px 22px 12px',
                borderBottom: '1px solid var(--rule-soft)',
                display: 'flex',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10.5,
                    letterSpacing: '0.09em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-faint)',
                    marginBottom: 2,
                  }}
                >
                  {activeCourse ? `${activeCourse.code} · ` : ''}
                  {mode === 'blank' ? 'Note hidden — recall from memory' : 'Heading cues visible — body hidden'}
                </div>
                <h3
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: 22,
                    fontWeight: 500,
                    margin: 0,
                    color: 'var(--ink)',
                  }}
                >
                  {activeNote.title}
                </h3>
              </div>
              {onOpenNote && (
                <button
                  type="button"
                  onClick={() => onOpenNote(activeNote.id)}
                  style={{
                    border: '1px solid var(--rule)',
                    background: 'transparent',
                    color: 'var(--ink-muted)',
                    borderRadius: 'var(--radius-pill)',
                    padding: '5px 11px',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Open in Vault
                </button>
              )}
            </div>

            <textarea
              className="study-blurt-textarea"
              value={draft}
              onChange={handleDraftChange}
              placeholder="Write everything you remember before peeking…"
              spellCheck
              style={{
                width: '100%',
                minHeight: 330,
                resize: 'vertical',
                border: 'none',
                outline: 'none',
                padding: '20px 24px',
                fontFamily: 'var(--font-display)',
                fontSize: 16.5,
                lineHeight: '28px',
                color: 'var(--ink)',
                background:
                  'repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, var(--rule-soft) 27px, var(--rule-soft) 28px)',
                backgroundColor: 'var(--paper-card)',
                backgroundPositionY: '19px',
                boxSizing: 'border-box',
              }}
            />

            <div
              style={{
                padding: '13px 20px',
                borderTop: '1px solid var(--rule)',
                background: 'var(--paper-elevated)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                Grading compares your draft against headings, bold terms, and highlights locally.
              </span>
              <button
                type="button"
                className="study-blurt-grade-btn"
                onClick={handleGrade}
                disabled={!draft.trim()}
                style={{
                  border: 'none',
                  background: draft.trim() ? 'var(--accent)' : 'var(--paper-deep)',
                  color: draft.trim() ? '#fffaf6' : 'var(--ink-faint)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '9px 18px',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 13.5,
                  fontWeight: 600,
                  letterSpacing: '0.01em',
                  cursor: draft.trim() ? 'pointer' : 'not-allowed',
                  transition: 'all 160ms var(--ease)',
                }}
              >
                Check Gaps in Red Ink
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Results View */}
      {result && (
        <div
          className="study-blurt-results"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          {/* Score Seal Header */}
          <div
            style={{
              background: 'var(--paper-card)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-lg)',
              padding: '22px 24px',
              boxShadow: 'var(--shadow-soft)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 18,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
              <div
                style={{
                  minWidth: 108,
                  padding: '12px 16px',
                  borderRadius: 'var(--radius)',
                  border: '1.5px solid rgba(194, 73, 48, 0.45)',
                  background: 'rgba(194, 73, 48, 0.08)',
                  textAlign: 'center',
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: 38,
                    fontWeight: 600,
                    lineHeight: 1,
                    color: 'var(--ink)',
                  }}
                >
                  {result.totalCount > 0 ? `${result.scorePct}%` : '—'}
                </div>
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10.5,
                    letterSpacing: '0.09em',
                    textTransform: 'uppercase',
                    color: '#c24930',
                    marginTop: 5,
                  }}
                >
                  Recalled
                </div>
              </div>

              <div>
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-faint)',
                    marginBottom: 4,
                  }}
                >
                  {activeCourse ? `${activeCourse.code} · ` : ''}
                  {formatElapsed(elapsedSec)} elapsed · {wordCount} words
                </div>
                <h3
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: 23,
                    fontWeight: 500,
                    margin: '0 0 4px',
                    color: 'var(--ink)',
                  }}
                >
                  {activeNote.title}
                </h3>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-muted)' }}>
                  {result.totalCount > 0
                    ? `${result.matchedCount} of ${result.totalCount} key concepts recalled from memory.`
                    : 'No structured headings, bold terms, or highlights were detected in this note.'}
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              {missedConcepts.length > 0 && (
                <button
                  type="button"
                  className="study-blurt-save-cards-btn"
                  onClick={handleSaveMissedCards}
                  disabled={savedForAttempt}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    border: 'none',
                    borderRadius: 'var(--radius-sm)',
                    padding: '9px 15px',
                    background: savedForAttempt ? 'rgba(62, 138, 100, 0.16)' : 'var(--accent)',
                    color: savedForAttempt ? '#3e8a64' : '#fffaf6',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: savedForAttempt ? 'default' : 'pointer',
                  }}
                >
                  {savedForAttempt ? <IconCheck size={14} /> : <IconPlus size={14} />}
                  {savedForAttempt
                    ? `Saved ${missedConcepts.length} to Card Stacks`
                    : `Save missed to Card Stacks (${missedConcepts.length})`}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowOriginal((prev) => !prev)}
                style={{
                  border: '1px solid var(--rule-strong)',
                  background: showOriginal ? 'var(--paper-tint)' : 'var(--paper-elevated)',
                  color: 'var(--ink)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 13px',
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                {showOriginal ? 'Hide original note' : 'Toggle original note'}
              </button>

              <button
                type="button"
                onClick={handleTryAgain}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  border: '1px solid var(--rule)',
                  background: 'transparent',
                  color: 'var(--ink-muted)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 12px',
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                <IconRefresh size={13} />
                Try again
              </button>

              {onOpenNote && (
                <button
                  type="button"
                  onClick={() => onOpenNote(activeNote.id)}
                  style={{
                    border: '1px solid var(--rule)',
                    background: 'transparent',
                    color: 'var(--ink-muted)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px 12px',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  Open in Vault
                </button>
              )}
            </div>
          </div>

          {/* Matched Concepts */}
          <div
            style={{
              background: 'var(--paper-card)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius)',
              padding: '18px 20px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginBottom: 12,
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#3e8a64',
              }}
            >
              <IconCheck size={13} />
              Matched Concepts ({matchedConcepts.length})
            </div>
            {matchedConcepts.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {matchedConcepts.map((c, idx) => (
                  <span
                    key={`${c.label}-${idx}`}
                    className="study-blurt-pill matched"
                    title={c.snippet}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '5px 11px',
                      borderRadius: 'var(--radius-pill)',
                      background: 'rgba(62, 138, 100, 0.13)',
                      border: '1px solid rgba(62, 138, 100, 0.36)',
                      color: 'var(--ink)',
                      fontSize: 13,
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: '#3e8a64',
                        flexShrink: 0,
                      }}
                    />
                    {c.label}
                  </span>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
                No concepts matched this pass — review the red-pen items below and run another sheet.
              </p>
            )}
          </div>

          {/* Missed Concepts (Red Librarian Ink) */}
          <div
            style={{
              background: 'var(--paper-card)',
              border: '1px solid rgba(194, 73, 48, 0.28)',
              borderRadius: 'var(--radius)',
              padding: '18px 20px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginBottom: 12,
                flexWrap: 'wrap',
              }}
            >
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: '#c24930',
                }}
              >
                Red-Pen Missed Concepts ({missedConcepts.length})
              </div>
              {missedConcepts.length === 0 && result.totalCount > 0 && (
                <span style={{ fontSize: 12.5, color: '#3e8a64', fontWeight: 500 }}>
                  Clean sweep — every tracked concept recalled.
                </span>
              )}
            </div>

            {missedConcepts.length > 0 ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                  gap: 10,
                }}
              >
                {missedConcepts.map((c, idx) => (
                  <div
                    key={`${c.label}-${idx}`}
                    className="study-blurt-pill missed"
                    style={{
                      background: 'rgba(194, 73, 48, 0.08)',
                      border: '1px solid rgba(194, 73, 48, 0.34)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '11px 13px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <strong
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontSize: 15.5,
                          fontWeight: 600,
                          color: 'var(--ink)',
                        }}
                      >
                        {c.label}
                      </strong>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          color: '#c24930',
                          padding: '2px 6px',
                          borderRadius: 'var(--radius-pill)',
                          border: '1px solid rgba(194, 73, 48, 0.35)',
                          flexShrink: 0,
                        }}
                      >
                        {c.kind}
                      </span>
                    </div>
                    {c.snippet && (
                      <p
                        style={{
                          margin: 0,
                          fontSize: 12.5,
                          lineHeight: 1.48,
                          color: 'var(--ink-muted)',
                        }}
                      >
                        {c.snippet}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-muted)' }}>
                {result.totalCount > 0
                  ? 'Nothing left in the margins this time.'
                  : 'Add headings or bold definitions to your note so Recall Sheet can check them.'}
              </p>
            )}
          </div>

          {/* Optional Side-by-Side Original Note Comparison */}
          {showOriginal && (
            <div
              className="study-blurt-compare"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                gap: 14,
              }}
            >
              <div
                style={{
                  background: 'var(--paper-card)',
                  border: '1px solid var(--rule)',
                  borderRadius: 'var(--radius)',
                  padding: '16px 18px',
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10.5,
                    letterSpacing: '0.09em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-faint)',
                    marginBottom: 10,
                    paddingBottom: 6,
                    borderBottom: '1px solid var(--rule-soft)',
                  }}
                >
                  Your Recall Draft
                </div>
                <pre
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    fontFamily: 'var(--font-display)',
                    fontSize: 14.5,
                    lineHeight: 1.6,
                    color: 'var(--ink)',
                  }}
                >
                  {draft}
                </pre>
              </div>
              <div
                style={{
                  background: 'var(--paper-tint)',
                  border: '1px solid var(--rule)',
                  borderRadius: 'var(--radius)',
                  padding: '16px 18px',
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10.5,
                    letterSpacing: '0.09em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-faint)',
                    marginBottom: 10,
                    paddingBottom: 6,
                    borderBottom: '1px solid var(--rule)',
                  }}
                >
                  Original Vault Note
                </div>
                <pre
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12.5,
                    lineHeight: 1.62,
                    color: 'var(--ink)',
                    maxHeight: 420,
                    overflowY: 'auto',
                  }}
                >
                  {activeNote.content}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// PlatesTab — Trace Plates Diagram Hide-and-Quiz (100% local IndexedDB)
// ============================================================================

const SAMPLE_PLANT_CELL_WIDTH = 1000;
const SAMPLE_PLANT_CELL_HEIGHT = 650;

const SAMPLE_PLANT_CELL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SAMPLE_PLANT_CELL_WIDTH}" height="${SAMPLE_PLANT_CELL_HEIGHT}" viewBox="0 0 ${SAMPLE_PLANT_CELL_WIDTH} ${SAMPLE_PLANT_CELL_HEIGHT}">
  <rect x="0" y="0" width="1000" height="650" fill="#fbf8f1"/>
  <rect x="16" y="16" width="968" height="618" rx="14" fill="none" stroke="#e2d9c6" stroke-width="2"/>
  <text x="500" y="64" text-anchor="middle" font-family="Georgia, serif" font-size="30" font-weight="600" fill="#2c241b">Plant Cell Structure</text>
  <text x="500" y="92" text-anchor="middle" font-family="ui-monospace, monospace" font-size="13" letter-spacing="1.2" fill="#7c7060">SAMPLE TRACE PLATE · DIAGRAM HIDE-AND-QUIZ</text>

  <!-- Outer Cell Wall -->
  <rect x="280" y="128" width="440" height="444" rx="58" fill="#dce9d2" stroke="#53784a" stroke-width="16"/>
  <!-- Inner Cell Membrane -->
  <rect x="304" y="152" width="392" height="396" rx="44" fill="#f1f6ea" stroke="#7ea270" stroke-width="4" stroke-dasharray="10 6"/>

  <!-- Central Vacuole -->
  <path d="M472 192 C580 182, 650 225, 652 318 C654 378, 594 398, 526 392 C480 388, 466 330, 456 266 C450 225, 452 194, 472 192 Z" fill="#d7eceb" stroke="#6aa0a2" stroke-width="3.5"/>
  <text x="556" y="302" text-anchor="middle" font-family="Georgia, serif" font-size="16" fill="#437072" font-style="italic">Central Vacuole</text>

  <!-- Nucleus & Nucleolus -->
  <ellipse cx="422" cy="390" rx="70" ry="60" fill="#ecc4ba" stroke="#a65745" stroke-width="4"/>
  <circle cx="408" cy="382" r="24" fill="#c97462" stroke="#8f4536" stroke-width="2.5"/>
  <circle cx="456" cy="368" r="5" fill="#8f4536" opacity="0.5"/>
  <circle cx="448" cy="416" r="4" fill="#8f4536" opacity="0.5"/>

  <!-- Chloroplast (top right) -->
  <g transform="translate(604 226) rotate(-16)">
    <ellipse cx="0" cy="0" rx="54" ry="27" fill="#8cc07c" stroke="#3f6e36" stroke-width="3.5"/>
    <ellipse cx="-20" cy="0" rx="9" ry="16" fill="#4c8441"/>
    <ellipse cx="0" cy="0" rx="9" ry="18" fill="#4c8441"/>
    <ellipse cx="20" cy="0" rx="9" ry="16" fill="#4c8441"/>
    <line x1="-29" y1="0" x2="29" y2="0" stroke="#2f5627" stroke-width="2"/>
  </g>

  <!-- Chloroplast (secondary decorative) -->
  <g transform="translate(382 224) rotate(22)" opacity="0.88">
    <ellipse cx="0" cy="0" rx="38" ry="19" fill="#9cc98d" stroke="#4d7a44" stroke-width="2.5"/>
    <ellipse cx="-14" cy="0" rx="6" ry="11" fill="#588e4d"/>
    <ellipse cx="0" cy="0" rx="6" ry="12" fill="#588e4d"/>
    <ellipse cx="14" cy="0" rx="6" ry="11" fill="#588e4d"/>
  </g>

  <!-- Mitochondria (bottom right) -->
  <g transform="translate(596 462) rotate(12)">
    <ellipse cx="0" cy="0" rx="56" ry="27" fill="#f0c78b" stroke="#9e6424" stroke-width="3.5"/>
    <path d="M-38 -2 Q-26 -18 -14 0 T10 0 T34 0" fill="none" stroke="#9e6424" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M-32 8 Q-20 18 -8 6 T16 8 T38 2" fill="none" stroke="#9e6424" stroke-width="2.5" stroke-linecap="round" opacity="0.7"/>
  </g>

  <!-- Subtle cytoplasm dots -->
  <g fill="#7c966e" opacity="0.45">
    <circle cx="348" cy="296" r="3"/>
    <circle cx="366" cy="316" r="2.5"/>
    <circle cx="512" cy="496" r="3"/>
    <circle cx="486" cy="518" r="2.5"/>
    <circle cx="652" cy="388" r="3"/>
    <circle cx="634" cy="522" r="2.5"/>
    <circle cx="342" cy="476" r="3"/>
    <circle cx="536" cy="180" r="2.5"/>
  </g>

  <!-- Leader lines -->
  <g stroke="#4c4338" stroke-width="2.5" stroke-linecap="round">
    <line x1="226" y1="198" x2="284" y2="198"/>
    <circle cx="284" cy="198" r="5" fill="#c94a22" stroke="#fbf8f1" stroke-width="1.5"/>

    <line x1="226" y1="408" x2="354" y2="392"/>
    <circle cx="354" cy="392" r="5" fill="#c94a22" stroke="#fbf8f1" stroke-width="1.5"/>

    <line x1="774" y1="213" x2="656" y2="222"/>
    <circle cx="656" cy="222" r="5" fill="#c94a22" stroke="#fbf8f1" stroke-width="1.5"/>

    <line x1="774" y1="438" x2="650" y2="462"/>
    <circle cx="650" cy="462" r="5" fill="#c94a22" stroke="#fbf8f1" stroke-width="1.5"/>
  </g>

  <!-- Label Boxes -->
  <g font-family="Georgia, serif" font-size="22" font-weight="600" fill="#2c241b">
    <rect x="36" y="170" width="190" height="56" rx="8" fill="#ffffff" stroke="#c9bba2" stroke-width="2"/>
    <text x="131" y="206" text-anchor="middle">Cell Wall</text>

    <rect x="36" y="380" width="190" height="56" rx="8" fill="#ffffff" stroke="#c9bba2" stroke-width="2"/>
    <text x="131" y="416" text-anchor="middle">Nucleus</text>

    <rect x="774" y="185" width="190" height="56" rx="8" fill="#ffffff" stroke="#c9bba2" stroke-width="2"/>
    <text x="869" y="221" text-anchor="middle">Chloroplast</text>

    <rect x="774" y="410" width="190" height="56" rx="8" fill="#ffffff" stroke="#c9bba2" stroke-width="2"/>
    <text x="869" y="446" text-anchor="middle">Mitochondria</text>
  </g>

  <text x="500" y="610" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="13" fill="#7c7060">Try Quiz Mode to reveal one hidden label at a time, or drag across Central Vacuole to add a 5th cover.</text>
</svg>`;

const SAMPLE_PLANT_CELL_STARTER_RECTS = [
  { label: 'Cell Wall', x: 0.032, y: 0.255, w: 0.198, h: 0.098 },
  { label: 'Nucleus', x: 0.032, y: 0.578, w: 0.198, h: 0.098 },
  { label: 'Chloroplast', x: 0.77, y: 0.278, w: 0.198, h: 0.098 },
  { label: 'Mitochondria', x: 0.77, y: 0.625, w: 0.198, h: 0.098 },
];

const TRACE_PLATES_STEPS = [
  {
    num: '1',
    title: 'Upload any diagram',
    detail: 'Anatomy, circuit, map, chart, or slide screenshot',
  },
  {
    num: '2',
    title: 'Drag covers over labels',
    detail: 'Click-and-drag strips straight across the words you want to hide',
  },
  {
    num: '3',
    title: 'Quiz one cover at a time',
    detail: 'Hide All, Guess One or Hide One with spaced repetition',
  },
];

export interface PlatesTabProps {
  study: StudyState;
  courses: Course[];
  onUpdateStudy: (updater: (prev: StudyState) => StudyState) => void;
  onLogActivity: (entry: { minutes: number; cardsReviewed: number; courseId?: string; kind: 'plates' }) => void;
  onShowToast: (text: string) => void;
}

type PlateViewMode = 'edit' | 'quiz';
type OcclusionMode = 'hide_all' | 'hide_one';

interface DragDraft {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function normalizeDraftRect(draft: DragDraft): { x: number; y: number; w: number; h: number } {
  const x = Math.min(draft.startX, draft.currX);
  const y = Math.min(draft.startY, draft.currY);
  const w = Math.abs(draft.currX - draft.startX);
  const h = Math.abs(draft.currY - draft.startY);
  return { x, y, w, h };
}

export const PlatesTab: React.FC<PlatesTabProps> = ({
  study,
  courses,
  onUpdateStudy,
  onLogActivity,
  onShowToast,
}) => {
  const plates = study.plates;

  const courseMap = useMemo(() => {
    const map = new Map<string, Course>();
    for (const c of courses) map.set(c.id, c);
    return map;
  }, [courses]);

  const [selectedPlateId, setSelectedPlateId] = useState<string>(() => plates[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<PlateViewMode>('edit');
  const [occlusionMode, setOcclusionMode] = useState<OcclusionMode>('hide_all');
  const [selectedRectId, setSelectedRectId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Upload state
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCourseId, setUploadCourseId] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Object URL lifecycle for active plate blob
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobStatus, setBlobStatus] = useState<'idle' | 'loading' | 'ready' | 'missing'>('idle');

  // Pointer drawing state
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragDraft, setDragDraft] = useState<DragDraft | null>(null);

  // Quiz state
  const [quizQueue, setQuizQueue] = useState<string[]>([]);
  const [quizCursor, setQuizCursor] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [quizDone, setQuizDone] = useState(false);
  const lastLogTsRef = useRef<number>(Date.now());

  const activePlate: OcclusionPlate | null = useMemo(() => {
    if (plates.length === 0) return null;
    return plates.find((p) => p.id === selectedPlateId) ?? plates[0];
  }, [plates, selectedPlateId]);

  useEffect(() => {
    if (activePlate && activePlate.id !== selectedPlateId) {
      setSelectedPlateId(activePlate.id);
    }
    if (!activePlate && selectedPlateId) {
      setSelectedPlateId('');
    }
  }, [activePlate, selectedPlateId]);

  // Load plate image blob from IndexedDB and ALWAYS revoke object URL on cleanup
  useEffect(() => {
    if (!activePlate) {
      setBlobUrl(null);
      setBlobStatus('idle');
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    setBlobStatus('loading');
    setBlobUrl(null);

    void getFileBlob(activePlate.id).then((blob) => {
      if (cancelled) return;
      if (!blob) {
        setBlobStatus('missing');
        return;
      }
      objectUrl = URL.createObjectURL(blob);
      setBlobUrl(objectUrl);
      setBlobStatus('ready');
    });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [activePlate?.id]);

  // Build ordered quiz queue (due/new first, then earliest due date)
  const buildQuizQueue = useCallback((plate: OcclusionPlate, includeAll: boolean): string[] => {
    const now = new Date();
    const candidates = includeAll
      ? [...plate.rects]
      : plate.rects.filter((r) => r.fsrs.state === 'new' || isCardDue(r.fsrs, now));
    const pool = candidates.length > 0 ? candidates : [...plate.rects];
    pool.sort((a, b) => new Date(a.fsrs.due).getTime() - new Date(b.fsrs.due).getTime());
    return pool.map((r) => r.id);
  }, []);

  // Reset edit/quiz context when switching plates
  useEffect(() => {
    setSelectedRectId(null);
    setConfirmDeleteId(null);
    setDragDraft(null);
    setRevealed(false);
    setQuizDone(false);
    if (activePlate) {
      const q = buildQuizQueue(activePlate, false);
      setQuizQueue(q);
      setQuizCursor(0);
    } else {
      setQuizQueue([]);
      setQuizCursor(0);
    }
  }, [activePlate?.id, buildQuizQueue]);

  // Active quiz target rect
  const activeQuizRect: OcclusionRect | null = useMemo(() => {
    if (!activePlate || viewMode !== 'quiz' || quizDone) return null;
    const validIds = new Set(activePlate.rects.map((r) => r.id));
    for (let i = quizCursor; i < quizQueue.length; i++) {
      const id = quizQueue[i];
      if (validIds.has(id)) {
        return activePlate.rects.find((r) => r.id === id) ?? null;
      }
    }
    return null;
  }, [activePlate, viewMode, quizDone, quizQueue, quizCursor]);

  const activeIntervalLabels = useMemo(() => {
    if (!activeQuizRect) return null;
    return previewIntervals(activeQuizRect.fsrs, study.desiredRetention);
  }, [activeQuizRect, study.desiredRetention]);

  const dueCount = useMemo(() => {
    if (!activePlate) return 0;
    const now = new Date();
    return activePlate.rects.filter((r) => r.fsrs.state === 'new' || isCardDue(r.fsrs, now)).length;
  }, [activePlate]);

  const selectedRect = useMemo(() => {
    if (!activePlate || !selectedRectId) return null;
    return activePlate.rects.find((r) => r.id === selectedRectId) ?? null;
  }, [activePlate, selectedRectId]);

  const handleRevealStrip = useCallback(() => {
    if (viewMode !== 'quiz' || !activeQuizRect || revealed) return;
    playCardFlip();
    setRevealed(true);
  }, [viewMode, activeQuizRect, revealed]);

  // Spacebar shortcut to reveal active strip during Quiz Mode
  useEffect(() => {
    if (viewMode !== 'quiz' || !activeQuizRect || revealed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      handleRevealStrip();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, activeQuizRect, revealed, handleRevealStrip]);

  // Create plate from uploaded image file
  const handleCreatePlateFromFile = async (file: File) => {
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      onShowToast('Please upload a PNG, JPEG, or WebP diagram image.');
      return;
    }
    setUploading(true);
    try {
      const plateId = uid('pl');
      const stored = await putFileBlob(plateId, file);
      if (!stored) {
        onShowToast('Could not save image in local IndexedDB storage.');
        return;
      }
      const dims = await loadImageDimensions(file);
      const cleanTitle = uploadTitle.trim() || fileBaseTitle(file.name);
      const newPlate: OcclusionPlate = {
        id: plateId,
        title: cleanTitle,
        courseId: uploadCourseId || undefined,
        mimeType: file.type,
        width: dims.width,
        height: dims.height,
        createdAt: new Date().toISOString(),
        rects: [],
      };
      onUpdateStudy((prev) => ({
        ...prev,
        plates: [newPlate, ...prev.plates],
      }));
      setSelectedPlateId(plateId);
      setViewMode('edit');
      setShowUploadPanel(false);
      setUploadTitle('');
      onShowToast(`Added plate "${cleanTitle}". Drag across labels to place covers.`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLoadSampleDiagram = async () => {
    if (uploading) return;
    setUploading(true);
    try {
      const plateId = uid('pl');
      const blob = new Blob([SAMPLE_PLANT_CELL_SVG], { type: 'image/svg+xml' });
      const stored = await putFileBlob(plateId, blob);
      if (!stored) {
        onShowToast('Could not save sample diagram in local IndexedDB storage.');
        return;
      }
      const starterRects: OcclusionRect[] = SAMPLE_PLANT_CELL_STARTER_RECTS.map((r) => ({
        id: uid('oc'),
        label: r.label,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        fsrs: createNewFsrs(),
      }));
      const samplePlate: OcclusionPlate = {
        id: plateId,
        title: 'Plant Cell Structure (Sample)',
        courseId: uploadCourseId || undefined,
        mimeType: 'image/svg+xml',
        width: SAMPLE_PLANT_CELL_WIDTH,
        height: SAMPLE_PLANT_CELL_HEIGHT,
        createdAt: new Date().toISOString(),
        rects: starterRects,
      };
      onUpdateStudy((prev) => ({
        ...prev,
        plates: [samplePlate, ...prev.plates],
      }));
      setSelectedPlateId(plateId);
      setViewMode('edit');
      setShowUploadPanel(false);
      setSelectedRectId(null);
      onShowToast('Loaded sample Plant Cell diagram with 4 starter covers. Try Quiz Mode!');
    } finally {
      setUploading(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleCreatePlateFromFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleCreatePlateFromFile(file);
  };

  const handleEnterQuiz = () => {
    if (!activePlate) return;
    if (activePlate.rects.length === 0) {
      onShowToast('Drag at least one cover over a label before quizzing.');
      return;
    }
    const q = buildQuizQueue(activePlate, false);
    setQuizQueue(q);
    setQuizCursor(0);
    setRevealed(false);
    setQuizDone(false);
    setViewMode('quiz');
    lastLogTsRef.current = Date.now();
  };

  const handleRestartQuiz = () => {
    if (!activePlate || activePlate.rects.length === 0) return;
    const q = buildQuizQueue(activePlate, true);
    setQuizQueue(q);
    setQuizCursor(0);
    setRevealed(false);
    setQuizDone(false);
    lastLogTsRef.current = Date.now();
  };

  const handleRateRect = (rating: FsrsRating) => {
    if (!activePlate || !activeQuizRect) return;
    const outcome = reviewFsrs(activeQuizRect.fsrs, rating, study.desiredRetention);
    playStampMark();

    onUpdateStudy((prev) => ({
      ...prev,
      plates: prev.plates.map((p) =>
        p.id === activePlate.id
          ? {
              ...p,
              rects: p.rects.map((r) =>
                r.id === activeQuizRect.id ? { ...r, fsrs: outcome.next } : r
              ),
            }
          : p
      ),
    }));

    // Track elapsed real minutes without inflating logs on rapid clicks
    const nowMs = Date.now();
    const deltaMin = Math.floor((nowMs - lastLogTsRef.current) / 60_000);
    if (deltaMin >= 1) {
      lastLogTsRef.current += deltaMin * 60_000;
    }
    onLogActivity({
      minutes: deltaMin,
      cardsReviewed: 1,
      courseId: activePlate.courseId,
      kind: 'plates',
    });

    // Advance queue; if rated Again, append once to end of round
    const nextQueue = rating === 1 ? [...quizQueue, activeQuizRect.id] : quizQueue;
    const nextCursor = quizCursor + 1;
    setRevealed(false);
    if (nextCursor >= nextQueue.length) {
      setQuizQueue(nextQueue);
      setQuizCursor(nextCursor);
      setQuizDone(true);
    } else {
      setQuizQueue(nextQueue);
      setQuizCursor(nextCursor);
    }
  };

  // Pointer drawing handlers with setPointerCapture
  const getNormalizedPoint = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = overlayRef.current;
    if (!el) return null;
    const bounds = el.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      x: clamp01((clientX - bounds.left) / bounds.width),
      y: clamp01((clientY - bounds.top) / bounds.height),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (viewMode !== 'edit' || !activePlate || blobStatus !== 'ready' || e.button !== 0) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedRectId(null);
    setDragDraft({ startX: pt.x, startY: pt.y, currX: pt.x, currY: pt.y });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragDraft) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    setDragDraft((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragDraft || !activePlate) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const norm = normalizeDraftRect(dragDraft);
    setDragDraft(null);
    if (norm.w < 0.03 || norm.h < 0.03) return;

    const newRect: OcclusionRect = {
      id: uid('oc'),
      label: `Cover ${activePlate.rects.length + 1}`,
      x: norm.x,
      y: norm.y,
      w: norm.w,
      h: norm.h,
      fsrs: createNewFsrs(),
    };
    onUpdateStudy((prev) => ({
      ...prev,
      plates: prev.plates.map((p) =>
        p.id === activePlate.id ? { ...p, rects: [...p.rects, newRect] } : p
      ),
    }));
    setSelectedRectId(newRect.id);
    playCardFlip();
  };

  const handleCancelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragDraft(null);
  };

  const handleRenameRect = (rectId: string, label: string) => {
    if (!activePlate) return;
    onUpdateStudy((prev) => ({
      ...prev,
      plates: prev.plates.map((p) =>
        p.id === activePlate.id
          ? {
              ...p,
              rects: p.rects.map((r) => (r.id === rectId ? { ...r, label } : r)),
            }
          : p
      ),
    }));
  };

  const handleDeleteRect = (rectId: string) => {
    if (!activePlate) return;
    onUpdateStudy((prev) => ({
      ...prev,
      plates: prev.plates.map((p) =>
        p.id === activePlate.id ? { ...p, rects: p.rects.filter((r) => r.id !== rectId) } : p
      ),
    }));
    if (selectedRectId === rectId) setSelectedRectId(null);
    setQuizQueue((prev) => prev.filter((id) => id !== rectId));
  };

  const handleDeletePlate = async (plate: OcclusionPlate) => {
    await deleteFileBlob(plate.id);
    onUpdateStudy((prev) => ({
      ...prev,
      plates: prev.plates.filter((p) => p.id !== plate.id),
    }));
    setConfirmDeleteId(null);
    onShowToast(`Deleted plate "${plate.title}".`);
  };

  const draftPreview = dragDraft ? normalizeDraftRect(dragDraft) : null;

  const renderUploadPanel = () => (
    <div
      className="study-plate-upload"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      style={{
        background: dragOver ? 'var(--accent-wash)' : 'var(--paper-card)',
        border: `1.5px dashed ${dragOver ? 'var(--accent)' : 'var(--rule-strong)'}`,
        borderRadius: 'var(--radius-lg)',
        padding: '24px 22px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        transition: 'all 160ms var(--ease)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h4
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 19,
              fontWeight: 500,
              margin: '0 0 3px',
              color: 'var(--ink)',
            }}
          >
            Add a Diagram to Trace Plates
          </h4>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
            Stored strictly in local IndexedDB (PNG, JPEG, or WebP) — never uploaded or written to localStorage.
          </p>
        </div>
        {plates.length > 0 && (
          <button
            type="button"
            onClick={() => setShowUploadPanel(false)}
            aria-label="Close upload panel"
            style={{
              border: '1px solid var(--rule)',
              background: 'transparent',
              color: 'var(--ink-muted)',
              borderRadius: 'var(--radius-sm)',
              width: 30,
              height: 30,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <IconX size={14} />
          </button>
        )}
      </div>

      {/* Crisp 3-step How it works banner */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 10,
        }}
      >
        {TRACE_PLATES_STEPS.map((step) => (
          <div
            key={step.num}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--paper-tint)',
              border: '1px solid var(--rule-soft)',
            }}
          >
            <span
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                background: 'var(--accent-wash)',
                color: 'var(--accent-ink)',
                border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                marginTop: 1,
              }}
            >
              {step.num}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                {step.title}
              </span>
              <span style={{ fontSize: 12, lineHeight: 1.4, color: 'var(--ink-muted)' }}>
                {step.detail}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <input
          type="text"
          value={uploadTitle}
          onChange={(e) => setUploadTitle(e.target.value)}
          placeholder="Optional plate title (defaults to filename)"
          style={{
            flex: '1 1 220px',
            background: 'var(--paper-elevated)',
            color: 'var(--ink)',
            border: '1px solid var(--rule-strong)',
            borderRadius: 'var(--radius-sm)',
            padding: '8px 11px',
            fontSize: 13.5,
          }}
        />
        <select
          value={uploadCourseId}
          onChange={(e) => setUploadCourseId(e.target.value)}
          style={{
            flex: '0 1 210px',
            background: 'var(--paper-elevated)',
            color: 'var(--ink)',
            border: '1px solid var(--rule-strong)',
            borderRadius: 'var(--radius-sm)',
            padding: '8px 10px',
            fontSize: 13.5,
          }}
        >
          <option value="">No course assigned</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} — {c.name}
            </option>
          ))}
        </select>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handleFileInputChange}
          style={{ display: 'none' }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            border: 'none',
            borderRadius: 'var(--radius-sm)',
            padding: '8px 16px',
            background: 'var(--accent)',
            color: '#fffaf6',
            fontSize: 13.5,
            fontWeight: 600,
            cursor: uploading ? 'wait' : 'pointer',
          }}
        >
          <IconUpload size={14} />
          {uploading ? 'Saving…' : 'Choose Image'}
        </button>
        <button
          type="button"
          onClick={() => void handleLoadSampleDiagram()}
          disabled={uploading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            border: '1px solid var(--rule-strong)',
            borderRadius: 'var(--radius-sm)',
            padding: '8px 14px',
            background: 'var(--paper-elevated)',
            color: 'var(--ink)',
            fontSize: 13.5,
            fontWeight: 500,
            cursor: uploading ? 'wait' : 'pointer',
          }}
        >
          <IconBook size={14} />
          Try sample diagram
        </button>
      </div>

      <div
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          color: 'var(--ink-faint)',
          letterSpacing: '0.04em',
        }}
      >
        {dragOver ? 'Release to save diagram plate locally' : 'Or drag and drop an image file anywhere onto this card.'}
      </div>
    </div>
  );

  return (
    <div
      className="study-plates-wrap"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        maxWidth: 1180,
        margin: '0 auto',
      }}
    >
      {/* Compact Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 500, margin: 0, color: 'var(--ink)' }}>
          Trace Plates
        </h2>
        <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
          Diagram hide-and-quiz: cover labels on any photo, chart, or anatomy image and test yourself
        </span>
      </div>

      {/* Top Plate Bar */}
      <div
        className="study-plates-toolbar"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '13px 16px',
          background: 'var(--paper-card)',
          border: '1px solid var(--rule)',
          borderRadius: 'var(--radius)',
          boxShadow: 'var(--shadow-soft)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setShowUploadPanel((prev) => !prev)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              border: 'none',
              borderRadius: 'var(--radius-sm)',
              padding: '7px 13px',
              background: 'var(--accent)',
              color: '#fffaf6',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <IconPlus size={14} />
            New Plate
          </button>

          {activePlate && (
            <div
              role="group"
              aria-label="Plate view mode"
              style={{
                display: 'inline-flex',
                background: 'var(--paper-tint)',
                border: '1px solid var(--rule)',
                borderRadius: 'var(--radius-pill)',
                padding: 3,
                gap: 2,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setViewMode('edit');
                  setRevealed(false);
                }}
                style={{
                  border: 'none',
                  borderRadius: 'var(--radius-pill)',
                  padding: '5px 12px',
                  fontSize: 12.5,
                  fontWeight: viewMode === 'edit' ? 600 : 500,
                  background: viewMode === 'edit' ? 'var(--paper-elevated)' : 'transparent',
                  color: viewMode === 'edit' ? 'var(--ink)' : 'var(--ink-muted)',
                  boxShadow: viewMode === 'edit' ? 'var(--shadow-soft)' : 'none',
                  cursor: 'pointer',
                }}
              >
                Edit Covers
              </button>
              <button
                type="button"
                onClick={handleEnterQuiz}
                style={{
                  border: 'none',
                  borderRadius: 'var(--radius-pill)',
                  padding: '5px 12px',
                  fontSize: 12.5,
                  fontWeight: viewMode === 'quiz' ? 600 : 500,
                  background: viewMode === 'quiz' ? 'var(--paper-elevated)' : 'transparent',
                  color: viewMode === 'quiz' ? 'var(--ink)' : 'var(--ink-muted)',
                  boxShadow: viewMode === 'quiz' ? 'var(--shadow-soft)' : 'none',
                  cursor: 'pointer',
                }}
              >
                Quiz Mode{dueCount > 0 ? ` (${dueCount})` : ''}
              </button>
            </div>
          )}
        </div>

        {activePlate && viewMode === 'quiz' && (
          <div
            role="group"
            aria-label="Occlusion strategy"
            style={{
              display: 'inline-flex',
              background: 'var(--paper-tint)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-pill)',
              padding: 3,
              gap: 2,
            }}
          >
            <button
              type="button"
              onClick={() => setOcclusionMode('hide_all')}
              style={{
                border: 'none',
                borderRadius: 'var(--radius-pill)',
                padding: '5px 11px',
                fontSize: 12,
                fontWeight: occlusionMode === 'hide_all' ? 600 : 500,
                background: occlusionMode === 'hide_all' ? 'var(--paper-elevated)' : 'transparent',
                color: occlusionMode === 'hide_all' ? 'var(--ink)' : 'var(--ink-muted)',
                cursor: 'pointer',
              }}
            >
              Hide All, Guess One
            </button>
            <button
              type="button"
              onClick={() => setOcclusionMode('hide_one')}
              style={{
                border: 'none',
                borderRadius: 'var(--radius-pill)',
                padding: '5px 11px',
                fontSize: 12,
                fontWeight: occlusionMode === 'hide_one' ? 600 : 500,
                background: occlusionMode === 'hide_one' ? 'var(--paper-elevated)' : 'transparent',
                color: occlusionMode === 'hide_one' ? 'var(--ink)' : 'var(--ink-muted)',
                cursor: 'pointer',
              }}
            >
              Hide One
            </button>
          </div>
        )}
      </div>

      {/* Upload Dropzone (always open when empty or toggled) */}
      {(plates.length === 0 || showUploadPanel) && renderUploadPanel()}

      {/* Main Plate Workspace */}
      {plates.length > 0 && activePlate && (
        <div
          className="study-plates-layout"
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(200px, 248px) minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Left Plate Library List */}
          <aside
            className="study-plates-list"
            style={{
              background: 'var(--paper-card)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius)',
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 10.5,
                letterSpacing: '0.09em',
                textTransform: 'uppercase',
                color: 'var(--ink-faint)',
                padding: '4px 6px 6px',
                borderBottom: '1px solid var(--rule-soft)',
              }}
            >
              Plates ({plates.length})
            </div>

            {plates.map((plate) => {
              const isSelected = plate.id === activePlate.id;
              const course = plate.courseId ? courseMap.get(plate.courseId) : undefined;
              return (
                <button
                  key={plate.id}
                  type="button"
                  onClick={() => setSelectedPlateId(plate.id)}
                  style={{
                    textAlign: 'left',
                    border: `1px solid ${isSelected ? 'var(--accent)' : 'transparent'}`,
                    background: isSelected ? 'var(--accent-wash)' : 'transparent',
                    borderRadius: 'var(--radius-sm)',
                    padding: '9px 10px',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                    transition: 'all 140ms var(--ease)',
                  }}
                >
                  <span
                    style={{
                      fontFamily: 'var(--font-sans)',
                      fontSize: 13.5,
                      fontWeight: isSelected ? 600 : 500,
                      color: 'var(--ink)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {plate.title}
                  </span>
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      color: 'var(--ink-faint)',
                    }}
                  >
                    {course ? `${course.code} · ` : ''}
                    {plate.rects.length} {plate.rects.length === 1 ? 'cover' : 'covers'}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* Right Stage: Image + Vellum Strips + Inspector/Quiz Controls */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
            <div
              className="study-plate-card"
              style={{
                background: 'var(--paper-card)',
                border: '1px solid var(--rule)',
                borderRadius: 'var(--radius-lg)',
                boxShadow: 'var(--shadow-soft)',
                overflow: 'hidden',
              }}
            >
              {/* Plate Card Header */}
              <div
                style={{
                  padding: '13px 18px',
                  borderBottom: '1px solid var(--rule-soft)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <h3
                    style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: 20,
                      fontWeight: 500,
                      margin: 0,
                      color: 'var(--ink)',
                    }}
                  >
                    {activePlate.title}
                  </h3>
                  <div
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      color: 'var(--ink-faint)',
                      marginTop: 2,
                    }}
                  >
                    {activePlate.courseId && courseMap.has(activePlate.courseId)
                      ? `${courseMap.get(activePlate.courseId)?.code} · `
                      : ''}
                    {activePlate.width}×{activePlate.height}px · {activePlate.rects.length}{' '}
                    {activePlate.rects.length === 1 ? 'cover' : 'covers'}
                    {viewMode === 'edit' ? ' · Click & drag across labels to place covers' : ''}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {confirmDeleteId === activePlate.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDeletePlate(activePlate)}
                        style={{
                          border: 'none',
                          borderRadius: 'var(--radius-sm)',
                          padding: '6px 11px',
                          background: '#c24930',
                          color: '#fffaf6',
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        style={{
                          border: '1px solid var(--rule)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '6px 10px',
                          background: 'transparent',
                          color: 'var(--ink-muted)',
                          fontSize: 12.5,
                          cursor: 'pointer',
                        }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activePlate.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        border: '1px solid var(--rule)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '6px 10px',
                        background: 'transparent',
                        color: 'var(--ink-muted)',
                        fontSize: 12.5,
                        cursor: 'pointer',
                      }}
                    >
                      <IconTrash size={13} />
                      Delete plate
                    </button>
                  )}
                </div>
              </div>

              {/* Image & Vellum Overlay Stage */}
              <div
                style={{
                  padding: 18,
                  background: 'var(--paper-tint)',
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  minHeight: 280,
                }}
              >
                {blobStatus === 'loading' && (
                  <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-muted)' }}>
                    Loading plate from local IndexedDB…
                  </p>
                )}

                {blobStatus === 'missing' && (
                  <div style={{ textAlign: 'center', maxWidth: 420, padding: '24px 12px' }}>
                    <p
                      style={{
                        fontFamily: 'var(--font-display)',
                        fontSize: 18,
                        color: 'var(--ink)',
                        margin: '0 0 6px',
                      }}
                    >
                      Local diagram image not found
                    </p>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
                      This plate&apos;s metadata exists, but its image binary is missing from this browser&apos;s IndexedDB. Delete this plate and re-upload the diagram to continue.
                    </p>
                  </div>
                )}

                {blobStatus === 'ready' && blobUrl && (
                  <div
                    ref={overlayRef}
                    className="study-plate-stage"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={finishDrag}
                    onPointerCancel={handleCancelDrag}
                    style={{
                      position: 'relative',
                      display: 'inline-block',
                      lineHeight: 0,
                      maxWidth: '100%',
                      borderRadius: 'var(--radius-sm)',
                      overflow: 'hidden',
                      border: '1px solid var(--rule-strong)',
                      boxShadow: 'var(--shadow-soft)',
                      cursor: viewMode === 'edit' ? 'crosshair' : 'default',
                      touchAction: viewMode === 'edit' ? 'none' : 'auto',
                      userSelect: 'none',
                    }}
                  >
                    <img
                      src={blobUrl}
                      alt={activePlate.title}
                      draggable={false}
                      style={{
                        display: 'block',
                        maxWidth: '100%',
                        maxHeight: '62vh',
                        width: 'auto',
                        height: 'auto',
                        pointerEvents: 'none',
                        userSelect: 'none',
                      }}
                    />

                    {/* Existing Vellum Masking Strips */}
                    {activePlate.rects.map((rect, idx) => {
                      const isTarget = viewMode === 'quiz' && activeQuizRect?.id === rect.id;
                      const isSelected = viewMode === 'edit' && selectedRectId === rect.id;

                      if (viewMode === 'quiz') {
                        const shouldCover =
                          occlusionMode === 'hide_all' ? !isTarget || !revealed : isTarget && !revealed;
                        const isRevealedTarget = isTarget && revealed;

                        if (!shouldCover && !isRevealedTarget) {
                          // Uncovered context mask in Hide One mode
                          return (
                            <div
                              key={rect.id}
                              style={{
                                position: 'absolute',
                                left: `${rect.x * 100}%`,
                                top: `${rect.y * 100}%`,
                                width: `${rect.w * 100}%`,
                                height: `${rect.h * 100}%`,
                                border: '1px dashed rgba(92, 86, 78, 0.35)',
                                borderRadius: 4,
                                pointerEvents: 'none',
                                boxSizing: 'border-box',
                              }}
                            />
                          );
                        }

                        return (
                          <button
                            key={rect.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isTarget && !revealed) handleRevealStrip();
                            }}
                            title={isTarget && !revealed ? 'Click or press Space to reveal' : rect.label}
                            style={{
                              position: 'absolute',
                              left: `${rect.x * 100}%`,
                              top: `${rect.y * 100}%`,
                              width: `${rect.w * 100}%`,
                              height: `${rect.h * 100}%`,
                              borderRadius: 4,
                              boxSizing: 'border-box',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: 2,
                              cursor: isTarget && !revealed ? 'pointer' : 'default',
                              border: isTarget
                                ? isRevealedTarget
                                  ? '2px dashed #3e8a64'
                                  : '2px solid var(--accent)'
                                : '1px solid rgba(128, 96, 52, 0.52)',
                              background: isRevealedTarget
                                ? 'rgba(62, 138, 100, 0.08)'
                                : isTarget
                                ? '#f7e0ce'
                                : '#e8dcc2',
                              color: isTarget ? '#8f2e12' : '#3d3326',
                              fontFamily: 'var(--font-mono)',
                              fontSize: 11,
                              fontWeight: isTarget ? 700 : 500,
                              boxShadow: isTarget && !isRevealedTarget
                                ? '0 0 0 3px rgba(201, 74, 34, 0.22)'
                                : 'inset 0 0 0 1px rgba(255, 252, 244, 0.55)',
                              transform: isRevealedTarget ? 'translateY(-2px)' : 'none',
                              transition: 'all 200ms var(--ease)',
                            }}
                          >
                            {isRevealedTarget ? null : isTarget ? '?' : ''}
                          </button>
                        );
                      }

                      // Edit Masks Mode
                      return (
                        <button
                          key={rect.id}
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRectId(rect.id);
                          }}
                          style={{
                            position: 'absolute',
                            left: `${rect.x * 100}%`,
                            top: `${rect.y * 100}%`,
                            width: `${rect.w * 100}%`,
                            height: `${rect.h * 100}%`,
                            borderRadius: 4,
                            boxSizing: 'border-box',
                            background: isSelected
                              ? 'rgba(247, 228, 208, 0.84)'
                              : 'rgba(236, 222, 192, 0.72)',
                            border: isSelected
                              ? '2px solid var(--accent)'
                              : '1px solid rgba(128, 96, 52, 0.62)',
                            boxShadow: isSelected
                              ? '0 0 0 2px rgba(201, 74, 34, 0.25)'
                              : 'inset 0 0 0 1px rgba(255, 252, 244, 0.5)',
                            color: '#2d2419',
                            fontFamily: 'var(--font-mono)',
                            fontSize: 10.5,
                            fontWeight: 600,
                            padding: '2px 5px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                          title={`${rect.label} (click to rename or delete)`}
                        >
                          {rect.label || idx + 1}
                        </button>
                      );
                    })}

                    {/* Live Drag Draft Strip */}
                    {draftPreview && (
                      <div
                        style={{
                          position: 'absolute',
                          left: `${draftPreview.x * 100}%`,
                          top: `${draftPreview.y * 100}%`,
                          width: `${draftPreview.w * 100}%`,
                          height: `${draftPreview.h * 100}%`,
                          background: 'rgba(242, 222, 184, 0.6)',
                          border: '1.5px dashed var(--accent)',
                          borderRadius: 4,
                          pointerEvents: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Quiz Controls Footer */}
              {viewMode === 'quiz' && (
                <div
                  className="study-plate-quiz-bar"
                  style={{
                    padding: '15px 18px',
                    borderTop: '1px solid var(--rule)',
                    background: 'var(--paper-elevated)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  {quizDone || !activeQuizRect ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 14,
                        width: '100%',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <strong
                          style={{
                            fontFamily: 'var(--font-display)',
                            fontSize: 18,
                            fontWeight: 500,
                            color: 'var(--ink)',
                          }}
                        >
                          Round complete
                        </strong>
                        <span style={{ marginLeft: 10, fontSize: 13, color: 'var(--ink-muted)' }}>
                          {dueCount === 0
                            ? 'All covers on this plate are caught up.'
                            : `${dueCount} cover${dueCount === 1 ? '' : 's'} still due.`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleRestartQuiz}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          border: '1px solid var(--rule-strong)',
                          background: 'var(--paper-card)',
                          color: 'var(--ink)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '8px 14px',
                          fontSize: 13,
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        <IconRefresh size={13} />
                        Practice all again
                      </button>
                    </div>
                  ) : !revealed ? (
                    <>
                      <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
                        <strong style={{ color: 'var(--ink)' }}>
                          Cover {Math.min(quizCursor + 1, quizQueue.length)} of {quizQueue.length}
                        </strong>{' '}
                        · Recall the highlighted terracotta cover before revealing.
                      </div>
                      <button
                        type="button"
                        className="study-plate-reveal-btn"
                        onClick={handleRevealStrip}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          border: 'none',
                          borderRadius: 'var(--radius-sm)',
                          padding: '9px 18px',
                          background: 'var(--accent)',
                          color: '#fffaf6',
                          fontSize: 13.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Reveal Cover
                        <kbd
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 10.5,
                            padding: '1px 6px',
                            borderRadius: 4,
                            background: 'rgba(255,255,255,0.2)',
                            border: '1px solid rgba(255,255,255,0.28)',
                          }}
                        >
                          Space
                        </kbd>
                      </button>
                    </>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 14,
                        width: '100%',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ fontSize: 13.5, color: 'var(--ink)' }}>
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 10.5,
                            letterSpacing: '0.08em',
                            textTransform: 'uppercase',
                            color: 'var(--ink-faint)',
                            marginRight: 8,
                          }}
                        >
                          Label
                        </span>
                        <strong>{activeQuizRect.label}</strong>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {RATING_OPTIONS.map((opt) => (
                          <button
                            key={opt.rating}
                            type="button"
                            onClick={() => handleRateRect(opt.rating)}
                            style={{
                              border: `1px solid ${opt.color}55`,
                              background: 'var(--paper-card)',
                              color: 'var(--ink)',
                              borderRadius: 'var(--radius-sm)',
                              padding: '7px 14px',
                              minWidth: 80,
                              cursor: 'pointer',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: 2,
                              transition: 'all 140ms var(--ease)',
                            }}
                          >
                            <span style={{ fontSize: 13, fontWeight: 600, color: opt.color }}>
                              {opt.label}
                            </span>
                            <span
                              style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: 10.5,
                                color: 'var(--ink-faint)',
                              }}
                            >
                              {activeIntervalLabels ? activeIntervalLabels[opt.rating] : opt.hint}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Edit Masks Inspector Bar */}
            {viewMode === 'edit' && (
              <div
                className="study-plate-inspector"
                style={{
                  background: 'var(--paper-card)',
                  border: '1px solid var(--rule)',
                  borderRadius: 'var(--radius)',
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      color: 'var(--ink-faint)',
                    }}
                  >
                    <IconEdit size={12} />
                    Hidden Label Covers ({activePlate.rects.length})
                  </div>
                  {activePlate.rects.length > 0 && (
                    <button
                      type="button"
                      onClick={handleEnterQuiz}
                      style={{
                        border: 'none',
                        borderRadius: 'var(--radius-sm)',
                        padding: '6px 12px',
                        background: 'var(--accent-wash)',
                        color: 'var(--accent-ink)',
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Start Quiz ({dueCount > 0 ? `${dueCount} due` : 'review all'})
                    </button>
                  )}
                </div>

                {selectedRect ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--accent-wash)',
                      border: '1px solid var(--accent)',
                    }}
                  >
                    <label
                      htmlFor="plate-rect-label-input"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                        color: 'var(--accent-ink)',
                      }}
                    >
                      Label
                    </label>
                    <input
                      id="plate-rect-label-input"
                      type="text"
                      value={selectedRect.label}
                      onChange={(e) => handleRenameRect(selectedRect.id, e.target.value)}
                      placeholder="Mask name or hint"
                      style={{
                        flex: '1 1 200px',
                        background: 'var(--paper-elevated)',
                        color: 'var(--ink)',
                        border: '1px solid var(--rule-strong)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '6px 10px',
                        fontSize: 13.5,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => handleDeleteRect(selectedRect.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        border: '1px solid rgba(194, 73, 48, 0.45)',
                        background: 'var(--paper-elevated)',
                        color: '#c24930',
                        borderRadius: 'var(--radius-sm)',
                        padding: '6px 11px',
                        fontSize: 12.5,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <IconTrash size={12} />
                      Remove cover
                    </button>
                  </div>
                ) : activePlate.rects.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
                    Click and drag directly over any label on the diagram above to cover it for quizzing.
                  </p>
                ) : (
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                    Click any cover on the diagram (or chip below) to rename its label or remove it.
                  </p>
                )}

                {activePlate.rects.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                    {activePlate.rects.map((rect) => {
                      const isSel = rect.id === selectedRectId;
                      return (
                        <button
                          key={rect.id}
                          type="button"
                          onClick={() => setSelectedRectId(rect.id)}
                          style={{
                            border: `1px solid ${isSel ? 'var(--accent)' : 'var(--rule)'}`,
                            background: isSel ? 'var(--accent-wash)' : 'var(--paper-elevated)',
                            color: 'var(--ink)',
                            borderRadius: 'var(--radius-pill)',
                            padding: '4px 11px',
                            fontSize: 12.5,
                            cursor: 'pointer',
                          }}
                        >
                          {rect.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
