import React, { useState } from 'react';
import { generateRoomCode, QuietRoomPeer } from '../lib/creativeFeatures';
import { IconCopy, IconX } from './Icons';

interface QuietRoomPanelProps {
  activeCode: string | null;
  peers: QuietRoomPeer[];
  onJoin: (code: string, name: string) => void;
  onLeave: () => void;
  onShowToast: (text: string) => void;
}

export const QuietRoomPanel: React.FC<QuietRoomPanelProps> = ({
  activeCode,
  peers,
  onJoin,
  onLeave,
  onShowToast,
}) => {
  const [draftCode, setDraftCode] = useState('');
  const [name, setName] = useState('You');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px', background: 'var(--paper-card)', border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)', minWidth: 245, boxShadow: 'var(--shadow-soft)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="eyebrow" style={{ color: 'var(--accent-ink)', fontSize: 10 }}>Quiet Room</span>
        {activeCode && (
          <button type="button" onClick={onLeave} aria-label="Leave quiet room" style={{ color: 'var(--ink-faint)' }}>
            <IconX size={13} />
          </button>
        )}
      </div>

      {activeCode ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span className="font-mono" style={{ fontSize: 15, fontWeight: 600, letterSpacing: '0.06em' }}>{activeCode}</span>
            <button
              type="button"
              className="btn btn-xs btn-soft"
              onClick={() => {
                const url = `${window.location.origin}/?room=${encodeURIComponent(activeCode)}`;
                navigator.clipboard?.writeText(url).then(() => onShowToast('Copied Quiet Room link.'));
              }}
            >
              <IconCopy size={11} /> Share
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            {peers.length + 1} desk{peers.length === 0 ? '' : 's'} lit (you{peers.length > 0 ? ` + ${peers.map((p) => p.name).join(', ')}` : ''})
          </div>
          <div className="font-mono" style={{ fontSize: 9.5, color: 'var(--ink-faint)', lineHeight: 1.4 }}>
            Syncs live across open browser tabs via BroadcastChannel. Cross-device presence requires a realtime backend relay.
          </div>
        </>
      ) : (
        <>
          <input
            className="field-input"
            style={{ padding: '5px 8px', fontSize: 12 }}
            placeholder="Your desk label (e.g. Eli)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              style={{ flex: 1 }}
              onClick={() => onJoin(generateRoomCode(), name.trim() || 'Reader')}
            >
              Open room
            </button>
          </div>
          <form
            style={{ display: 'flex', gap: 5 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!draftCode.trim()) return;
              onJoin(draftCode.trim().toUpperCase(), name.trim() || 'Reader');
              setDraftCode('');
            }}
          >
            <input
              className="field-input font-mono"
              style={{ padding: '4px 7px', fontSize: 11.5 }}
              placeholder="LAMP-482"
              value={draftCode}
              onChange={(e) => setDraftCode(e.target.value)}
            />
            <button type="submit" className="btn btn-xs btn-soft">Join</button>
          </form>
        </>
      )}
    </div>
  );
};
