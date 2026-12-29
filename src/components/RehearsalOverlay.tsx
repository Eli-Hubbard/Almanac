import React, { useEffect, useRef, useState } from 'react';
import { Course, RehearsalLog } from '../types';
import { todayKey, uid } from '../lib/date';
import { IconUpload, IconX } from './Icons';

interface RehearsalOverlayProps {
  open: boolean;
  courses: Course[];
  onClose: () => void;
  onSaveLog: (log: RehearsalLog, createCardsForWeakTopics: boolean) => void;
}

export const RehearsalOverlay: React.FC<RehearsalOverlayProps> = ({
  open,
  courses,
  onClose,
  onSaveLog,
}) => {
  const [phase, setPhase] = useState<'setup' | 'running' | 'review'>('setup');
  const [title, setTitle] = useState('Practice Midterm');
  const [courseId, setCourseId] = useState('');
  const [minutes, setMinutes] = useState(50);
  const [remainingSec, setRemainingSec] = useState(50 * 60);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileType, setFileType] = useState('');
  const [scorePct, setScorePct] = useState('');
  const [weakTopics, setWeakTopics] = useState('');
  const [makeCards, setMakeCards] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (fileUrl) URL.revokeObjectURL(fileUrl);
    };
  }, [fileUrl]);

  useEffect(() => {
    if (!open || phase !== 'running') return;
    const id = window.setInterval(() => {
      setRemainingSec((s) => {
        if (s <= 1) {
          setPhase('review');
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, phase]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phase !== 'running') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, phase, onClose]);

  if (!open) return null;

  const minsLeft = Math.floor(remainingSec / 60);
  const secsLeft = remainingSec % 60;
  const elapsedMin = Math.max(1, Math.round((minutes * 60 - remainingSec) / 60));

  const startExam = () => {
    setRemainingSec(Math.max(5, Math.min(240, minutes)) * 60);
    setPhase('running');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const topics = weakTopics
      .split(/[\n,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const parsedScore = scorePct.trim() ? Math.max(0, Math.min(100, Number(scorePct))) : undefined;
    onSaveLog(
      {
        id: uid('reh'),
        title: title.trim() || 'Exam Rehearsal',
        courseId: courseId || undefined,
        date: todayKey(),
        minutes: elapsedMin,
        scorePct: Number.isFinite(parsedScore) ? parsedScore : undefined,
        weakTopics: topics,
        fileName: fileName || undefined,
      },
      makeCards && topics.length > 0
    );
    setPhase('setup');
    setScorePct('');
    setWeakTopics('');
    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 140,
        background: 'var(--paper)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top quiet header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 22px',
          borderBottom: '1px solid var(--rule-soft)',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>Exam Rehearsal Mode</span>
          {phase === 'running' && (
            <span className="tag font-mono" style={{ fontSize: 10.5 }}>Hints &amp; Archivist locked</span>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Exit rehearsal">
          <IconX size={18} />
        </button>
      </div>

      {phase === 'setup' && (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div style={{ width: '100%', maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h2 className="display-md">Sit for a rehearsal.</h2>
            <p style={{ fontSize: 14, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
              Drop a past exam PDF or image beside a strict countdown clock. When time ends, log weak topics straight into Desk Ledger and Card Stacks.
            </p>
            <div>
              <label className="field-label" htmlFor="reh-title">Title</label>
              <input id="reh-title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label className="field-label" htmlFor="reh-course">Course</label>
                <select id="reh-course" className="field-select" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                  <option value="">Personal</option>
                  {courses.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="reh-mins">Duration (min)</label>
                <input
                  id="reh-mins"
                  type="number"
                  min={5}
                  max={240}
                  className="field-input"
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value) || 50)}
                />
              </div>
            </div>
            <div>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,image/*,.txt,.md"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (fileUrl) URL.revokeObjectURL(fileUrl);
                  setFileUrl(URL.createObjectURL(f));
                  setFileName(f.name);
                  setFileType(f.type);
                }}
              />
              <button type="button" className="btn btn-sm btn-soft" onClick={() => fileRef.current?.click()}>
                <IconUpload size={13} /> {fileName ? `Loaded: ${fileName}` : 'Load past exam PDF / image (optional)'}
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button type="button" className="btn btn-primary" onClick={startExam}>
                Start {minutes}m rehearsal
              </button>
              <button type="button" className="btn btn-soft" onClick={onClose}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {phase === 'running' && (
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: fileUrl ? 'minmax(0, 1.35fr) minmax(280px, 0.65fr)' : '1fr', minHeight: 0 }}>
          {fileUrl && (
            <div style={{ borderRight: '1px solid var(--rule-soft)', overflow: 'auto', background: 'var(--paper-tint)' }}>
              {fileType.startsWith('image/') ? (
                <img src={fileUrl} alt={fileName} style={{ maxWidth: '100%', display: 'block', margin: '0 auto' }} />
              ) : (
                <iframe src={fileUrl} title={fileName} style={{ width: '100%', height: '100%', border: 'none', minHeight: '75vh' }} />
              )}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 28 }}>
            <div className="eyebrow">{title}</div>
            <div className="display-lg font-mono tabular" style={{ fontSize: 'clamp(3rem, 7vw, 5.2rem)', letterSpacing: '-0.04em' }}>
              {String(minsLeft).padStart(2, '0')}:{String(secsLeft).padStart(2, '0')}
            </div>
            <p className="font-mono" style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>
              No hints. No Archivist. Stay with the paper.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setPhase('review')}>
              Finish &amp; log post-mortem
            </button>
          </div>
        </div>
      )}

      {phase === 'review' && (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <form onSubmit={handleSave} style={{ width: '100%', maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h2 className="display-md">Post-mortem</h2>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
              Logged {elapsedMin} min on <strong>{title}</strong>. Record how it went so Desk Ledger tracks your readiness.
            </p>
            <div>
              <label className="field-label" htmlFor="reh-score">Score % (optional)</label>
              <input
                id="reh-score"
                type="number"
                min={0}
                max={100}
                className="field-input"
                placeholder="e.g. 84"
                value={scorePct}
                onChange={(e) => setScorePct(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="reh-weak">Weak topics (comma or newline separated)</label>
              <textarea
                id="reh-weak"
                className="field-textarea"
                rows={3}
                placeholder="Stokes theorem bounds, Integration by parts"
                value={weakTopics}
                onChange={(e) => setWeakTopics(e.target.value)}
              />
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={makeCards} onChange={(e) => setMakeCards(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
              Create review cards in Card Stacks for each weak topic
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn btn-primary">Save rehearsal</button>
              <button type="button" className="btn btn-soft" onClick={onClose}>Discard</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
