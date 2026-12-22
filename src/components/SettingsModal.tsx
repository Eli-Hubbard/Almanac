import React, { useRef, useState } from 'react';
import { AgentSettings, AlmanacState, Course, SchedulePreferences, ThemeMode } from '../types';
import { minToTimeInput, timeInputToMin, uid } from '../lib/date';
import {
  notificationPermission,
  requestNotificationPermission,
  sendLocalNotification,
} from '../lib/notifications';
import { triggerTextDownload } from '../lib/ics';
import { IconMoon, IconPlus, IconSun, IconTrash, IconX } from './Icons';

interface SettingsModalProps {
  open: boolean;
  state: AlmanacState;
  onClose: () => void;
  onUpdatePrefs: (prefs: SchedulePreferences) => void;
  onUpdateAgentSettings: (settings: AgentSettings) => void;
  onSaveCourses: (courses: Course[]) => void;
  onImportBackup: (state: AlmanacState) => void;
  onResetDemo: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  state,
  onClose,
  onUpdatePrefs,
  onUpdateAgentSettings,
  onSaveCourses,
  onImportBackup,
  onResetDemo,
}) => {
  const [tab, setTab] = useState<'appearance' | 'schedule' | 'courses' | 'agents' | 'data'>('appearance');
  const [perm, setPerm] = useState(notificationPermission());
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newInstructor, setNewInstructor] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const backupInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const { schedulePrefs: p, agentSettings: a } = state;
  const activeTheme: ThemeMode = a.theme ?? 'light';

  const handleRequestNotif = async () => {
    const res = await requestNotificationPermission();
    setPerm(res);
    if (res === 'granted') {
      sendLocalNotification('Postmaster Alerts Enabled', 'You’ll be alerted here when an email needs a reply.');
    }
  };

  const addCourse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCode.trim() || !newName.trim()) return;
    onSaveCourses([
      ...state.courses,
      {
        id: uid('c'),
        code: newCode.trim().toUpperCase(),
        name: newName.trim(),
        instructor: newInstructor.trim() || 'TBA',
        room: newRoom.trim() || 'TBA',
        days: [1, 3, 5],
        startMin: 600,
        endMin: 660,
      },
    ]);
    setNewCode('');
    setNewName('');
    setNewInstructor('');
    setNewRoom('');
  };

  const handleBackupImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as AlmanacState;
      if (parsed && Array.isArray(parsed.courses) && Array.isArray(parsed.tasks)) {
        onImportBackup(parsed);
        onClose();
      }
    } catch {
      // ignore invalid JSON
    }
    e.target.value = '';
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 className="display-sm">Settings</h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={18} />
          </button>
        </div>

        <div className="tab-strip" style={{ marginBottom: 18 }}>
          {([
            ['appearance', 'Display'],
            ['schedule', 'Schedule'],
            ['courses', 'Courses'],
            ['agents', 'Assistants'],
            ['data', 'Backup'],
          ] as const).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              className={`tab-btn ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              {lbl}
            </button>
          ))}
        </div>

        {tab === 'appearance' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div>
              <label className="field-label" style={{ marginBottom: 10 }}>
                Theme
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                {([
                  { id: 'light' as ThemeMode, label: 'Light', desc: 'Warm paper', bg: '#f9f8f6', ink: '#141414', rule: '#cfcac0' },
                  { id: 'dark' as ThemeMode, label: 'Dark', desc: 'Lamp-lit desk', bg: '#131210', ink: '#f1eee7', rule: '#3c3730' },
                  { id: 'system' as ThemeMode, label: 'System', desc: 'Match device', bg: 'linear-gradient(135deg, #f9f8f6 50%, #131210 50%)', ink: '#d94e1f', rule: '#888176' },
                ]).map((opt) => {
                  const selected = activeTheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateAgentSettings({ ...a, theme: opt.id })}
                      style={{
                        border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--rule-soft)'}`,
                        borderRadius: 'var(--radius)',
                        padding: 12,
                        background: selected ? 'var(--accent-wash)' : 'var(--paper-elevated)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 9,
                        transition: 'border-color 150ms var(--ease), background-color 150ms var(--ease)',
                      }}
                    >
                      <div
                        style={{
                          height: 44,
                          borderRadius: 'var(--radius-sm)',
                          background: opt.bg,
                          border: `1px solid ${opt.rule}`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: opt.ink,
                        }}
                      >
                        {opt.id === 'light' && <IconSun size={18} />}
                        {opt.id === 'dark' && <IconMoon size={18} />}
                        {opt.id === 'system' && (
                          <span className="font-mono" style={{ fontSize: 11, fontWeight: 600, background: 'var(--paper)', padding: '1px 5px', borderRadius: 2 }}>
                            AUTO
                          </span>
                        )}
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>{opt.label}</div>
                        <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          {opt.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label className="field-label">Your name</label>
                <input
                  className="field-input"
                  value={a.studentName}
                  onChange={(e) => onUpdateAgentSettings({ ...a, studentName: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Term label</label>
                <input
                  className="field-input"
                  value={a.termLabel}
                  onChange={(e) => onUpdateAgentSettings({ ...a, termLabel: e.target.value })}
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'schedule' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label className="field-label">Day starts</label>
                <input
                  type="time"
                  className="field-input"
                  value={minToTimeInput(p.dayStartMin)}
                  onChange={(e) => onUpdatePrefs({ ...p, dayStartMin: timeInputToMin(e.target.value) })}
                />
              </div>
              <div>
                <label className="field-label">Day ends</label>
                <input
                  type="time"
                  className="field-input"
                  value={minToTimeInput(p.dayEndMin)}
                  onChange={(e) => onUpdatePrefs({ ...p, dayEndMin: timeInputToMin(e.target.value) })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label className="field-label">Default lunch start</label>
                <input
                  type="time"
                  className="field-input"
                  value={minToTimeInput(p.lunchStartMin)}
                  onChange={(e) => {
                    const start = timeInputToMin(e.target.value);
                    const dur = Math.max(30, p.lunchEndMin - p.lunchStartMin);
                    onUpdatePrefs({ ...p, lunchStartMin: start, lunchEndMin: Math.min(1439, start + dur) });
                  }}
                />
              </div>
              <div>
                <label className="field-label">Default dinner start</label>
                <input
                  type="time"
                  className="field-input"
                  value={minToTimeInput(p.dinnerStartMin)}
                  onChange={(e) => {
                    const start = timeInputToMin(e.target.value);
                    const dur = Math.max(30, p.dinnerEndMin - p.dinnerStartMin);
                    onUpdatePrefs({ ...p, dinnerStartMin: start, dinnerEndMin: Math.min(1439, start + dur) });
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
              <div>
                <label className="field-label">Buffer (min)</label>
                <input
                  type="number"
                  className="field-input"
                  min={0}
                  max={60}
                  step={5}
                  value={p.bufferMin}
                  onChange={(e) => onUpdatePrefs({ ...p, bufferMin: Number(e.target.value) || 0 })}
                />
              </div>
              <div>
                <label className="field-label">Max block (min)</label>
                <input
                  type="number"
                  className="field-input"
                  min={30}
                  max={180}
                  step={15}
                  value={p.maxBlockMin}
                  onChange={(e) => onUpdatePrefs({ ...p, maxBlockMin: Number(e.target.value) || 60 })}
                />
              </div>
              <div>
                <label className="field-label">Free target (min)</label>
                <input
                  type="number"
                  className="field-input"
                  min={0}
                  max={360}
                  step={15}
                  value={p.dailyFreeTargetMin}
                  onChange={(e) => onUpdatePrefs({ ...p, dailyFreeTargetMin: Number(e.target.value) || 0 })}
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'courses' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ borderTop: '1px solid var(--rule-soft)' }}>
              {state.courses.map((c) => (
                <div
                  key={c.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 0',
                    borderBottom: '1px solid var(--rule-soft)',
                    gap: 10,
                  }}
                >
                  <div>
                    <span className="tag" style={{ marginRight: 8 }}>
                      {c.code}
                    </span>
                    <strong style={{ fontSize: 14 }}>{c.name}</strong>
                    <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {c.instructor} · {c.room}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => onSaveCourses(state.courses.filter((x) => x.id !== c.id))}
                    aria-label={`Remove ${c.code}`}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={addCourse} style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 8, paddingTop: 6 }}>
              <input className="field-input" placeholder="Code (e.g. PHYS 120)" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
              <input className="field-input" placeholder="Course name" value={newName} onChange={(e) => setNewName(e.target.value)} required />
              <input className="field-input" placeholder="Instructor" value={newInstructor} onChange={(e) => setNewInstructor(e.target.value)} />
              <input className="field-input" placeholder="Room" value={newRoom} onChange={(e) => setNewRoom(e.target.value)} />
              <button type="submit" className="btn btn-sm btn-primary" style={{ gridColumn: '1 / -1' }}>
                <IconPlus size={13} /> Add course
              </button>
            </form>
          </div>
        )}

        {tab === 'agents' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)', padding: '14px 16px' }}>
              <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 6 }}>
                Postmaster Reply Notifications
              </div>
              <p style={{ fontSize: 13.5, color: 'var(--ink-muted)', marginBottom: 10 }}>
                Permission status: <strong className="font-mono">{perm}</strong>
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-xs btn-primary" onClick={handleRequestNotif}>
                  Enable browser alerts
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-soft"
                  onClick={() => sendLocalNotification('Postmaster test', '3 emails are waiting on your reply.')}
                >
                  Send test alert
                </button>
              </div>
            </div>

            <div style={{ border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)', padding: '14px 16px' }}>
              <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 6 }}>
                Optional Live Model Key (Gemini)
              </div>
              <p style={{ fontSize: 13, color: 'var(--ink-muted)', marginBottom: 10 }}>
                Postmaster, Timekeeper, and Archivist already work offline with local rules. Paste a Gemini API key if you want free-form model replies. Stored only in your browser.
              </p>
              <input
                type="password"
                className="field-input font-mono"
                style={{ fontSize: 12 }}
                placeholder="AIza..."
                value={a.aiApiKey}
                onChange={(e) => onUpdateAgentSettings({ ...a, aiApiKey: e.target.value })}
              />
            </div>
          </div>
        )}

        {tab === 'data' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
              Everything lives locally on this device. Export a JSON snapshot to move your setup between your laptop and phone.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() =>
                  triggerTextDownload(
                    `almanac-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    JSON.stringify(state, null, 2),
                    'application/json'
                  )
                }
              >
                Export JSON backup
              </button>
              <input ref={backupInputRef} type="file" accept="application/json" style={{ display: 'none' }} onChange={handleBackupImport} />
              <button type="button" className="btn btn-sm btn-soft" onClick={() => backupInputRef.current?.click()}>
                Import JSON backup
              </button>
            </div>
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--rule-soft)' }}>
              <button
                type="button"
                className="btn btn-sm btn-soft"
                style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)' }}
                onClick={() => {
                  onResetDemo();
                  onClose();
                }}
              >
                Reset sample semester data
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
