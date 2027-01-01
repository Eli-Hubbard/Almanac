import React, { useEffect } from 'react';
import { IconX } from './Icons';

interface ShortcutsModalProps {
  open: boolean;
  showAssistants: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string[];
  label: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutRow[];
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, showAssistants, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const groups: ShortcutGroup[] = [
    {
      title: 'Navigation',
      items: [
        { keys: ['1'], label: 'Go to Desk' },
        { keys: ['2'], label: 'Go to Calendar' },
        { keys: ['3'], label: 'Go to Inbox' },
        { keys: ['4'], label: 'Go to Tasks' },
        { keys: ['5'], label: 'Go to Vault (Notes)' },
        { keys: ['6'], label: 'Go to 3D Library' },
        { keys: ['7'], label: 'Go to Card Catalog (Study Suite)' },
        { keys: ['⇧', 'V'], label: 'Toggle Vault Notes / Attachments' },
      ],
    },
    {
      title: 'Global actions',
      items: [
        { keys: ['⌘', 'K'], label: 'Quick capture & search' },
        { keys: ['⌘', '\\'], label: 'Collapse / pin sidebar' },
        { keys: ['?'], label: 'Open keyboard shortcuts (or ⌘/)' },
        { keys: ['⌘', 'Z'], label: 'Undo last action' },
        { keys: ['P'], label: 'Plan my day (daily ritual)' },
        { keys: ['C'], label: 'New calendar block' },
        ...(showAssistants ? [{ keys: ['A'], label: 'Toggle Assistants drawer' }] : []),
        { keys: ['⇧', 'D'], label: 'Toggle light / dark theme' },
        { keys: ['Esc'], label: 'Close modal, peek drawer, or menu' },
      ],
    },
    {
      title: 'Inbox triage',
      items: [
        { keys: ['J'], label: 'Next email' },
        { keys: ['K'], label: 'Previous email' },
        { keys: ['R'], label: 'Reply / open draft composer' },
        { keys: ['T'], label: 'Turn email into task' },
        { keys: ['E'], label: 'Mark email done' },
        { keys: ['S'], label: 'Snooze for 24 hours' },
      ],
    },
    {
      title: 'Vault & notes',
      items: [
        { keys: ['⌘', 'E'], label: 'Toggle Read / Edit mode' },
        { keys: ['⌘', '⇧', 'F'], label: 'Full-screen focus mode' },
        { keys: ['[['], label: 'Wikilink autocomplete' },
        { keys: ['⌘', 'B'], label: 'Bold text' },
        { keys: ['⌘', 'I'], label: 'Italic text' },
        { keys: ['⌘', '⇧', 'M'], label: 'Inline LaTeX math' },
      ],
    },
    {
      title: '3D Library',
      items: [
        { keys: ['Drag'], label: 'Look around the library' },
        { keys: ['Click shelf'], label: 'Walk smoothly up to that bookcase' },
        { keys: ['Click spine'], label: 'Pull note or attachment box out' },
        { keys: ['Click desk'], label: 'Sit down & open study timer' },
        { keys: ['Click PC'], label: 'Return to Desk & mail' },
        { keys: ['Click catalog'], label: 'Pull Study Suite index drawer' },
        { keys: ['Click calendar'], label: 'Open framed wall calendar' },
        { keys: ['R'], label: 'Walk back to full room view' },
        { keys: ['Esc'], label: 'Minimize timer / step back' },
      ],
    },
  ];

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        style={{ maxWidth: 680 }}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <div className="eyebrow" style={{ marginBottom: 2 }}>Reference</div>
            <h2 className="display-sm">Keyboard shortcuts</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close shortcuts">
            <IconX size={18} />
          </button>
        </div>

        <div className="shortcuts-grid">
          {groups.map((group) => (
            <section key={group.title} className="shortcuts-group">
              <div className="eyebrow" style={{ marginBottom: 8, color: 'var(--ink)' }}>
                {group.title}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {group.items.map((row) => (
                  <div
                    key={`${group.title}_${row.label}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      padding: '4px 0',
                      borderBottom: '1px solid var(--rule-soft)',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ color: 'var(--ink-muted)' }}>{row.label}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                      {row.keys.map((k) => (
                        <span key={k} className="kbd">
                          {k}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 16 }}>
          Single-key shortcuts pause while typing.
        </div>
      </div>
    </div>
  );
};
