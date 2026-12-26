import React from 'react';
import { IconCheck, IconX } from './Icons';

interface FocusTimerBarProps {
  taskTitle: string;
  secondsLeft: number;
  running: boolean;
  onToggleRun: () => void;
  onAddMinutes: (minutes: number) => void;
  onComplete: () => void;
  onStop: () => void;
}

export const FocusTimerBar: React.FC<FocusTimerBarProps> = ({
  taskTitle,
  secondsLeft,
  running,
  onToggleRun,
  onAddMinutes,
  onComplete,
  onStop,
}) => {
  const safe = Math.max(0, secondsLeft);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  const display = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return (
    <div className="focus-timer-bar" role="region" aria-label="Focus timer">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span className={`focus-pulse ${running ? 'running' : ''}`} aria-hidden="true" />
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow" style={{ fontSize: 9.5 }}>
            {running ? 'Focusing' : 'Paused'}
          </div>
          <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 210 }}>
            {taskTitle}
          </div>
        </div>
      </div>

      <span className="font-mono tabular" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>
        {display}
      </span>

      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <button type="button" className="btn btn-xs btn-primary" onClick={onToggleRun}>
          {running ? 'Pause' : 'Resume'}
        </button>
        <button type="button" className="btn btn-xs btn-soft" onClick={() => onAddMinutes(15)}>
          +15m
        </button>
        <button type="button" className="btn btn-xs btn-accent" onClick={onComplete} title="Finish task & stop timer">
          <IconCheck size={12} /> Done
        </button>
        <button type="button" className="btn btn-xs btn-ghost" onClick={onStop} aria-label="Stop focus timer">
          <IconX size={13} />
        </button>
      </div>
    </div>
  );
};
