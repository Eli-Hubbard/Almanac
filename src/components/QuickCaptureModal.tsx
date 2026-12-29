import React, { useEffect, useState } from 'react';
import { IconX } from './Icons';

export type QuickCaptureRoute = 'task' | 'note' | 'event';

export function detectCaptureRoute(raw: string): QuickCaptureRoute {
  const s = raw.trim().toLowerCase();
  if (/^(note|memo|idea):\s*/.test(s)) return 'note';
  if (/^(block|event|cal):\s*/.test(s) || /\b\d{1,2}(:\d{2})?\s*(am|pm)?\s*[-–to]+\s*\d{1,2}(:\d{2})?\s*(am|pm)?\b/.test(s)) {
    return 'event';
  }
  return 'task';
}

interface QuickCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (raw: string, route: QuickCaptureRoute) => void;
}

export const QuickCaptureModal: React.FC<QuickCaptureModalProps> = ({ open, onClose, onSubmit }) => {
  const [text, setText] = useState('');

  useEffect(() => {
    if (!open) return;
    setText('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const route = detectCaptureRoute(text);
  const label = route === 'note' ? 'Vault Note' : route === 'event' ? 'Calendar Block' : 'Task';

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 480, padding: '18px 20px' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>Quick Capture · ⌘J</span>
            {text.trim() && <span className="tag tag-accent font-mono" style={{ fontSize: 10 }}>→ {label}</span>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={16} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            onSubmit(text.trim(), route);
            onClose();
          }}
          style={{ display: 'flex', gap: 8 }}
        >
          <input
            autoFocus
            className="field-input"
            placeholder='"read ch 4 fri", "note: exam topics", or "block 2-3pm study"'
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="btn btn-sm btn-primary" disabled={!text.trim()}>
            Add
          </button>
        </form>
        <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 8 }}>
          Prefix <code>note:</code> for Vault, <code>block 2-3pm …</code> for Calendar, or type plain text for Tasks.
        </div>
      </div>
    </div>
  );
};
