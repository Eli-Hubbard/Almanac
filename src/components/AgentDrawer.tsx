import React, { useEffect, useRef, useState } from 'react';
import { AgentId, AgentMessage, ProposedBlock, TaskPriority } from '../types';
import { formatDateShort, formatMinShort } from '../lib/date';
import { IconSend, IconX } from './Icons';

interface AgentDrawerProps {
  open: boolean;
  activeAgent: AgentId;
  onSelectAgent: (agent: AgentId) => void;
  onClose: () => void;
  messages: AgentMessage[];
  busy: boolean;
  hasLiveKey: boolean;
  onSendMessage: (agent: AgentId, text: string) => void;
  onApplyBlocks: (msgId: string, blocks: ProposedBlock[]) => void;
  onAddSuggestedTasks: (
    msgId: string,
    tasks: Array<{ title: string; courseId?: string; dueDate: string | null; estMinutes: number; priority: TaskPriority }>
  ) => void;
  onAddSuggestedCards?: (
    msgId: string,
    cards: Array<{ front: string; back: string; courseId?: string; tags: string[] }>
  ) => void;
  onOpenEmail: (emailId: string) => void;
  onOpenPlanDay: () => void;
}

const AGENT_META: Record<AgentId, { label: string; desc: string; prompts: string[] }> = {
  inbox: {
    label: 'Postmaster',
    desc: 'Reads mail, flags replies, drafts responses.',
    prompts: [
      'What emails need a reply?',
      'Summarize my inbox',
      'Anything from Bio?',
      'Draft a reply to Marcus',
    ],
  },
  calendar: {
    label: 'Timekeeper',
    desc: 'Schedules clubs, study blocks & events naturally.',
    prompts: [
      'gym tomorrow at 5',
      'calc review tonight for 90 min',
      'Where am I free tomorrow?',
    ],
  },
  course: {
    label: 'Archivist',
    desc: 'Turns syllabi into tasks and plain words into Markdown flashcards.',
    prompts: [
      'Make a flashcard: Bayes theorem connects prior and posterior probability',
      'Read ch 14 for HIST by tomorrow 45m\nSubmit lab sheet Friday 30m !high',
      'Finish Calc study guide due Thursday 90m !high',
    ],
  },
};

const PROMPT_LABELS: Record<string, string> = {
  'Make a flashcard: Bayes theorem connects prior and posterior probability': 'Draft a sample flashcard',
  'Read ch 14 for HIST by tomorrow 45m\nSubmit lab sheet Friday 30m !high': 'Paste sample 2-line syllabus',
  'Finish Calc study guide due Thursday 90m !high': 'Calc study guide due Thu',
};

export const AgentDrawer: React.FC<AgentDrawerProps> = ({
  open,
  activeAgent,
  onSelectAgent,
  onClose,
  messages,
  busy,
  hasLiveKey,
  onSendMessage,
  onApplyBlocks,
  onAddSuggestedTasks,
  onAddSuggestedCards,
  onOpenEmail,
  onOpenPlanDay,
}) => {
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const thread = messages.filter((m) => m.agent === activeAgent);

  const lastMsgId = thread[thread.length - 1]?.id;

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);
    return () => window.clearTimeout(t);
  }, [open, lastMsgId, activeAgent, busy]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const meta = AGENT_META[activeAgent];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || busy) return;
    onSendMessage(activeAgent, input.trim());
    setInput('');
  };

  return (
    <div className="backdrop backdrop-right" onClick={onClose}>
      <aside className="drawer-panel" role="dialog" aria-modal="true" aria-label="Assistants" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div
          style={{
            padding: '18px 20px 14px',
            borderBottom: '1px solid var(--rule)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>
              {hasLiveKey ? 'Live AI + Local Rules' : 'On-device Assistant'}
            </div>
            <h2 className="display-sm">{meta.label}</h2>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>{meta.desc}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close drawer" style={{ padding: 4 }}>
            <IconX size={18} />
          </button>
        </div>

        {/* Agent Switcher */}
        <div className="tab-strip">
          {(['inbox', 'calendar', 'course'] as AgentId[]).map((id) => (
            <button
              key={id}
              type="button"
              className={`tab-btn ${activeAgent === id ? 'active' : ''}`}
              onClick={() => onSelectAgent(id)}
              style={{ flex: 1, justifyContent: 'center' }}
            >
              {AGENT_META[id].label}
            </button>
          ))}
        </div>

        {/* Thread */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {thread.map((msg) => (
            <div
              key={msg.id}
              style={{
                alignSelf: msg.role === 'user' ? 'flex-end' : 'stretch',
                maxWidth: msg.role === 'user' ? '85%' : '100%',
                borderRadius: 'var(--radius)',
                borderLeft: msg.role === 'agent' ? '3px solid var(--accent)' : 'none',
                background: msg.role === 'user' ? 'var(--ink)' : 'var(--paper-tint)',
                color: msg.role === 'user' ? 'var(--paper)' : 'var(--ink)',
                padding: '13px 15px',
                fontSize: 13.5,
                lineHeight: 1.55,
                whiteSpace: 'pre-wrap',
                animation: 'paneEnter 420ms var(--ease-lux) both',
              }}
            >
              {msg.text}

              {msg.proposedBlocks && msg.proposedBlocks.length > 0 && (
                <div style={{ marginTop: 12, borderTop: '1px solid var(--rule-soft)', paddingTop: 10 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 10 }}>
                    {msg.proposedBlocks.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          background: 'var(--paper)',
                          border: '1px solid var(--rule-soft)',
                          borderRadius: 'var(--radius)',
                          padding: '6px 9px',
                          fontSize: 12,
                        }}
                      >
                        <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--accent-ink)' }}>
                          {formatDateShort(b.date)} · {formatMinShort(b.startMin)}–{formatMinShort(b.endMin)}
                        </span>
                        <div style={{ fontWeight: 600 }}>{b.title}</div>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={`btn btn-xs ${msg.applied ? 'btn-soft' : 'btn-primary'}`}
                    disabled={msg.applied}
                    onClick={() => onApplyBlocks(msg.id, msg.proposedBlocks!)}
                  >
                    {msg.applied
                      ? 'Applied to calendar'
                      : `Apply ${msg.proposedBlocks.length} block${msg.proposedBlocks.length === 1 ? '' : 's'}`}
                  </button>
                </div>
              )}

              {msg.suggestedTasks && msg.suggestedTasks.length > 0 && (
                <div style={{ marginTop: 12, borderTop: '1px solid var(--rule-soft)', paddingTop: 10 }}>
                  <button
                    type="button"
                    className={`btn btn-xs ${msg.applied ? 'btn-soft' : 'btn-primary'}`}
                    disabled={msg.applied}
                    onClick={() => onAddSuggestedTasks(msg.id, msg.suggestedTasks!)}
                  >
                    {msg.applied
                      ? 'Added to tasks'
                      : `Add ${msg.suggestedTasks.length} task${msg.suggestedTasks.length === 1 ? '' : 's'}`}
                  </button>
                </div>
              )}

              {msg.suggestedCards && msg.suggestedCards.length > 0 && onAddSuggestedCards && (
                <div style={{ marginTop: 12, borderTop: '1px solid var(--rule-soft)', paddingTop: 10 }}>
                  <button
                    type="button"
                    className={`btn btn-xs ${msg.applied ? 'btn-soft' : 'btn-primary'}`}
                    disabled={msg.applied}
                    onClick={() => onAddSuggestedCards(msg.id, msg.suggestedCards!)}
                  >
                    {msg.applied
                      ? 'Saved to Card Stacks'
                      : `Save ${msg.suggestedCards.length} flashcard${msg.suggestedCards.length === 1 ? '' : 's'} to Card Stacks`}
                  </button>
                </div>
              )}

              {msg.emailAction && (
                <div style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => {
                      onOpenEmail(msg.emailAction!.emailId);
                      onClose();
                    }}
                  >
                    {msg.emailAction.label}
                  </button>
                </div>
              )}
            </div>
          ))}
          {busy && (
            <div className="thinking-dots" role="status" aria-live="polite" aria-label="Thinking">
              <span className="font-mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                Thinking
              </span>
              <span className="thinking-dot" aria-hidden="true" />
              <span className="thinking-dot" aria-hidden="true" />
              <span className="thinking-dot" aria-hidden="true" />
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Starter chips + input */}
        <div style={{ borderTop: '1px solid var(--rule-soft)', padding: '12px 16px calc(16px + env(safe-area-inset-bottom))', background: 'var(--paper)' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {activeAgent === 'calendar' && (
              <button
                type="button"
                className="btn btn-xs btn-accent"
                onClick={() => {
                  onClose();
                  onOpenPlanDay();
                }}
              >
                Plan day with meals
              </button>
            )}
            {meta.prompts.map((p) => (
              <button
                key={p}
                type="button"
                className="btn btn-xs btn-soft"
                onClick={() => onSendMessage(activeAgent, p)}
                style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}
              >
                {PROMPT_LABELS[p] ?? p.replace(/\n/g, ' · ')}
              </button>
            ))}
          </div>
          <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            {activeAgent === 'course' ? (
              <textarea
                rows={2}
                className="field-textarea"
                style={{ minHeight: 52, maxHeight: 140, padding: '8px 11px', fontSize: 13 }}
                placeholder="Paste a syllabus OR say 'make a card about…' (⌘↵ to send)…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    if (input.trim() && !busy) {
                      onSendMessage(activeAgent, input.trim());
                      setInput('');
                    }
                  }
                }}
              />
            ) : (
              <input
                className="field-input"
                placeholder={
                  activeAgent === 'inbox'
                    ? 'Ask about mail or request a draft…'
                    : 'e.g. "gym tomorrow 5–6pm"…'
                }
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            )}
            <button type="submit" className="btn btn-primary" disabled={!input.trim() || busy} aria-label="Send">
              <IconSend size={15} />
            </button>
          </form>
        </div>
      </aside>
    </div>
  );
};
