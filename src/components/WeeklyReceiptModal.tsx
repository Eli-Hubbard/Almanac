import React, { useEffect } from 'react';
import { AlmanacState } from '../types';
import { buildWeeklyReceipt, receiptToMarkdown } from '../lib/creativeFeatures';
import { IconCopy, IconPrint, IconX } from './Icons';

interface WeeklyReceiptModalProps {
  open: boolean;
  state: AlmanacState;
  onClose: () => void;
  onSaveAsNote: (title: string, markdown: string) => void;
  onShowToast: (text: string) => void;
}

export const WeeklyReceiptModal: React.FC<WeeklyReceiptModalProps> = ({
  open,
  state,
  onClose,
  onSaveAsNote,
  onShowToast,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const r = buildWeeklyReceipt(state);
  const md = receiptToMarkdown(r);
  const hrs = (r.focusMinutes / 60).toFixed(1);

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Weekly Study Receipt"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 410, padding: '22px 24px' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>End-of-Week Receipt</span>
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={16} />
          </button>
        </div>

        <div
          className="font-mono"
          style={{
            background: 'var(--paper-card)',
            borderTop: '2px dashed var(--rule-strong)',
            borderBottom: '2px dashed var(--rule-strong)',
            padding: '18px 16px',
            fontSize: 12.5,
            lineHeight: 1.75,
            color: 'var(--ink)',
          }}
        >
          <div style={{ textAlign: 'center', marginBottom: 12 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, letterSpacing: '-0.02em' }}>
              Almanac<span style={{ color: 'var(--accent)' }}>.</span>
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
              {r.weekStart} — {r.weekEnd}
            </div>
          </div>

          {[
            ['FOCUS LOGGED', `${r.focusMinutes}m (${hrs}h)`],
            ['CARDS REVIEWED', `${r.cardsReviewed}`],
            ['TASKS COMPLETED', `${r.tasksCompleted}`],
            ['EMAILS CLEARED', `${r.emailsCleared}`],
            ['EXAM REHEARSALS', `${r.rehearsalsTaken}`],
            ['BUSIEST COURSE', r.busiestCourse],
            ['CURRENT STREAK', `${r.streakDays}d`],
          ].map(([lbl, val]) => (
            <div key={lbl} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, borderBottom: '1px dotted var(--rule-soft)', padding: '3px 0' }}>
              <span style={{ color: 'var(--ink-muted)', fontSize: 11 }}>{lbl}</span>
              <span className="tabular" style={{ fontWeight: 600 }}>{val}</span>
            </div>
          ))}

          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--rule)', fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
            <strong style={{ color: 'var(--accent-ink)' }}>NEXT: </strong>
            {r.tip}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            style={{ flex: 1 }}
            onClick={() => {
              onSaveAsNote(`Weekly Receipt ${r.weekStart}`, md);
              onClose();
            }}
          >
            Save to Vault
          </button>
          <button
            type="button"
            className="btn btn-sm btn-soft"
            onClick={() => {
              navigator.clipboard?.writeText(md).then(() => onShowToast('Copied receipt Markdown.'));
            }}
          >
            <IconCopy size={13} /> Copy
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => window.print()} aria-label="Print receipt">
            <IconPrint size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};
