import React from 'react';
import { IconCheck, IconExpand, IconX } from './Icons';

interface FocusTimerBarProps {
  taskTitle: string;
  secondsLeft: number;
  running: boolean;
  phase?: 'focus' | 'break';
  hasTask?: boolean;
  inLibrary?: boolean;
  onExpand?: () => void;
  onToggleRun: () => void;
  onAddMinutes: (minutes: number) => void;
  onComplete: () => void;
  onStop: () => void;
}

export const FocusTimerBar: React.FC<FocusTimerBarProps> = ({
  taskTitle,
  secondsLeft,
  running,
  phase = 'focus',
  hasTask = true,
  inLibrary = false,
  onExpand,
  onToggleRun,
  onAddMinutes,
  onComplete,
  onStop,
}) => {
  const safe = Math.max(0, secondsLeft);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  const display = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const statusLabel = !running ? 'Paused' : phase === 'break' ? 'Break' : 'Focusing';

  return (
    <div className={`focus-timer-bar ${inLibrary ? 'in-library' : ''}`} role="region" aria-label="Focus timer">
      <button
        type="button"
        onClick={onExpand}
        title="Expand study timer"
        style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, textAlign: 'left', cursor: onExpand ? 'pointer' : 'default' }}
      >
        <span className={`focus-pulse ${running ? 'running' : ''}`} aria-hidden="true" />
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow" style={{ fontSize: 9.5 }}>
            {statusLabel}
          </div>
          <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200 }}>
            {taskTitle}
          </div>
        </div>
      </button>

      <span className="font-mono tabular" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>
        {display}
      </span>

      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <button type="button" className="btn btn-xs btn-primary" onClick={onToggleRun}>
          {running ? 'Pause' : 'Resume'}
        </button>
        <button type="button" className="btn btn-xs btn-soft" onClick={() => onAddMinutes(5)}>
          +5m
        </button>
        {onExpand && (
          <button type="button" className="btn btn-xs btn-soft" onClick={onExpand} aria-label="Expand timer" title="Expand study timer">
            <IconExpand size={12} />
          </button>
        )}
        {hasTask && (
          <button type="button" className="btn btn-xs btn-accent" onClick={onComplete} title="Finish task & stop timer">
            <IconCheck size={12} /> Done
          </button>
        )}
        <button type="button" className="btn btn-xs btn-ghost" onClick={onStop} aria-label="Stop focus timer">
          <IconX size={13} />
        </button>
      </div>
    </div>
  );
};
