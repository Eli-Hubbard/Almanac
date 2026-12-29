import React, { useEffect, useState } from 'react';
import { TriageCard } from '../lib/creativeFeatures';
import { IconCheck, IconX } from './Icons';

interface TriageStackModalProps {
  open: boolean;
  deck: TriageCard[];
  onClose: () => void;
  onFinish: () => void;
  onAction: (card: TriageCard, action: 'today' | 'push' | 'done') => void;
}

export const TriageStackModal: React.FC<TriageStackModalProps> = ({
  open,
  deck,
  onClose,
  onFinish,
  onAction,
}) => {
  const [idx, setIdx] = useState(0);
  const [cleared, setCleared] = useState(0);

  useEffect(() => {
    if (!open) return;
    setIdx(0);
    setCleared(0);
  }, [open]);

  const current = deck[idx];

  const act = (action: 'today' | 'push' | 'done') => {
    if (!current) return;
    onAction(current, action);
    setCleared((c) => c + 1);
    if (idx + 1 >= deck.length) {
      onFinish();
      setIdx(deck.length);
    } else {
      setIdx((i) => i + 1);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (current && e.key === 'ArrowLeft') act('push');
      else if (current && e.key === 'ArrowRight') act('done');
      else if (current && e.key === 'ArrowUp') act('today');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, current, idx, deck.length]);

  if (!open) return null;

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Morning Triage Stack"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 460 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>
            Morning Triage · {Math.min(idx + 1, Math.max(1, deck.length))}/{Math.max(1, deck.length)}
          </span>
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={16} />
          </button>
        </div>

        {/* Progress pips */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 18 }}>
          {deck.map((c, i) => (
            <span
              key={c.id}
              style={{
                flex: 1,
                height: 3,
                borderRadius: 999,
                background: i < idx ? 'var(--accent)' : i === idx ? 'var(--ink)' : 'var(--rule-soft)',
                transition: 'background-color 200ms var(--ease-lux)',
              }}
            />
          ))}
        </div>

        {!current ? (
          <div style={{ textAlign: 'center', padding: '26px 10px' }}>
            <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--accent-wash)', color: 'var(--accent-ink)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
              <IconCheck size={18} />
            </div>
            <h3 className="display-sm" style={{ marginBottom: 6 }}>Desk cleared.</h3>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginBottom: 16 }}>
              {cleared > 0 ? `Triaged ${cleared} item${cleared === 1 ? '' : 's'} — ready for deep work.` : 'Nothing urgent waiting on your desk this morning.'}
            </p>
            <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
              Back to Desk
            </button>
          </div>
        ) : (
          <div>
            <div
              style={{
                background: 'var(--paper-card)',
                border: '1px solid var(--rule-soft)',
                borderTop: '2px solid var(--accent)',
                borderRadius: 'var(--radius-lg)',
                padding: '24px 22px',
                minHeight: 168,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 10,
                boxShadow: 'var(--shadow-soft)',
              }}
            >
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="tag tag-accent">{current.badge}</span>
                <span className="eyebrow" style={{ fontSize: 9.5 }}>{current.kind}</span>
              </div>
              <h3 className="display-sm" style={{ lineHeight: 1.25 }}>{current.title}</h3>
              <p style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>{current.subtitle}</p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn btn-sm btn-soft" onClick={() => act('push')}>
                ← Tomorrow
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => act('today')}>
                ↑ Today
              </button>
              <button type="button" className="btn btn-sm btn-accent" onClick={() => act('done')}>
                Done →
              </button>
            </div>
            <div className="font-mono" style={{ textAlign: 'center', fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 9 }}>
              Keys: ← Push · ↑ Keep today · → Done
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
