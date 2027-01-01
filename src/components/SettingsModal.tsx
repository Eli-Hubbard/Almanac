import React, { useEffect, useRef, useState } from 'react';
import { AgentSettings, AlmanacState, CalendarFeed, CalendarFeedKind, Course, SchedulePreferences, ThemeMode, ThemePackId } from '../types';
import { formatTimestamp, minToTimeInput, timeInputToMin, uid } from '../lib/date';
import { validateBackupState } from '../lib/utils';
import {
  notificationPermission,
  requestNotificationPermission,
  sendLocalNotification,
} from '../lib/notifications';
import { triggerTextDownload } from '../lib/ics';
import type { DiscoveredGoogleCalendar, GoogleConnectionStatus } from '../lib/google';
import { isIosSafari, isStandaloneInstalled, subscribePwaInstall, triggerPwaInstall } from '../lib/pwa';
import { eventHideKey, googleCalendarKey } from '../lib/calendarFilters';
import { IconCopy, IconMoon, IconPlus, IconSun, IconTrash, IconX } from './Icons';
import { CloudSyncPanel, CloudSyncState } from './CloudSyncPanel';

interface SettingsModalProps {
  open: boolean;
  initialTab?: 'appearance' | 'cloud' | 'calendars' | 'courses' | 'plans';
  state: AlmanacState;
  onClose: () => void;
  onUpdatePrefs: (prefs: SchedulePreferences) => void;
  onUpdateAgentSettings: (settings: AgentSettings) => void;
  onSaveCourses: (courses: Course[]) => void;
  onAddFeed: (feed: Omit<CalendarFeed, 'id'>) => Promise<boolean>;
  onUpdateFeed: (feed: CalendarFeed) => void;
  onSyncFeed: (feedId: string) => Promise<void>;
  onSyncAllFeeds: () => Promise<void>;
  onToggleFeed: (feedId: string) => void;
  onDeleteFeed: (feedId: string) => void;
  syncingFeedIds: Set<string>;
  onImportBackup: (state: AlmanacState) => void;
  onClearSampleData: () => void;
  onStartBlank: () => void;
  onResetDemo: () => void;
  cloudUserEmail?: string | null;
  cloudSyncState?: CloudSyncState;
  cloudLastSyncedAt?: string | null;
  cloudSyncError?: string | null;
  cloudPendingOnboarding?: boolean;
  sampleCount?: number;
  onCloudSyncNow?: () => Promise<void>;
  onCloudUploadClean?: () => Promise<void>;
  onCloudStartBlank?: () => Promise<void>;
  onCloudSignOut?: () => Promise<void>;
  onOpenLanding?: () => void;
  onShowToast?: (text: string) => void;
  googleStatus?: GoogleConnectionStatus;
  googleCalendars?: DiscoveredGoogleCalendar[];
  onToggleGoogleCalendar?: (calKey: string) => void;
  onRestoreHiddenEvent?: (eventKey: string) => void;
  onRestoreAllHiddenEvents?: () => void;
  gmailSyncing?: boolean;
  gcalSyncing?: boolean;
  onSyncGmail?: () => void;
  onSyncGoogleCalendar?: () => void;
  onDisconnectGoogle?: (email?: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'appearance',
  state,
  onClose,
  onUpdatePrefs,
  onUpdateAgentSettings,
  onSaveCourses,
  onAddFeed,
  onUpdateFeed,
  onSyncFeed,
  onSyncAllFeeds,
  onToggleFeed,
  onDeleteFeed,
  syncingFeedIds,
  onImportBackup,
  onClearSampleData,
  onStartBlank,
  onResetDemo,
  cloudUserEmail = null,
  cloudSyncState = 'off',
  cloudLastSyncedAt = null,
  cloudSyncError = null,
  cloudPendingOnboarding = false,
  sampleCount = 0,
  onCloudSyncNow,
  onCloudUploadClean,
  onCloudStartBlank,
  onCloudSignOut,
  onOpenLanding,
  onShowToast,
  googleStatus,
  googleCalendars = [],
  onToggleGoogleCalendar,
  onRestoreHiddenEvent,
  onRestoreAllHiddenEvents,
  gmailSyncing = false,
  gcalSyncing = false,
  onSyncGmail,
  onSyncGoogleCalendar,
  onDisconnectGoogle,
}) => {
  const [tab, setTab] = useState<'appearance' | 'cloud' | 'schedule' | 'calendars' | 'courses' | 'agents' | 'data' | 'plans'>(initialTab);
  const [installReady, setInstallReady] = useState(false);
  const [installed, setInstalled] = useState(() => isStandaloneInstalled());
  const [perm, setPerm] = useState(notificationPermission());
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newInstructor, setNewInstructor] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const [feedLabel, setFeedLabel] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [feedKind, setFeedKind] = useState<CalendarFeedKind>('canvas');
  const [feedImportTasks, setFeedImportTasks] = useState(true);
  const [feedBusy, setFeedBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [includeFeedUrls, setIncludeFeedUrls] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmBlank, setConfirmBlank] = useState(false);
  const [bufDraft, setBufDraft] = useState(String(state.schedulePrefs.bufferMin));
  const [maxDraft, setMaxDraft] = useState(String(state.schedulePrefs.maxBlockMin));
  const [freeDraft, setFreeDraft] = useState(String(state.schedulePrefs.dailyFreeTargetMin));
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    const unsub = subscribePwaInstall(setInstallReady);
    return unsub;
  }, []);

  useEffect(() => {
    if (!open) return;
    setPerm(notificationPermission());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const { schedulePrefs: p, agentSettings: a } = state;
  const feeds = state.calendarFeeds ?? [];
  const activeTheme: ThemeMode = a.theme ?? 'light';
  const activePack: ThemePackId = a.themePack ?? 'almanac';
  const showAssistants = a.showAssistants !== false;
  const replyCount = state.emails.filter((e) => !e.done && e.needsReply).length;
  const invalidDayRange = p.dayStartMin >= p.dayEndMin;

  const handleAddFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedUrl.trim() || feedBusy) return;
    setFeedBusy(true);
    try {
      const ok = await onAddFeed({
        label:
          feedLabel.trim() ||
          (feedKind === 'canvas'
            ? 'Canvas Calendar'
            : feedKind === 'google'
            ? 'Google Calendar'
            : feedKind === 'apple'
            ? 'Apple Calendar'
            : 'External Calendar'),
        url: feedUrl.trim(),
        kind: feedKind,
        enabled: true,
        importAssignmentsAsTasks: feedKind === 'canvas' ? feedImportTasks : false,
      });
      if (ok) {
        setFeedLabel('');
        setFeedUrl('');
      }
    } finally {
      setFeedBusy(false);
    }
  };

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
    setBackupError(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const result = validateBackupState(parsed);
      if (!result) {
        setBackupError('This JSON file is missing required Almanac fields (courses, tasks, events, settings, etc.).');
      } else {
        onImportBackup(result);
        onClose();
      }
    } catch {
      setBackupError('That file is not valid JSON.');
    }
    e.target.value = '';
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        style={{ maxWidth: 640 }}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 className="display-sm">Settings</h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <IconX size={18} />
          </button>
        </div>

        <div className="tab-strip" style={{ marginBottom: 18 }}>
          {([
            ['appearance', 'Display'],
            ['cloud', 'Cloud'],
            ['schedule', 'Schedule'],
            ['calendars', 'Calendars'],
            ['courses', 'Courses'],
            ['agents', 'Assistants'],
            ['data', 'Backup'],
            ['plans', 'Plans'],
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
              <div className="settings-grid-3">
                {([
                  { id: 'light' as ThemeMode, label: 'Light', desc: 'Warm paper', bg: '#f6f4ef', ink: '#181614', rule: 'rgba(24, 22, 20, 0.14)' },
                  { id: 'dark' as ThemeMode, label: 'Dark', desc: 'Lamp-lit desk', bg: '#12110f', ink: '#f0ede6', rule: 'rgba(240, 237, 230, 0.14)' },
                  { id: 'system' as ThemeMode, label: 'System', desc: 'Match device', bg: 'linear-gradient(135deg, #f6f4ef 50%, #12110f 50%)', ink: '#c94a22', rule: 'rgba(24, 22, 20, 0.2)' },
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
                          <span className="font-mono" style={{ fontSize: 11, fontWeight: 600, background: 'var(--paper)', padding: '1px 6px', borderRadius: 4 }}>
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

            <div>
              <label className="field-label" style={{ marginBottom: 10 }}>
                Color Pack
              </label>
              <div className="settings-grid-packs">
                {([
                  { id: 'almanac' as ThemePackId, label: 'Almanac', desc: 'Linen & terracotta', swatch: '#C94A22', paper: '#F6F4EF', dark: '#12110F' },
                  { id: 'oxford' as ThemePackId, label: 'Oxford', desc: 'Slate navy & brass', swatch: '#284B7A', paper: '#F4F5F8', dark: '#0F131A' },
                  { id: 'botanical' as ThemePackId, label: 'Botanical', desc: 'Ivory & forest sage', swatch: '#2F6B4F', paper: '#F3F6F2', dark: '#0F1511' },
                  { id: 'plum' as ThemePackId, label: 'Oxblood', desc: 'Parchment & burgundy', swatch: '#8B2E46', paper: '#F7F3F4', dark: '#171012' },
                  { id: 'amber' as ThemePackId, label: 'Amber', desc: 'Folio & walnut gold', swatch: '#B3731F', paper: '#F7F2E8', dark: '#16120C' },
                  { id: 'mono' as ThemePackId, label: 'Mono', desc: 'Gallery graphite', swatch: '#3A3A3D', paper: '#F5F5F5', dark: '#111112' },
                ]).map((pack) => {
                  const selected = activePack === pack.id;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      onClick={() => onUpdateAgentSettings({ ...a, themePack: pack.id })}
                      style={{
                        border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--rule-soft)'}`,
                        borderRadius: 'var(--radius)',
                        padding: '10px 11px',
                        background: selected ? 'var(--accent-wash)' : 'var(--paper-elevated)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        transition: 'border-color 180ms var(--ease), background-color 180ms var(--ease)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                        <span style={{ width: 16, height: 16, borderRadius: 999, background: pack.swatch, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.12)' }} />
                        <span style={{ width: 12, height: 12, borderRadius: 999, background: pack.paper, border: '1px solid var(--rule)' }} />
                        <span style={{ width: 12, height: 12, borderRadius: 999, background: pack.dark, border: '1px solid var(--rule)' }} />
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{pack.label}</div>
                        <div className="font-mono" style={{ fontSize: 9.5, color: 'var(--ink-muted)' }}>
                          {pack.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-grid-2">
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

        {tab === 'cloud' && (
          <CloudSyncPanel
            userEmail={cloudUserEmail}
            syncState={cloudSyncState}
            lastSyncedAt={cloudLastSyncedAt}
            syncError={cloudSyncError}
            pendingOnboarding={cloudPendingOnboarding}
            sampleCount={sampleCount}
            onSyncNow={onCloudSyncNow ?? (async () => {})}
            onUploadCurrentClean={onCloudUploadClean ?? (async () => {})}
            onStartBlankCloud={onCloudStartBlank ?? (async () => {})}
            onSignOut={onCloudSignOut ?? (async () => {})}
            onShowToast={(txt) => onShowToast?.(txt)}
          />
        )}

        {tab === 'schedule' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="settings-grid-2">
              <div>
                <label className="field-label">Day starts</label>
                <input
                  type="time"
                  className="field-input"
                  value={minToTimeInput(p.dayStartMin)}
                  onChange={(e) => {
                    const nextStart = timeInputToMin(e.target.value);
                    onUpdatePrefs({ ...p, dayStartMin: nextStart });
                  }}
                />
              </div>
              <div>
                <label className="field-label">Day ends</label>
                <input
                  type="time"
                  className="field-input"
                  value={minToTimeInput(p.dayEndMin)}
                  onChange={(e) => {
                    const nextEnd = timeInputToMin(e.target.value);
                    onUpdatePrefs({ ...p, dayEndMin: nextEnd });
                  }}
                />
              </div>
            </div>
            {invalidDayRange && (
              <div style={{ fontSize: 12, color: 'var(--accent-ink)', background: 'var(--accent-wash)', padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
                Day start should be earlier than day end so open-time calculations stay accurate.
              </div>
            )}

            <div className="settings-grid-2">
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

            <div className="settings-grid-3" style={{ gap: 12 }}>
              <div>
                <label className="field-label">Buffer (min)</label>
                <input
                  type="number"
                  className="field-input"
                  min={0}
                  max={60}
                  step={5}
                  value={bufDraft}
                  onChange={(e) => {
                    setBufDraft(e.target.value);
                    if (e.target.value !== '') {
                      const n = Math.max(0, Math.min(60, Number(e.target.value)));
                      if (!Number.isNaN(n)) onUpdatePrefs({ ...p, bufferMin: n });
                    }
                  }}
                  onBlur={() => {
                    const n = bufDraft === '' ? 0 : Math.max(0, Math.min(60, Number(bufDraft) || 0));
                    setBufDraft(String(n));
                    onUpdatePrefs({ ...p, bufferMin: n });
                  }}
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
                  value={maxDraft}
                  onChange={(e) => {
                    setMaxDraft(e.target.value);
                    if (e.target.value !== '') {
                      const n = Math.max(30, Math.min(180, Number(e.target.value)));
                      if (!Number.isNaN(n)) onUpdatePrefs({ ...p, maxBlockMin: n });
                    }
                  }}
                  onBlur={() => {
                    const n = maxDraft === '' ? 60 : Math.max(30, Math.min(180, Number(maxDraft) || 60));
                    setMaxDraft(String(n));
                    onUpdatePrefs({ ...p, maxBlockMin: n });
                  }}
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
                  value={freeDraft}
                  onChange={(e) => {
                    setFreeDraft(e.target.value);
                    if (e.target.value !== '') {
                      const n = Math.max(0, Math.min(360, Number(e.target.value)));
                      if (!Number.isNaN(n)) onUpdatePrefs({ ...p, dailyFreeTargetMin: n });
                    }
                  }}
                  onBlur={() => {
                    const n = freeDraft === '' ? 0 : Math.max(0, Math.min(360, Number(freeDraft) || 0));
                    setFreeDraft(String(n));
                    onUpdatePrefs({ ...p, dailyFreeTargetMin: n });
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'calendars' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* Real Google Accounts (Multi-Gmail + Shared & 2-Way Calendars) */}
            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--accent-wash)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>
                  Google Accounts · Gmail &amp; Shared Calendars
                </span>
                <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  {googleStatus?.connected
                    ? `${googleStatus.accounts?.length || 1} of 3 connected`
                    : 'Up to 3 accounts'}
                </span>
              </div>

              {googleStatus?.connected ? (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                    {(googleStatus.accounts && googleStatus.accounts.length > 0
                      ? googleStatus.accounts
                      : googleStatus.email
                      ? [{ slot: 'almanac_g_session', email: googleStatus.email }]
                      : []
                    ).map((acct) => (
                      <div
                        key={acct.slot}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '7px 10px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--paper-card)',
                          border: '1px solid var(--rule-soft)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span className="font-mono" style={{ fontSize: 11.5, color: 'var(--ink)', overflowWrap: 'anywhere' }}>
                          {acct.email}
                        </span>
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() => onDisconnectGoogle?.(acct.email)}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>

                  <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 12 }}>
                    Connect up to 3 Gmail / Google Workspace accounts. Replies send from the matching inbox, primary + shared calendars merge automatically, and everything auto-syncs hourly while this tab is open.
                  </p>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-xs btn-primary" disabled={gmailSyncing} onClick={onSyncGmail}>
                      {gmailSyncing ? 'Syncing Gmail…' : 'Sync Gmail'}
                    </button>
                    <button type="button" className="btn btn-xs btn-soft" disabled={gcalSyncing} onClick={onSyncGoogleCalendar}>
                      {gcalSyncing ? 'Syncing Calendar…' : 'Sync Calendars'}
                    </button>
                    {(googleStatus.accounts?.length || 1) < 3 && (
                      <a href="/api/google/auth?mode=add" className="btn btn-xs btn-soft">
                        + Add another inbox
                      </a>
                    )}
                    <button type="button" className="btn btn-xs btn-ghost" onClick={() => onDisconnectGoogle?.()}>
                      Disconnect all
                    </button>
                  </div>

                  {googleCalendars.length > 0 && (
                    <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid color-mix(in srgb, var(--ink) 12%, transparent)' }}>
                      <div className="eyebrow" style={{ marginBottom: 6, fontSize: 9.5 }}>
                        Discovered Google Calendars ({googleCalendars.length})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {googleCalendars.map((cal) => {
                          const key = googleCalendarKey(cal.accountEmail, cal.id);
                          const isShown = !(state.hiddenGoogleCalendarKeys ?? []).includes(key);
                          return (
                            <label
                              key={key}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                fontSize: 11.5,
                                flexWrap: 'wrap',
                                cursor: onToggleGoogleCalendar ? 'pointer' : 'default',
                                opacity: isShown ? 1 : 0.56,
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--ink)', overflowWrap: 'anywhere' }}>
                                {onToggleGoogleCalendar && (
                                  <input
                                    type="checkbox"
                                    checked={isShown}
                                    onChange={() => onToggleGoogleCalendar(key)}
                                    style={{ accentColor: 'var(--accent)', flexShrink: 0 }}
                                  />
                                )}
                                <span>
                                  {cal.name}
                                  {cal.hidden ? ' (hidden in Google)' : ''}
                                  {!isShown ? ' · hidden in Almanac' : ''}
                                </span>
                              </span>
                              <span className="font-mono" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                                {cal.eventCount} events{cal.readOnly ? ' · view only' : ''} · {cal.accountEmail.split('@')[0]}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : googleStatus?.configured ? (
                <>
                  <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 12 }}>
                    OAuth credentials detected. Sign in with your Google account to pull your real inbox into Postmaster, send replies inside Almanac, and enable two-way Google Calendar.
                  </p>
                  <a href="/api/google/auth" className="btn btn-sm btn-primary">
                    Connect Google (Gmail &amp; Calendar)
                  </a>
                </>
              ) : (
                <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
                  Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> to <code>.env.local</code> (local) or Vercel Environment Variables (production) — template in <code>.env.example</code>. No database required.
                </p>
              )}
            </div>

            {(state.hiddenEventKeys ?? []).length > 0 && (
              <div style={{ borderRadius: 'var(--radius)', padding: '14px 16px', background: 'var(--paper-tint)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                    Hidden Events ({(state.hiddenEventKeys ?? []).length})
                  </span>
                  {onRestoreAllHiddenEvents && (
                    <button type="button" className="btn btn-xs btn-ghost" onClick={onRestoreAllHiddenEvents}>
                      Show all
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {(state.hiddenEventKeys ?? []).map((key) => {
                    const match = state.events.find((ev) => eventHideKey(ev) === key);
                    return (
                      <div
                        key={key}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: 'var(--ink-muted)', overflowWrap: 'anywhere' }}>
                          {match ? `${match.title} (${match.date})` : key}
                        </span>
                        {onRestoreHiddenEvent && (
                          <button
                            type="button"
                            className="btn btn-xs btn-soft"
                            onClick={() => onRestoreHiddenEvent(key)}
                          >
                            Show
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                  Link Canvas, Google, or Apple Feed
                </span>
                {feeds.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={syncingFeedIds.size > 0}
                    onClick={onSyncAllFeeds}
                  >
                    {syncingFeedIds.size > 0 ? 'Syncing…' : 'Sync all'}
                  </button>
                )}
              </div>
              <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 12 }}>
                Paste a private <code>.ics</code> or <code>webcal://</code> link to sync automatically.
              </p>

              <form onSubmit={handleAddFeed} className="settings-feed-form" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="settings-feed-grid">
                  <select
                    className="field-select"
                    value={feedKind}
                    onChange={(e) => setFeedKind(e.target.value as CalendarFeedKind)}
                  >
                    <option value="canvas">Canvas</option>
                    <option value="google">Google Calendar</option>
                    <option value="apple">Apple iCloud</option>
                    <option value="outlook">Outlook</option>
                    <option value="other">Other .ics</option>
                  </select>
                  <input
                    className="field-input"
                    placeholder="Label (e.g. Fall Canvas)"
                    value={feedLabel}
                    onChange={(e) => setFeedLabel(e.target.value)}
                  />
                </div>

                <input
                  className="field-input font-mono"
                  style={{ fontSize: 12 }}
                  placeholder="https://….ics or webcal://…"
                  value={feedUrl}
                  onChange={(e) => setFeedUrl(e.target.value)}
                  required
                />

                {feedKind === 'canvas' && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ink-muted)', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={feedImportTasks}
                      onChange={(e) => setFeedImportTasks(e.target.checked)}
                    />
                    Also pull upcoming Canvas deadlines into Tasks
                  </label>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>
                    {feedKind === 'canvas' && 'Canvas → Calendar → Calendar Feed'}
                    {feedKind === 'google' && 'Google Calendar → Secret iCal URL'}
                    {feedKind === 'apple' && 'iCloud → Share → Public Calendar URL'}
                    {feedKind === 'outlook' && 'Outlook → Shared calendars → Publish ICS'}
                    {feedKind === 'other' && 'Any RFC 5545 .ics URL'}
                  </span>
                  <button type="submit" className="btn btn-sm btn-primary" disabled={!feedUrl.trim() || feedBusy}>
                    {feedBusy ? 'Syncing…' : 'Add & sync'}
                  </button>
                </div>
              </form>
            </div>

            {feeds.length > 0 && (
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  Connected feeds ({feeds.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {feeds.map((f) => {
                    const isSyncing = syncingFeedIds.has(f.id);
                    return (
                      <div
                        key={f.id}
                        style={{
                          padding: '12px 14px',
                          borderRadius: 'var(--radius)',
                          background: 'var(--paper-tint)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 12,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 13.5 }}>{f.label}</strong>
                            <span className="tag" style={{ textTransform: 'capitalize' }}>
                              {f.kind}
                            </span>
                            {f.kind === 'canvas' && (
                              <button
                                type="button"
                                className={`tag ${f.importAssignmentsAsTasks ? 'tag-accent' : ''}`}
                                onClick={() => onUpdateFeed({ ...f, importAssignmentsAsTasks: !f.importAssignmentsAsTasks })}
                                title="Toggle importing upcoming Canvas deadlines into Tasks"
                              >
                                {f.importAssignmentsAsTasks ? '→ Tasks On' : '→ Tasks Off'}
                              </button>
                            )}
                          </div>
                          <div style={{ fontSize: 11.5, color: f.lastError ? 'var(--accent-ink)' : 'var(--ink-faint)', marginTop: 3 }}>
                            {f.lastError
                              ? f.lastError
                              : f.lastSyncedAt
                              ? `Synced ${formatTimestamp(f.lastSyncedAt)} · ${f.lastEventCount ?? 0} events`
                              : 'Not synced yet'}
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button type="button" className="btn btn-xs btn-soft" onClick={() => onToggleFeed(f.id)}>
                            {f.enabled ? 'On' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs"
                            disabled={isSyncing}
                            onClick={() => onSyncFeed(f.id)}
                          >
                            {isSyncing ? 'Syncing…' : 'Sync'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs btn-soft"
                            onClick={() => onDeleteFeed(f.id)}
                            aria-label={`Remove ${f.label}`}
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ borderRadius: 'var(--radius)', padding: '14px 16px', background: 'var(--paper-tint)', fontSize: 12.5, lineHeight: 1.55 }}>
              <strong style={{ display: 'block', marginBottom: 4, color: 'var(--ink)' }}>
                Read-only .ics vs. Google OAuth
              </strong>
              Live <code>.ics</code> feeds work great for Canvas &amp; Apple Calendar (read-only). For real Gmail replies and two-way Google Calendar writes, use the Google Account card above.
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

            <form onSubmit={addCourse} className="settings-feed-grid" style={{ paddingTop: 6 }}>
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
            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 4 }}>
                    AI Assistants (Opt-In)
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                    Toggle Postmaster, Timekeeper, and Archivist across the app.
                  </p>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${showAssistants ? 'btn-primary' : 'btn-soft'}`}
                  onClick={() => onUpdateAgentSettings({ ...a, showAssistants: !showAssistants })}
                >
                  {showAssistants ? 'Shown' : 'Hidden'}
                </button>
              </div>
            </div>

            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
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
                  onClick={() =>
                    sendLocalNotification(
                      'Postmaster test',
                      replyCount === 0
                        ? 'Inbox is clear — zero emails need a reply.'
                        : `${replyCount} email${replyCount === 1 ? ' is' : 's are'} waiting on your reply.`
                    )
                  }
                >
                  Send test alert
                </button>
              </div>
            </div>

            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
              <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 6 }}>
                Optional Live Model Key (Gemini)
              </div>
              <p style={{ fontSize: 13, color: 'var(--ink-muted)', marginBottom: 10 }}>
                Works offline by default. Add a Gemini key for free-form replies (header only, excluded from backups).
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <input
                  type="password"
                  className="field-input font-mono"
                  style={{ fontSize: 12 }}
                  placeholder="AIza..."
                  value={a.aiApiKey}
                  onChange={(e) => onUpdateAgentSettings({ ...a, aiApiKey: e.target.value })}
                />
                <input
                  className="field-input font-mono"
                  style={{ fontSize: 12 }}
                  placeholder="Model (e.g. gemini-2.0-flash)"
                  value={a.aiModel}
                  onChange={(e) => onUpdateAgentSettings({ ...a, aiModel: e.target.value })}
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'data' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ borderRadius: 'var(--radius)', padding: '12px 14px', background: 'var(--paper-tint)', fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-muted)' }}>
              <strong style={{ color: 'var(--ink)' }}>Saved only in this browser &amp; URL:</strong>{' '}
              <code style={{ fontSize: 11.5 }}>{typeof window !== 'undefined' ? window.location.origin : ''}</code>
              <br />
              Always reopen your main production URL (not Vercel PR preview links, Safari private tabs, or a different device). Export a JSON backup regularly until cloud sync is enabled.
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
              API keys are excluded from backups.
            </p>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ink-muted)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeFeedUrls}
                onChange={(e) => setIncludeFeedUrls(e.target.checked)}
              />
              Include private calendar feed URLs
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const sanitized: AlmanacState = {
                    ...state,
                    agentSettings: { ...state.agentSettings, aiApiKey: '' },
                    calendarFeeds: includeFeedUrls
                      ? state.calendarFeeds
                      : (state.calendarFeeds ?? []).map((f) => ({ ...f, url: '' })),
                  };
                  triggerTextDownload(
                    `almanac-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    JSON.stringify(sanitized, null, 2),
                    'application/json'
                  );
                }}
              >
                Export JSON backup
              </button>
              <input ref={backupInputRef} type="file" accept="application/json" style={{ display: 'none' }} onChange={handleBackupImport} />
              <button type="button" className="btn btn-sm btn-soft" onClick={() => backupInputRef.current?.click()}>
                Import JSON backup
              </button>
            </div>
            {backupError && (
              <div style={{ fontSize: 12.5, color: 'var(--accent-ink)', background: 'var(--accent-wash)', padding: '9px 12px', borderRadius: 'var(--radius-sm)' }}>
                {backupError}
              </div>
            )}
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--rule-soft)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    onClearSampleData();
                  }}
                >
                  Remove sample data (keep mine)
                </button>
                {!confirmBlank ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    onClick={() => setConfirmBlank(true)}
                  >
                    Start completely blank
                  </button>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 'var(--radius-sm)', background: 'var(--accent-wash)', width: '100%' }}>
                    <span style={{ fontSize: 12.5, color: 'var(--accent-ink)', flex: 1 }}>
                      Clear everything and disable fake sample data on this browser?
                    </span>
                    <button
                      type="button"
                      className="btn btn-xs btn-primary"
                      onClick={() => {
                        onStartBlank();
                        setConfirmBlank(false);
                        onClose();
                      }}
                    >
                      Confirm blank
                    </button>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => setConfirmBlank(false)}>
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              {!confirmReset ? (
                <button
                  type="button"
                  className="btn btn-sm btn-soft"
                  style={{ color: 'var(--accent-ink)', borderColor: 'var(--accent)', alignSelf: 'flex-start' }}
                  onClick={() => setConfirmReset(true)}
                >
                  Reset sample semester data
                </button>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 12px', borderRadius: 'var(--radius-sm)', background: 'var(--accent-wash)' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--accent-ink)', flex: 1 }}>
                    Erase local edits and unlink any connected folder?
                  </span>
                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={() => {
                      onResetDemo();
                      setConfirmReset(false);
                      onClose();
                    }}
                  >
                    Confirm reset
                  </button>
                  <button type="button" className="btn btn-xs btn-soft" onClick={() => setConfirmReset(false)}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
        {tab === 'plans' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 4 }}>
                    Public overview
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                    Preview the shareable Almanac showcase page &amp; Free vs. Pro roadmap.
                  </p>
                </div>
                {onOpenLanding && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      onClose();
                      onOpenLanding();
                    }}
                  >
                    Open overview
                  </button>
                )}
              </div>
            </div>

            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
              <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 6 }}>
                Almanac Pro (Coming soon)
              </div>
              <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 8 }}>
                Core local notes, folders, 3D Library, study timer, and read-only <code>.ics</code> feeds stay <strong>$0 forever</strong>. Planned Pro ($4/mo · <strong>$2.99/mo .edu</strong> · $12–$15/semester · $29–$39/yr) adds encrypted cloud sync across devices, two-way Google Calendar, 5–10 GB cloud attachments, hosted AI, <strong>Flashcards &amp; Spaced Repetition</strong> (auto-built from Vault notes), and <strong>Exam Cram Mode &amp; Study Ledger</strong>.
              </p>
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={async () => {
                  const url = typeof window !== 'undefined' ? `${window.location.origin}/?home=1` : 'https://almanac-vin-f84d.vercel.app/?home=1';
                  try {
                    await navigator.clipboard.writeText(url);
                    onShowToast?.('Share link copied — invite 2 classmates for 1 free month at launch.');
                  } catch {
                    onShowToast?.(`Share: ${url}`);
                  }
                }}
              >
                <IconCopy size={12} /> Copy invite link
              </button>
            </div>

            <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
              <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 6 }}>
                Install as app (PWA)
              </div>
              {installed ? (
                <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                  Almanac is already installed on this device.
                </p>
              ) : installReady ? (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={async () => {
                    const out = await triggerPwaInstall();
                    if (out === 'accepted') {
                      setInstalled(true);
                      onShowToast?.('Almanac installed to your device.');
                    }
                  }}
                >
                  Install Almanac
                </button>
              ) : isIosSafari() ? (
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                  On iPhone/iPad Safari: tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.
                </p>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                  Click your browser’s <strong>Install app</strong> icon in the address bar — no app store download required.
                </p>
              )}
            </div>

            <div style={{ fontSize: 12, color: 'var(--ink-faint)', lineHeight: 1.55, paddingTop: 4 }}>
              <strong>Privacy &amp; terms:</strong> Data lives locally on this device or in your linked folder. Optional Gemini keys are header-only and stripped from backups. No tracking pixels or ads. Export or erase anytime in Backup.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
