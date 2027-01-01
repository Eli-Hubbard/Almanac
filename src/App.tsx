import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentId,
  AgentMessage,
  AlmanacState,
  CalendarEvent,
  CalendarFeed,
  ClassFile,
  EmailMessage,
  FileKind,
  LocalVaultInfo,
  NoteItem,
  ProposedBlock,
  StudyCard,
  StudyState,
  StudyTabId,
  TaskItem,
  TaskPriority,
  VaultMode,
  ViewId,
} from './types';
import { buildEmptyState, buildSeedState, countSampleItems, isSampleEmail, stripSampleData } from './data/seedData';
import {
  deleteCloudFile,
  downloadCloudFile,
  fetchCloudWorkspace,
  isSupabaseConfigured,
  supabase,
  uploadCloudFile,
  upsertCloudWorkspace,
} from './lib/supabase';
import type { CloudSyncState } from './components/CloudSyncPanel';
import {
  clearAllFileBlobs,
  clearState,
  deleteFileBlob,
  getCorruptBackup,
  getFileBlob,
  isSampleSeedingDisabled,
  loadStateDetailed,
  putFileBlob,
  saveState,
  setSampleSeedingDisabled,
} from './lib/storage';
import {
  clearVaultHandle,
  createVaultFolder,
  deleteVaultEntry,
  importFolderFromFileList,
  isFileSystemAccessSupported,
  loadVaultHandle,
  pickLocalVaultFolder,
  readVaultFileHandle,
  scanVaultDirectory,
  verifyHandlePermission,
  writeVaultBinaryFile,
  writeVaultTextFile,
} from './lib/vault';
import {
  expandAncestorFolders,
  getBaseName,
  getFileVaultPath,
  getNoteVaultPath,
  getParentFolder,
  joinPath,
  normalizeFolderPath,
  stripMdExt,
} from './lib/vaultTree';
import { diffDays, formatDuration, formatMin, nowMinutes, toDateKey, todayKey, uid } from './lib/date';
import { createNewFsrs, isCardDue } from './lib/fsrs';
import { defaultStudyState, syncCardsWithNotes } from './lib/studyEngine';
import { fetchIcsFeedText, importEventsFromIcs, parseIcsFeed, triggerBlobDownload, triggerTextDownload } from './lib/ics';
import { sendLocalNotification } from './lib/notifications';
import { eventHideKey, visibleEventsFor } from './lib/calendarFilters';
import { addDays as addDaysKey } from './lib/date';
import { buildTriageDeck, computeEnergyReshuffle, GhostBlock, inferTaskEnergy, TriageCard } from './lib/creativeFeatures';
import { QuickCaptureModal, QuickCaptureRoute } from './components/QuickCaptureModal';
import { WeeklyReceiptModal } from './components/WeeklyReceiptModal';
import { TriageStackModal } from './components/TriageStackModal';
import { RehearsalOverlay } from './components/RehearsalOverlay';
import type { MarginNote, RehearsalLog } from './types';
import { playStampMark, playTimerComplete, playTimerStart } from './lib/libraryAudio';
import {
  deleteGoogleEvent,
  disconnectGoogle,
  DiscoveredGoogleCalendar,
  getGoogleStatus,
  GoogleConnectionStatus,
  modifyGmailMessage,
  sendGmailReply,
  syncGmailInbox,
  syncGoogleCalendar,
  upsertGoogleEvent,
} from './lib/google';
import {
  analyzeEmail,
  analyzeInbox,
  answerInboxQuery,
  optionalGeminiText,
} from './agents/inboxAgent';
import {
  answerCalendarQuery,
  optionalGeminiCalendarAction,
  planSingleTask,
  totalOpenMinutes,
} from './agents/calendarAgent';
import {
  buildFlashcardsFromPrompt,
  createTaskFromSuggestion,
  extractTasksFromNote,
  extractTasksFromText,
  optionalGeminiFlashcards,
  parseNaturalTask,
} from './agents/courseAgent';
import { Shell } from './components/Shell';
import { DeskView } from './components/DeskView';
import { CalendarView } from './components/CalendarView';
import { InboxView } from './components/InboxView';
import { TasksView } from './components/TasksView';
import { NotesView } from './components/NotesView';
import { AgentDrawer } from './components/AgentDrawer';
import { CommandPalette } from './components/CommandPalette';
import { EventModal } from './components/EventModal';
import { PlanDayModal } from './components/PlanDayModal';
import { SettingsModal } from './components/SettingsModal';
import { PeekTarget, SidePeekDrawer } from './components/SidePeekDrawer';
import { FocusTimerBar } from './components/FocusTimerBar';
import { ShortcutsModal } from './components/ShortcutsModal';
import { ActiveStudySession, StudyTimerOverlay } from './components/StudyTimerOverlay';
import { LandingOverlay } from './components/LandingOverlay';
import { StudySuiteView } from './components/StudySuiteView';

const MindMapView = lazy(() =>
  import('./components/MindMapView').then((m) => ({ default: m.MindMapView }))
);

type FocusSession = ActiveStudySession;

function sweepMidnightDoneTasks(tasks: TaskItem[], todayStr: string): TaskItem[] {
  return tasks.filter((t) => {
    if (t.status !== 'done' || !t.completedAt) return true;
    const d = new Date(t.completedAt);
    if (Number.isNaN(d.getTime())) return true;
    return toDateKey(d) >= todayStr;
  });
}

export const App: React.FC = () => {
  const initialLoadRef = useRef<{ failed: boolean } | null>(null);
  const [state, setState] = useState<AlmanacState>(() => {
    const { state: saved, loadFailed } = loadStateDetailed();
    initialLoadRef.current = { failed: loadFailed };
    if (loadFailed) {
      return buildEmptyState();
    }
    if (!saved) {
      const returningFromGoogle =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('google') === 'connected';
      if (isSampleSeedingDisabled() || returningFromGoogle) {
        return buildEmptyState();
      }
      return buildSeedState();
    }
    // Resurface any already-expired snoozed emails on load
    const nowMs = Date.now();
    const emails = saved.emails.map((e) => {
      if (e.snoozedUntil && new Date(e.snoozedUntil).getTime() <= nowMs) {
        return { ...e, snoozedUntil: null, done: false, unread: true };
      }
      return e;
    });
    const todayStr = todayKey();
    const policy = saved.agentSettings.completedTaskPolicy ?? 'midnight';
    const tasks = policy === 'midnight' ? sweepMidnightDoneTasks(saved.tasks, todayStr) : saved.tasks;
    // Auto-bootstrap Study Suite for existing localStorage users who haven't opened Card Catalog yet
    let study = saved.study;
    if (!study) {
      const seededCards = syncCardsWithNotes([], saved.notes).cards;
      const seededExams = saved.events
        .filter((ev) => ev.category === 'exam' && ev.date >= todayStr)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 6)
        .map((ev) => ({
          id: uid('ex'),
          title: ev.title,
          date: ev.date,
          courseId: ev.courseId,
          dailyCap: 40,
          pauseNew: false,
        }));
      study = {
        ...defaultStudyState(),
        cards: seededCards,
        exams: seededExams,
      };
    }
    return { ...saved, tasks, study, emails: analyzeInbox(emails, saved.courses, saved.mutedSenders ?? []) };
  });
  const [view, setView] = useState<ViewId>('desk');
  const [vaultTab, setVaultTab] = useState<'notes' | 'attachments'>('notes');
  const [calendarDate, setCalendarDate] = useState<string>(() => todayKey());
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [autoOpenComposer, setAutoOpenComposer] = useState(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [notesFocusMode, setNotesFocusMode] = useState(false);
  const [notePreferredMode, setNotePreferredMode] = useState<'board' | 'read' | 'split' | 'edit' | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [activeAgent, setActiveAgent] = useState<AgentId>('inbox');
  const [agentBusy, setAgentBusy] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'appearance' | 'cloud' | 'calendars' | 'courses' | 'plans'>('appearance');
  const [cloudUserId, setCloudUserId] = useState<string | null>(null);
  const [cloudEmail, setCloudEmail] = useState<string | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>(isSupabaseConfigured ? 'signed_out' : 'off');
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<string | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudPendingOnboarding, setCloudPendingOnboarding] = useState(false);
  const [confirmBlankBanner, setConfirmBlankBanner] = useState(false);
  const cloudUserIdRef = useRef<string | null>(null);
  const cloudEmailRef = useRef<string | null>(null);
  const cloudRevisionRef = useRef<number>(0);
  const cloudPushTimerRef = useRef<number | null>(null);
  const skipNextCloudPushRef = useRef<boolean>(false);
  const cloudPendingOnboardingRef = useRef<boolean>(false);
  cloudUserIdRef.current = cloudUserId;
  cloudEmailRef.current = cloudEmail;
  cloudPendingOnboardingRef.current = cloudPendingOnboarding;
  const [landingOpen, setLandingOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('home') === '1' || params.get('welcome') === '1';
  });
  const [syncingFeedIds, setSyncingFeedIds] = useState<Set<string>>(() => new Set());
  const [googleStatus, setGoogleStatus] = useState<GoogleConnectionStatus>({ configured: false, connected: false, accounts: [] });
  const [googleCalendars, setGoogleCalendars] = useState<DiscoveredGoogleCalendar[]>([]);
  const [gmailSyncing, setGmailSyncing] = useState(false);
  const [gcalSyncing, setGcalSyncing] = useState(false);
  const [replySending, setReplySending] = useState(false);
  const [planDayDate, setPlanDayDate] = useState<string | null>(null);
  const [completingIds, setCompletingIds] = useState<Set<string>>(() => new Set());
  const [eventModal, setEventModal] = useState<Partial<CalendarEvent> | null>(null);
  const [peekTarget, setPeekTarget] = useState<PeekTarget>(null);
  const [focusSession, setFocusSession] = useState<FocusSession | null>(null);
  const [studyOverlay, setStudyOverlay] = useState<'closed' | 'setup' | 'active'>('closed');
  const [studyMinimized, setStudyMinimized] = useState(false);
  const [standUpSignal, setStandUpSignal] = useState(0);
  const [studyTab, setStudyTab] = useState<StudyTabId>('cards');
  const [libraryStudyOpen, setLibraryStudyOpen] = useState(false);
  const [weeklyReceiptOpen, setWeeklyReceiptOpen] = useState(false);
  const [triageOpen, setTriageOpen] = useState(false);
  const [rehearsalOpen, setRehearsalOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [nowTick, setNowTick] = useState(0);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  // Action-based Undo stack (⌘Z), feed cancellation, quota warning & timer refs
  const undoStackRef = useRef<Array<{ label: string; undo: () => void }>>([]);
  const deletedFeedIdsRef = useRef<Set<string>>(new Set());
  const toggleTimersRef = useRef<Map<string, number>>(new Map());
  const focusSessionRef = useRef<FocusSession | null>(null);
  const coursesRef = useRef(state.courses);
  const mutedSendersRef = useRef<string[]>(state.mutedSenders ?? []);
  const googleConnectedRef = useRef(googleStatus.connected);
  googleConnectedRef.current = googleStatus.connected;
  const calendarFeedsRef = useRef(state.calendarFeeds ?? []);
  calendarFeedsRef.current = state.calendarFeeds ?? [];
  const lastGoogleAutoSyncRef = useRef<number>(Date.now());
  const syncGmailFnRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  const syncGcalFnRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  const syncFeedFnRef = useRef<(feed: CalendarFeed, silent?: boolean) => Promise<void>>(async () => {});
  const quotaWarnedRef = useRef(false);
  const latestStateRef = useRef(state);
  const pendingSaveRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);
  focusSessionRef.current = focusSession;
  coursesRef.current = state.courses;
  mutedSendersRef.current = state.mutedSenders ?? [];
  latestStateRef.current = state;

  // Local Obsidian-compatible Vault state
  const vaultHandleRef = useRef<FileSystemDirectoryHandle | null>(null);
  const fileHandlesRef = useRef<Map<string, FileSystemFileHandle>>(new Map());
  const writeTimersRef = useRef<Map<string, number>>(new Map());
  const [vaultMode, setVaultMode] = useState<VaultMode>('browser');
  const [vaultName, setVaultName] = useState('');
  const [vaultNeedsPermission, setVaultNeedsPermission] = useState(false);
  const [vaultLastSyncedAt, setVaultLastSyncedAt] = useState<string | undefined>(undefined);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [mindMapFolder, setMindMapFolder] = useState('');

  // Check for previously linked local vault handle on launch
  useEffect(() => {
    let active = true;
    (async () => {
      if (!isFileSystemAccessSupported()) return;
      const savedHandle = await loadVaultHandle();
      if (!savedHandle || !active) return;
      vaultHandleRef.current = savedHandle;
      setVaultMode('disk');
      setVaultName(savedHandle.name);
      const granted = await verifyHandlePermission(savedHandle, false);
      if (!active) return;
      setVaultNeedsPermission(!granted);
      if (granted) {
        setVaultBusy(true);
        try {
          const scanned = await scanVaultDirectory(savedHandle, state.courses, state.notes, state.files);
          if (!active) return;
          fileHandlesRef.current = scanned.fileHandles;
          setState((s) => ({
            ...s,
            vaultFolders: scanned.folders,
            notes: scanned.notes,
            files: scanned.files,
          }));
          setVaultLastSyncedAt(new Date().toISOString());
        } finally {
          if (active) setVaultBusy(false);
        }
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const vaultFolders = useMemo(
    () => state.vaultFolders ?? [],
    [state.vaultFolders]
  );

  const vaultInfo: LocalVaultInfo = useMemo(
    () => ({
      supported: isFileSystemAccessSupported(),
      connected: vaultMode === 'disk' || vaultMode === 'imported',
      mode: vaultMode,
      name: vaultName || 'Browser Vault',
      needsPermission: vaultNeedsPermission,
      lastSyncedAt: vaultLastSyncedAt,
      noteCount: state.notes.length,
      fileCount: state.files.length,
      folderCount: expandAncestorFolders([
        ...vaultFolders,
        ...state.notes.map((n) => n.folderPath ?? ''),
        ...state.files.map((f) => f.folderPath ?? ''),
      ]).length,
    }),
    [vaultMode, vaultName, vaultNeedsPermission, vaultLastSyncedAt, state.notes, state.files, vaultFolders]
  );

  // Resolve and apply light / dark theme
  const themePref = state.agentSettings.theme ?? 'light';
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themePref === 'system' ? (systemDark ? 'dark' : 'light') : themePref;
  const activeThemePack = state.agentSettings.themePack ?? 'almanac';

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.palette = activeThemePack;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolvedTheme === 'dark' ? '#131210' : '#F9F8F6');
  }, [resolvedTheme, activeThemePack]);

  const handleToggleTheme = () => {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    setState((s) => ({ ...s, agentSettings: { ...s.agentSettings, theme: next } }));
  };

  const storageLockedRef = useRef<boolean>(false);
  const [storageLoadFailed, setStorageLoadFailed] = useState<boolean>(false);

  useEffect(() => {
    if (initialLoadRef.current?.failed) {
      storageLockedRef.current = true;
      setStorageLoadFailed(true);
    }
  }, []);

  const persistNow = useCallback((nextState: AlmanacState) => {
    if (storageLockedRef.current) return;
    if (pendingSaveRef.current !== null) {
      window.clearTimeout(pendingSaveRef.current);
      pendingSaveRef.current = null;
    }
    latestStateRef.current = nextState;
    saveState(nextState, () => {
      if (!quotaWarnedRef.current && !unmountedRef.current) {
        quotaWarnedRef.current = true;
        setToast({
          text: 'Browser storage is full — export a backup or connect a local folder to avoid losing edits.',
        });
      }
    });
  }, []);

  const flushPendingSave = useCallback(() => {
    if (storageLockedRef.current) return;
    if (pendingSaveRef.current === null) return;
    window.clearTimeout(pendingSaveRef.current);
    pendingSaveRef.current = null;
    saveState(latestStateRef.current, () => {
      if (!quotaWarnedRef.current && !unmountedRef.current) {
        quotaWarnedRef.current = true;
        setToast({
          text: 'Browser storage is full — export a backup or connect a local folder to avoid losing edits.',
        });
      }
    });
  }, []);

  // Debounced localStorage persistence (450ms) to avoid synchronous JSON.stringify on every keystroke/tick
  useEffect(() => {
    latestStateRef.current = state;
    if (storageLockedRef.current) return;
    if (pendingSaveRef.current !== null) {
      window.clearTimeout(pendingSaveRef.current);
    }
    pendingSaveRef.current = window.setTimeout(() => {
      pendingSaveRef.current = null;
      if (storageLockedRef.current) return;
      saveState(latestStateRef.current, () => {
        if (!quotaWarnedRef.current && !unmountedRef.current) {
          quotaWarnedRef.current = true;
          setToast({
            text: 'Browser storage is full — export a backup or connect a local folder to avoid losing edits.',
          });
        }
      });
    }, 450);
  }, [state]);

  // Flush any pending save immediately on tab hide, page exit, or unmount (zero data loss)
  useEffect(() => {
    unmountedRef.current = false;
    const onVisibilityChange = () => {
      if (document.hidden) flushPendingSave();
    };
    window.addEventListener('beforeunload', flushPendingSave);
    window.addEventListener('pagehide', flushPendingSave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      unmountedRef.current = true;
      window.removeEventListener('beforeunload', flushPendingSave);
      window.removeEventListener('pagehide', flushPendingSave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // 60-second clock tick + resurface expired snoozed emails + midnight completed-task sweep
  // Pauses entirely while tab is hidden and catches up immediately when returning if >= 60s elapsed
  useEffect(() => {
    let lastTickAt = Date.now();
    const runClockTick = () => {
      lastTickAt = Date.now();
      setNowTick((t) => t + 1);
      const nowMs = lastTickAt;
      const todayStr = todayKey();
      const nowDate = new Date(nowMs);
      const nowHHMM = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`;
      setState((s) => {
        const hasExpired = s.emails.some((e) => e.snoozedUntil && new Date(e.snoozedUntil).getTime() <= nowMs);
        const policy = s.agentSettings.completedTaskPolicy ?? 'midnight';
        const nextTasks = policy === 'midnight' ? sweepMidnightDoneTasks(s.tasks, todayStr) : s.tasks;
        const tasksChanged = nextTasks.length !== s.tasks.length;
        const curStudy = s.study;
        const shouldRemindLedger =
          curStudy !== undefined &&
          curStudy.ledgerReminderEnabled !== false &&
          curStudy.lastCloseDate !== todayStr &&
          curStudy.lastLedgerNotifDate !== todayStr &&
          nowHHMM >= (curStudy.ledgerReminderTime || '20:00');
        if (!hasExpired && !tasksChanged && !shouldRemindLedger) return s;
        if (shouldRemindLedger) {
          sendLocalNotification(
            'Evening Desk Ledger',
            'Time to log today’s study reflection and close your desk.'
          );
        }
        const emails = hasExpired
          ? analyzeInbox(
              s.emails.map((e) =>
                e.snoozedUntil && new Date(e.snoozedUntil).getTime() <= nowMs
                  ? { ...e, snoozedUntil: null, done: false, unread: true }
                  : e
              ),
              s.courses,
              s.mutedSenders ?? []
            )
          : s.emails;
        const study = shouldRemindLedger && curStudy
          ? { ...curStudy, lastLedgerNotifDate: todayStr }
          : s.study;
        return { ...s, emails, tasks: nextTasks, study };
      });
    };
    const id = window.setInterval(() => {
      if (document.hidden) return;
      runClockTick();
    }, 60_000);
    const onVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastTickAt >= 60_000) {
        runClockTick();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Log completed focus sessions automatically into the calm Study Ink Heatmap
  const logStudyActivity = useCallback(
    (entry: {
      minutes: number;
      cardsReviewed: number;
      courseId?: string;
      kind: 'focus' | 'cards' | 'blurt' | 'cram' | 'plates';
    }) => {
      if (entry.minutes <= 0 && entry.cardsReviewed <= 0) return;
      const dateKey = todayKey();
      setState((s) => {
        const cur = s.study ?? defaultStudyState();
        const logs = [...cur.logs];
        const existingIdx = logs.findIndex(
          (l) => l.date === dateKey && l.kind === entry.kind && (l.courseId ?? '') === (entry.courseId ?? '')
        );
        if (existingIdx !== -1) {
          logs[existingIdx] = {
            ...logs[existingIdx],
            minutes: logs[existingIdx].minutes + entry.minutes,
            cardsReviewed: logs[existingIdx].cardsReviewed + entry.cardsReviewed,
          };
        } else {
          logs.push({
            id: uid('sl'),
            date: dateKey,
            minutes: entry.minutes,
            cardsReviewed: entry.cardsReviewed,
            courseId: entry.courseId,
            kind: entry.kind,
          });
        }
        return { ...s, study: { ...cur, logs } };
      });
    },
    []
  );

  // Focus timer 1s tick (logs completed focus blocks outside updater to stay StrictMode-safe)
  const loggedFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusSession?.running) return;
    const id = window.setInterval(() => {
      const cur = focusSessionRef.current;
      if (cur && cur.running && cur.secondsLeft <= 1 && cur.phase !== 'break') {
        const key = `${cur.taskTitle}:${cur.totalSeconds}`;
        if (loggedFocusRef.current !== key) {
          loggedFocusRef.current = key;
          const focusedMin = Math.max(1, Math.round(cur.totalSeconds / 60));
          logStudyActivity({ minutes: focusedMin, cardsReviewed: 0, kind: 'focus' });
        }
      } else if (cur && cur.secondsLeft > 2) {
        loggedFocusRef.current = null;
      }
      setFocusSession((prev) => {
        if (!prev || !prev.running) return prev;
        if (prev.secondsLeft <= 1) {
          playTimerComplete();
          if (prev.phase !== 'break' && prev.breakMinutes && prev.breakMinutes > 0) {
            sendLocalNotification('Study block complete', `Time for a ${prev.breakMinutes}m break.`);
            setToast({ text: `Break started (${prev.breakMinutes}m) — rest your eyes.` });
            return {
              ...prev,
              phase: 'break',
              secondsLeft: prev.breakMinutes * 60,
              totalSeconds: prev.breakMinutes * 60,
              running: true,
            };
          }
          const doneLabel = prev.phase === 'break' ? 'Break over' : 'Focus block complete';
          sendLocalNotification(doneLabel, `Time is up for "${prev.taskTitle}".`);
          setToast({
            text:
              prev.phase === 'break'
                ? `Break finished: "${prev.taskTitle}".`
                : `Focus block finished: "${prev.taskTitle}".`,
          });
          return { ...prev, secondsLeft: 0, running: false };
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [focusSession?.running, logStudyActivity]);

  // Clean up pending debounce & task-completion timers on unmount
  useEffect(() => {
    return () => {
      writeTimersRef.current.forEach((t) => window.clearTimeout(t));
      writeTimersRef.current.clear();
      toggleTimersRef.current.forEach((t) => window.clearTimeout(t));
      toggleTimersRef.current.clear();
    };
  }, []);

  // Global Cmd+K / Cmd+Z (action Undo outside text inputs) / Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && key === 'j') {
        e.preventDefault();
        setQuickCaptureOpen((v) => !v);
      } else if (mod && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (mod && !e.shiftKey && key === 'z' && !inEditable) {
        const entry = undoStackRef.current.pop();
        if (entry) {
          e.preventDefault();
          setUndoCount(undoStackRef.current.length);
          entry.undo();
          setToast({ text: `Undid: ${entry.label}` });
        }
      } else if (e.key === 'Escape') {
        if (landingOpen) setLandingOpen(false);
        else if (libraryStudyOpen) setLibraryStudyOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (agentOpen) setAgentOpen(false);
        else if (eventModal) setEventModal(null);
        else if (planDayDate !== null) setPlanDayDate(null);
        else if (peekTarget) setPeekTarget(null);
      } else if (!inEditable && !mod && !e.altKey) {
        const studyModalOpen = studyOverlay !== 'closed' && !studyMinimized;
        const anyOverlay =
          landingOpen ||
          libraryStudyOpen ||
          studyModalOpen ||
          paletteOpen || shortcutsOpen || settingsOpen || agentOpen || eventModal !== null || planDayDate !== null || peekTarget !== null;
        if (e.key === '?') {
          e.preventDefault();
          setShortcutsOpen((v) => !v);
        } else if (!anyOverlay) {
          if (e.key === '1') { e.preventDefault(); setView('desk'); }
          else if (e.key === '2') { e.preventDefault(); setView('calendar'); }
          else if (e.key === '3') { e.preventDefault(); setView('inbox'); }
          else if (e.key === '4') { e.preventDefault(); setView('tasks'); }
          else if (e.key === '5') { e.preventDefault(); setView('notes'); }
          else if (e.key === '6') { e.preventDefault(); setView('mindmap'); }
          else if (e.key === '7') { e.preventDefault(); setView('study'); }
          else if (e.shiftKey && key === 'v') {
            e.preventDefault();
            setView('notes');
            setVaultTab((t) => (t === 'notes' ? 'attachments' : 'notes'));
          } else if (e.shiftKey && key === 'd') {
            e.preventDefault();
            const next = resolvedTheme === 'dark' ? 'light' : 'dark';
            setState((s) => ({ ...s, agentSettings: { ...s.agentSettings, theme: next } }));
          } else if (key === 'p' && !e.shiftKey) {
            e.preventDefault();
            setPlanDayDate(todayKey());
          } else if (key === 'c' && !e.shiftKey) {
            e.preventDefault();
            setEventModal({ date: todayKey(), startMin: 600, endMin: 660 });
          } else if (key === 'a' && !e.shiftKey && view !== 'mindmap' && state.agentSettings.showAssistants !== false) {
            e.preventDefault();
            setAgentOpen((v) => !v);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [landingOpen, libraryStudyOpen, studyOverlay, studyMinimized, paletteOpen, shortcutsOpen, settingsOpen, agentOpen, eventModal, planDayDate, peekTarget, resolvedTheme, view, state.agentSettings.showAssistants]);

  // Scroll to top when switching views and exit Notes focus mode when leaving Notes
  useEffect(() => {
    window.scrollTo(0, 0);
    if (view !== 'notes') setNotesFocusMode(false);
    if (view !== 'mindmap') setLibraryStudyOpen(false);
  }, [view]);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4600);
    return () => clearTimeout(t);
  }, [toast]);

  const showToast = useCallback((text: string, undo?: () => void) => {
    if (undo) {
      undoStackRef.current.push({ label: text.replace(/\.$/, ''), undo });
      if (undoStackRef.current.length > 25) undoStackRef.current.shift();
      setUndoCount(undoStackRef.current.length);
    }
    setToast({ text, undo });
  }, []);

  const handleGlobalUndo = () => {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    setUndoCount(undoStackRef.current.length);
    entry.undo();
    setToast({ text: `Undid: ${entry.label}` });
  };

  const handleQuickCaptureSubmit = (raw: string, route: QuickCaptureRoute) => {
    if (route === 'note') {
      const body = raw.replace(/^(note|memo|idea):\s*/i, '').trim();
      const title = body.slice(0, 48) || 'Quick Note';
      const note: NoteItem = {
        id: uid('note'),
        title,
        content: `# ${title}\n\n${body}\n`,
        tags: [],
        updatedAt: new Date().toISOString(),
      };
      handleSaveNote(note);
      setSelectedNoteId(note.id);
      setVaultTab('notes');
      setView('notes');
      showToast(`Captured note "${title}".`);
      return;
    }
    if (route === 'event') {
      const cleaned = raw.replace(/^(block|event|cal):\s*/i, '').trim();
      setEventModal({ title: cleaned, date: today, startMin: 14 * 60, endMin: 15 * 60 });
      return;
    }
    handleQuickAddTask(raw);
  };

  const navigateTo = useCallback((nextView: ViewId, openAttachments?: boolean) => {
    if (nextView === 'files') {
      setVaultTab('attachments');
      setView('notes');
      return;
    }
    if (nextView === 'notes' && openAttachments !== undefined) {
      setVaultTab(openAttachments ? 'attachments' : 'notes');
    }
    setView(nextView);
  }, []);

  const showAssistants = state.agentSettings.showAssistants !== false;
  const today = todayKey();
  const replyEmails = state.emails.filter((e) => !e.done && e.needsReply);
  const openTasksCount = state.tasks.filter((t) => t.status !== 'done').length;
  const visibleEvents = useMemo(
    () => visibleEventsFor(state.events, state.hiddenGoogleCalendarKeys, state.hiddenEventKeys),
    [state.events, state.hiddenGoogleCalendarKeys, state.hiddenEventKeys]
  );
  const todayEventsCount = visibleEvents.filter((e) => e.date === today).length;
  const openFreeMin = useMemo(
    () => totalOpenMinutes(visibleEvents, today, state.schedulePrefs, true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleEvents, today, state.schedulePrefs, nowTick]
  );

  // Study Suite derived state & handlers (Card Catalog)
  const studyState: StudyState = state.study ?? defaultStudyState();
  const studyDueCount = useMemo(
    () => studyState.cards.filter((c) => isCardDue(c.fsrs)).length,
    [studyState.cards, nowTick]
  );
  const dueCourseIds = useMemo(
    () => Array.from(new Set(studyState.cards.filter((c) => isCardDue(c.fsrs) && c.courseId).map((c) => c.courseId!))),
    [studyState.cards, nowTick]
  );
  const examSoonCourseIds = useMemo(
    () =>
      Array.from(
        new Set(
          visibleEvents
            .filter((ev) => ev.category === 'exam' && ev.courseId && diffDays(today, ev.date) >= 0 && diffDays(today, ev.date) <= 7)
            .map((ev) => ev.courseId!)
        )
      ),
    [visibleEvents, today]
  );
  const triageDeck = useMemo(() => buildTriageDeck({ ...state, events: visibleEvents }, today), [state, visibleEvents, today]);

  const handleAcceptGhostBlock = (ghost: GhostBlock) => {
    const ev: CalendarEvent = {
      id: uid('ev'),
      title: ghost.title,
      date: ghost.date,
      startMin: ghost.startMin,
      endMin: ghost.endMin,
      category: 'study',
      courseId: ghost.courseId,
      source: 'manual',
    };
    setState((s) => ({
      ...s,
      events: [...s.events, ev],
      tasks: s.tasks.map((t) => (t.id === ghost.taskId ? { ...t, scheduledEventId: ev.id } : t)),
    }));
    showToast(`Scheduled "${ghost.title}" at ${formatMin(ghost.startMin)}.`, () =>
      setState((s) => ({
        ...s,
        events: s.events.filter((x) => x.id !== ev.id),
        tasks: s.tasks.map((t) => (t.id === ghost.taskId ? { ...t, scheduledEventId: undefined } : t)),
      }))
    );
  };

  const handleApplyEnergyReshuffle = (mode: 'fried' | 'locked_in') => {
    const swaps = computeEnergyReshuffle(visibleEvents, state.tasks, calendarDate, mode, state.schedulePrefs);
    setState((s) => {
      if (swaps.length === 0) return { ...s, energyMode: mode };
      const byId = new Map(swaps.map((sw) => [sw.eventId, sw]));
      return {
        ...s,
        energyMode: mode,
        events: s.events.map((ev) => {
          const sw = byId.get(ev.id);
          return sw ? { ...ev, date: sw.toDate, startMin: sw.toStartMin, endMin: sw.toEndMin } : ev;
        }),
      };
    });
    if (swaps.length === 0) {
      showToast(mode === 'fried' ? 'Energy set to light — ghost blocks will skip late deep work.' : 'Energy set to locked in — no late deep blocks to pull forward.');
    } else {
      showToast(
        mode === 'fried'
          ? `Lightened evening: moved ${swaps.length} heavy block${swaps.length === 1 ? '' : 's'} to tomorrow morning.`
          : `Pulled "${swaps[0].title}" earlier into your peak focus window.`
      );
    }
  };

  const handleTriageAction = (card: TriageCard, action: 'today' | 'push' | 'done') => {
    if (card.kind === 'task') {
      if (action === 'done') handleToggleTask(card.refId);
      else if (action === 'push') {
        const tomorrow = addDaysKey(today, 1);
        setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === card.refId ? { ...t, dueDate: tomorrow } : t)) }));
      } else {
        setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === card.refId ? { ...t, dueDate: today } : t)) }));
      }
    } else if (card.kind === 'email' && action === 'done') {
      setState((s) => ({ ...s, emails: s.emails.map((em) => (em.id === card.refId ? { ...em, done: true, unread: false } : em)) }));
    }
  };

  const handleSaveRehearsalLog = (log: RehearsalLog, createCards: boolean) => {
    setState((s) => {
      const curStudy = s.study ?? defaultStudyState();
      const newCards: StudyCard[] = createCards
        ? log.weakTopics.map((topic, idx) => ({
            id: uid('sc'),
            front: `Review weak topic from ${log.title}: **${topic}**`,
            back: `Re-practice this concept and write one worked example.`,
            courseId: log.courseId,
            tags: ['rehearsal'],
            kind: 'manual',
            fsrs: createNewFsrs(),
            starred: true,
            orderIndex: idx,
          }))
        : [];
      return {
        ...s,
        rehearsalLogs: [log, ...(s.rehearsalLogs ?? [])].slice(0, 80),
        study: {
          ...curStudy,
          cards: [...newCards, ...curStudy.cards],
          logs: [
            {
              id: uid('sl'),
              date: log.date,
              minutes: log.minutes,
              cardsReviewed: 0,
              courseId: log.courseId,
              kind: 'focus',
              note: `Rehearsal: ${log.title}${log.scorePct !== undefined ? ` (${log.scorePct}%)` : ''}`,
            },
            ...curStudy.logs,
          ],
        },
      };
    });
    showToast(`Logged ${log.minutes}m rehearsal${createCards ? ` + ${log.weakTopics.length} review card${log.weakTopics.length === 1 ? '' : 's'}` : ''}.`);
  };

  const handleAddMarginNote = (noteId: string, quote: string, comment: string, remindInDays?: number) => {
    const mn: MarginNote = {
      id: uid('mn'),
      noteId,
      quote,
      comment,
      createdAt: new Date().toISOString(),
      remindDate: remindInDays ? addDaysKey(today, remindInDays) : undefined,
    };
    setState((s) => ({ ...s, marginNotes: [mn, ...(s.marginNotes ?? [])].slice(0, 200) }));
    showToast(remindInDays ? `Margin note pinned · re-read ${mn.remindDate}.` : 'Margin note pinned (outside .md).');
  };

  const handleDeleteMarginNote = (id: string) => {
    setState((s) => ({ ...s, marginNotes: (s.marginNotes ?? []).filter((m) => m.id !== id) }));
  };

  const handleCreateCardFromMargin = (mn: MarginNote, courseId?: string) => {
    const card: StudyCard = {
      id: uid('sc'),
      front: mn.comment || `Recall: “${mn.quote}”`,
      back: mn.quote,
      courseId,
      tags: ['margin'],
      kind: 'manual',
      fsrs: createNewFsrs(),
      starred: false,
      orderIndex: 0,
    };
    setState((s) => {
      const cur = s.study ?? defaultStudyState();
      return {
        ...s,
        marginNotes: (s.marginNotes ?? []).map((m) => (m.id === mn.id ? { ...m, cardCreated: true } : m)),
        study: { ...cur, cards: [card, ...cur.cards] },
      };
    });
    showToast('Added margin note to Card Stacks.');
  };
  const ledgerClosedToday = studyState.lastCloseDate === today;
  const ledgerMinutesToday = useMemo(
    () => studyState.logs.filter((l) => l.date === today).reduce((sum, l) => sum + l.minutes, 0),
    [studyState.logs, today]
  );
  const ledgerCardsToday = useMemo(
    () => studyState.logs.filter((l) => l.date === today).reduce((sum, l) => sum + l.cardsReviewed, 0),
    [studyState.logs, today]
  );
  const ledgerDueTomorrow = useMemo(() => {
    const endTomorrow = new Date();
    endTomorrow.setDate(endTomorrow.getDate() + 1);
    endTomorrow.setHours(23, 59, 59, 999);
    return studyState.cards.filter((c) => isCardDue(c.fsrs, endTomorrow)).length;
  }, [studyState.cards, nowTick]);

  const handleLogDailyLedger = useCallback(
    (reflection: string) => {
      playStampMark();
      setState((s) => {
        const cur = s.study ?? defaultStudyState();
        return {
          ...s,
          study: {
            ...cur,
            lastCloseDate: todayKey(),
            closeReflection: reflection || cur.closeReflection || '',
          },
        };
      });
      showToast('Desk Ledger logged for today — tucked away until tomorrow.');
    },
    [showToast]
  );

  const handleUpdateLedgerReminder = useCallback((time: string, enabled: boolean) => {
    setState((s) => {
      const cur = s.study ?? defaultStudyState();
      return {
        ...s,
        study: {
          ...cur,
          ledgerReminderTime: time || '20:00',
          ledgerReminderEnabled: enabled,
          lastLedgerNotifDate: enabled ? undefined : cur.lastLedgerNotifDate,
        },
      };
    });
  }, []);

  const handleAskArchivistCard = useCallback(
    async (prompt: string, defaultCourseId?: string) => {
      const clean = prompt.trim();
      if (!clean) return;
      const apiKey = state.agentSettings.aiApiKey;
      let drafts = apiKey.trim()
        ? await optionalGeminiFlashcards(apiKey, state.agentSettings.aiModel, clean, state.courses, defaultCourseId)
        : null;
      if (!drafts || drafts.length === 0) {
        drafts = buildFlashcardsFromPrompt(clean, state.courses, defaultCourseId);
      }
      if (drafts.length === 0) {
        showToast('Describe a term, concept, or question for Archivist.');
        return;
      }
      const created: StudyCard[] = drafts.map((d, idx) => ({
        id: uid('sc'),
        front: d.front,
        back: d.back,
        courseId: d.courseId,
        tags: d.tags,
        kind: 'manual',
        fsrs: createNewFsrs(),
        starred: false,
        orderIndex: idx,
      }));
      setState((s) => {
        const cur = s.study ?? defaultStudyState();
        return { ...s, study: { ...cur, cards: [...created, ...cur.cards] } };
      });
      showToast(
        `Archivist created ${created.length} Markdown card${created.length === 1 ? '' : 's'} in Card Stacks.`
      );
    },
    [state.agentSettings.aiApiKey, state.agentSettings.aiModel, state.courses, showToast]
  );
  const nextExamLabel = useMemo(() => {
    const upcoming = studyState.exams
      .map((ex) => ({ ex, days: diffDays(today, ex.date) }))
      .filter((x) => x.days >= 0)
      .sort((a, b) => a.days - b.days)[0];
    if (!upcoming) return undefined;
    return `${upcoming.ex.title} (${upcoming.days === 0 ? 'Today' : `${upcoming.days}d`})`;
  }, [studyState.exams, today]);

  const handleUpdateStudy = useCallback((updater: (prev: StudyState) => StudyState) => {
    setState((s) => ({
      ...s,
      study: updater(s.study ?? defaultStudyState()),
    }));
  }, []);

  const handleSyncCardsFromNotes = useCallback(() => {
    setState((s) => {
      const cur = s.study ?? defaultStudyState();
      const res = syncCardsWithNotes(cur.cards, s.notes);
      setToast({
        text:
          res.added === 0 && res.updated === 0
            ? 'Card Catalog is already in sync with your Vault notes.'
            : `Synced notes into Catalog (+${res.added} new, ${res.updated} updated).`,
      });
      return { ...s, study: { ...cur, cards: res.cards } };
    });
  }, []);

  const handleAddStudyCards = useCallback((cards: StudyCard[]) => {
    if (cards.length === 0) return;
    setState((s) => {
      const cur = s.study ?? defaultStudyState();
      return { ...s, study: { ...cur, cards: [...cards, ...cur.cards] } };
    });
  }, []);

  const handleTrackExamInCram = useCallback(
    (ev: CalendarEvent) => {
      setState((s) => {
        const cur = s.study ?? defaultStudyState();
        const exists = cur.exams.some(
          (ex) => ex.date === ev.date && ex.title.toLowerCase() === ev.title.toLowerCase()
        );
        if (exists) return s;
        return {
          ...s,
          study: {
            ...cur,
            exams: [
              ...cur.exams,
              {
                id: uid('ex'),
                title: ev.title,
                date: ev.date,
                courseId: ev.courseId,
                dailyCap: 40,
                pauseNew: false,
              },
            ],
          },
        };
      });
      setStudyTab('cram');
      if (view === 'mindmap') setLibraryStudyOpen(true);
      else setView('study');
      showToast(`Added "${ev.title}" to Exam Cram Box.`);
    },
    [view, showToast]
  );

  // Top alert strip for unanswered emails & unmistakable sample data banner
  const sampleCount = useMemo(() => countSampleItems(state), [state]);
  const showSampleBanner =
    sampleCount > 0 &&
    view !== 'mindmap' &&
    !(view === 'notes' && notesFocusMode);

  const cloudStatusLabel = !isSupabaseConfigured
    ? undefined
    : !cloudEmail
    ? 'Sign in to sync'
    : cloudPendingOnboarding
    ? 'Finish cloud setup'
    : cloudSyncState === 'syncing'
    ? 'Syncing…'
    : cloudSyncState === 'error'
    ? 'Sync issue'
    : 'Cloud synced';

  const hydrateFromCloud = useCallback(
    async (userId: string, email: string | null, opts?: { onlyIfNewer?: boolean }) => {
      if (!isSupabaseConfigured || !supabase) return;
      if (opts?.onlyIfNewer && cloudPushTimerRef.current !== null) return;
      setCloudSyncState('syncing');
      setCloudSyncError(null);
      try {
        const row = await fetchCloudWorkspace(userId);
        if (cloudUserIdRef.current !== userId) return;
        if (row && row.data && typeof row.data === 'object') {
          if (opts?.onlyIfNewer && row.revision <= cloudRevisionRef.current) {
            setCloudSyncState('synced');
            return;
          }
          const incoming = row.data;
          const localAiKey = latestStateRef.current.agentSettings.aiApiKey ?? '';
          const todayStr = todayKey();
          const policy = incoming.agentSettings?.completedTaskPolicy ?? 'midnight';
          const tasks =
            policy === 'midnight'
              ? sweepMidnightDoneTasks(incoming.tasks ?? [], todayStr)
              : (incoming.tasks ?? []);
          const courses = incoming.courses ?? [];
          const muted = incoming.mutedSenders ?? [];
          const hydrated: AlmanacState = {
            ...incoming,
            courses,
            tasks,
            study: incoming.study ?? defaultStudyState(),
            emails: analyzeInbox(incoming.emails ?? [], courses, muted),
            agentSettings: {
              ...incoming.agentSettings,
              aiApiKey: incoming.agentSettings?.aiApiKey || localAiKey,
            },
          };
          cloudRevisionRef.current = row.revision;
          cloudPendingOnboardingRef.current = false;
          setCloudPendingOnboarding(false);
          setSampleSeedingDisabled(true);
          storageLockedRef.current = false;
          setStorageLoadFailed(false);
          skipNextCloudPushRef.current = true;
          setState(hydrated);
          persistNow(hydrated);
          setCloudLastSyncedAt(row.updated_at);
          setCloudSyncState('synced');
        } else {
          cloudRevisionRef.current = 0;
          cloudPendingOnboardingRef.current = true;
          setCloudPendingOnboarding(true);
          setCloudLastSyncedAt(null);
          setCloudSyncState('synced');
          if (!opts?.onlyIfNewer) {
            setToast({
              text: `Signed in${email ? ` as ${email}` : ''}. Open Cloud settings to upload your real data or start blank.`,
            });
          }
        }
      } catch (err) {
        if (cloudUserIdRef.current !== userId) return;
        setCloudSyncState('error');
        setCloudSyncError(err instanceof Error ? err.message : 'Could not reach Supabase.');
      }
    },
    [persistNow]
  );

  const pushStateToCloud = useCallback(async (targetState: AlmanacState, userId: string) => {
    if (!isSupabaseConfigured || !supabase) return;
    setCloudSyncState('syncing');
    setCloudSyncError(null);
    try {
      const nextRev = cloudRevisionRef.current + 1;
      const saved = await upsertCloudWorkspace(userId, targetState, nextRev);
      if (cloudUserIdRef.current !== userId) return;
      cloudRevisionRef.current = saved.revision;
      setCloudLastSyncedAt(saved.updated_at);
      setCloudSyncState('synced');
    } catch (err) {
      if (cloudUserIdRef.current !== userId) return;
      setCloudSyncState('error');
      setCloudSyncError(err instanceof Error ? err.message : 'Could not save to Supabase.');
    }
  }, []);

  // Supabase Auth session init & listener
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const user = data.session?.user;
      if (user) {
        cloudUserIdRef.current = user.id;
        cloudEmailRef.current = user.email ?? null;
        setCloudUserId(user.id);
        setCloudEmail(user.email ?? null);
        void hydrateFromCloud(user.id, user.email ?? null);
      } else {
        setCloudSyncState('signed_out');
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user;
      if (event === 'SIGNED_OUT' || !user) {
        if (cloudPushTimerRef.current !== null) {
          window.clearTimeout(cloudPushTimerRef.current);
          cloudPushTimerRef.current = null;
        }
        cloudUserIdRef.current = null;
        cloudEmailRef.current = null;
        cloudRevisionRef.current = 0;
        cloudPendingOnboardingRef.current = false;
        setCloudUserId(null);
        setCloudEmail(null);
        setCloudLastSyncedAt(null);
        setCloudSyncError(null);
        setCloudPendingOnboarding(false);
        setCloudSyncState('signed_out');
        return;
      }
      if (event === 'TOKEN_REFRESHED' && cloudUserIdRef.current === user.id) return;
      if (cloudUserIdRef.current !== user.id) {
        cloudUserIdRef.current = user.id;
        cloudEmailRef.current = user.email ?? null;
        setCloudUserId(user.id);
        setCloudEmail(user.email ?? null);
        window.setTimeout(() => {
          void hydrateFromCloud(user.id, user.email ?? null);
        }, 0);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
      if (cloudPushTimerRef.current !== null) {
        window.clearTimeout(cloudPushTimerRef.current);
        cloudPushTimerRef.current = null;
      }
    };
  }, [hydrateFromCloud]);

  // Debounced cloud push whenever local state changes while signed in & onboarded
  useEffect(() => {
    const uidNow = cloudUserIdRef.current;
    if (!isSupabaseConfigured || !uidNow || cloudPendingOnboardingRef.current || storageLockedRef.current) return;
    if (skipNextCloudPushRef.current) {
      skipNextCloudPushRef.current = false;
      return;
    }
    if (cloudPushTimerRef.current !== null) {
      window.clearTimeout(cloudPushTimerRef.current);
    }
    cloudPushTimerRef.current = window.setTimeout(() => {
      cloudPushTimerRef.current = null;
      const currentUid = cloudUserIdRef.current;
      if (!currentUid || cloudPendingOnboardingRef.current || storageLockedRef.current) return;
      void pushStateToCloud(latestStateRef.current, currentUid);
    }, 1200);
  }, [state, pushStateToCloud]);

  // Pull updates when returning to tab or coming back online
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const pullIfIdle = () => {
      if (document.hidden) return;
      const uidNow = cloudUserIdRef.current;
      if (!uidNow || cloudPendingOnboardingRef.current || cloudPushTimerRef.current !== null) return;
      void hydrateFromCloud(uidNow, cloudEmailRef.current, { onlyIfNewer: true });
    };
    window.addEventListener('online', pullIfIdle);
    document.addEventListener('visibilitychange', pullIfIdle);
    return () => {
      window.removeEventListener('online', pullIfIdle);
      document.removeEventListener('visibilitychange', pullIfIdle);
    };
  }, [hydrateFromCloud]);

  const urgentAlertKey = `reply_${replyEmails.map((e) => e.id).sort().join('_')}`;
  const showAlertStrip =
    replyEmails.length > 0 &&
    !state.dismissedAlerts.includes(urgentAlertKey) &&
    view !== 'inbox' &&
    view !== 'mindmap' &&
    !(view === 'notes' && notesFocusMode);

  // --- Email Handlers ---
  // Real Gmail & 2-Way Google Calendar sync helpers
  const handleSyncGmail = useCallback(async (silent = false) => {
    setGmailSyncing(true);
    try {
      const { emails: incoming, email, accounts } = await syncGmailInbox();
      if (email) setGoogleStatus({ configured: true, connected: true, email, accounts });
      let addedCount = 0;
      let replyAddedCount = 0;
      setState((s) => {
        const cleanedBase = s.emails.filter((e) => !isSampleEmail(e.id) || (e.sentReplies?.length ?? 0) > 0);
        const existingKeys = new Set(
          cleanedBase
            .filter((e) => e.gmailMessageId)
            .map((e) => `${(e.accountEmail ?? '').toLowerCase()}::${e.gmailMessageId}`)
        );
        const existingBare = new Set(
          cleanedBase.filter((e) => e.gmailMessageId && !e.accountEmail).map((e) => e.gmailMessageId!)
        );
        const newItems: EmailMessage[] = [];
        for (const raw of incoming) {
          const acctKey = (raw.accountEmail ?? '').toLowerCase();
          if (existingKeys.has(`${acctKey}::${raw.gmailMessageId}`) || existingBare.has(raw.gmailMessageId)) {
            continue;
          }
          const analyzed = analyzeEmail(
            {
              id: uid('gm'),
              from: raw.from,
              fromEmail: raw.fromEmail,
              subject: raw.subject,
              body: raw.body,
              receivedAt: raw.receivedAt,
              unread: raw.unread,
              source: 'gmail',
              accountEmail: raw.accountEmail,
              gmailMessageId: raw.gmailMessageId,
              gmailThreadId: raw.gmailThreadId,
              gmailRfcMessageId: raw.gmailRfcMessageId,
              isBulk: raw.isBulk,
            },
            coursesRef.current,
            mutedSendersRef.current
          );
          newItems.push(analyzed);
          if (analyzed.needsReply) replyAddedCount += 1;
        }
        addedCount = newItems.length;
        const removedSampleCount = s.emails.length - cleanedBase.length;
        if (newItems.length === 0 && removedSampleCount === 0) return s;
        setSampleSeedingDisabled(true);
        return { ...s, emails: [...newItems, ...cleanedBase] };
      });
      if (!silent) {
        if (addedCount > 0) {
          showToast(
            `Synced ${addedCount} Gmail message${addedCount === 1 ? '' : 's'}${replyAddedCount > 0 ? ` (${replyAddedCount} flagged for reply)` : ''}.`
          );
        } else {
          showToast('Gmail inbox is already up to date.');
        }
      }
    } catch (err) {
      if (!silent) showToast(err instanceof Error ? err.message : 'Could not sync Gmail.');
    } finally {
      lastGoogleAutoSyncRef.current = Date.now();
      setGmailSyncing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSyncGoogleCalendar = useCallback(async (silent = false) => {
    setGcalSyncing(true);
    try {
      const { events: incoming, calendars, email, accounts, calendarsSynced, sharedCalendarsUnavailable } = await syncGoogleCalendar();
      if (email) setGoogleStatus({ configured: true, connected: true, email, accounts });
      setGoogleCalendars(calendars);
      setState((s) => {
        const activeAccountEmails = new Set(accounts.map((a) => a.email.toLowerCase()));
        const seenRemoteKeys = new Set<string>();
        const byKey = new Map<string, CalendarEvent>();
        for (const e of s.events) {
          if (e.googleEventId) {
            const k = `${(e.accountEmail ?? '').toLowerCase()}::${e.googleCalendarId || 'primary'}::${e.googleEventId}`;
            byKey.set(k, e);
            if (!e.accountEmail) byKey.set(`${e.googleCalendarId || 'primary'}::${e.googleEventId}`, e);
          }
        }
        // Keep non-google events, plus google events from accounts not synced right now
        const kept = s.events.filter((e) => {
          if (!e.googleEventId) return true;
          if (!e.accountEmail) return false; // replaced cleanly by fresh synced list
          return !activeAccountEmails.has(e.accountEmail.toLowerCase());
        });
        for (const raw of incoming) {
          const acctLower = (raw.accountEmail ?? '').toLowerCase();
          const calId = raw.googleCalendarId || 'primary';
          const key = `${acctLower}::${calId}::${raw.googleEventId}`;
          if (seenRemoteKeys.has(key)) continue;
          seenRemoteKeys.add(key);
          const existing = byKey.get(key) ?? byKey.get(`${calId}::${raw.googleEventId}`);
          if (existing) {
            kept.push({
              ...existing,
              title: raw.title,
              date: raw.date,
              startMin: raw.startMin,
              endMin: raw.endMin,
              location: raw.location,
              notes: raw.notes,
              accountEmail: raw.accountEmail ?? existing.accountEmail,
              googleCalendarId: calId,
              googleCalendarName: raw.calendarName,
              googleReadOnly: raw.readOnly,
            });
          } else {
            kept.push({
              id: uid('gev'),
              title: raw.title,
              date: raw.date,
              startMin: raw.startMin,
              endMin: raw.endMin,
              category: 'personal',
              location: raw.location,
              notes: raw.notes,
              source: 'google',
              accountEmail: raw.accountEmail,
              googleEventId: raw.googleEventId,
              googleCalendarId: calId,
              googleCalendarName: raw.calendarName,
              googleReadOnly: raw.readOnly,
            });
          }
        }
        return { ...s, events: kept };
      });
      if (sharedCalendarsUnavailable) {
        showToast(`Synced ${incoming.length} primary events — disconnect & reconnect Google once to include shared calendars.`);
      } else if (!silent) {
        const calNote = calendarsSynced && calendarsSynced > 1 ? ` across ${calendarsSynced} calendars` : '';
        showToast(`Synced ${incoming.length} Google Calendar event${incoming.length === 1 ? '' : 's'}${calNote}.`);
      }
    } catch (err) {
      if (!silent) showToast(err instanceof Error ? err.message : 'Could not sync Google Calendar.');
    } finally {
      lastGoogleAutoSyncRef.current = Date.now();
      setGcalSyncing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDisconnectGoogle = async (email?: string) => {
    await disconnectGoogle(email);
    const updated = await getGoogleStatus();
    setGoogleStatus(updated);
    if (!updated.connected) setGoogleCalendars([]);
    showToast(email ? `Disconnected ${email}.` : 'Disconnected all Google accounts.');
  };

  // Check Google connection status on mount & handle OAuth redirect query params
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const gParam = params.get('google');
    const reason = params.get('reason');
    if (gParam) {
      params.delete('google');
      params.delete('reason');
      const nextSearch = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
    }

    void getGoogleStatus().then((status) => {
      if (!active) return;
      setGoogleStatus(status);
      if (gParam === 'connected' && status.connected) {
        showToast(`Connected ${status.email ?? 'Google'} — syncing Gmail & Calendar…`);
        setView('inbox');
        void handleSyncGmail(false);
        void handleSyncGoogleCalendar(true);
      } else if (gParam === 'unconfigured') {
        showToast('Add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET to enable Google sign-in.');
      } else if (gParam === 'error') {
        showToast(`Google sign-in failed${reason ? `: ${reason}` : '.'}`);
      } else if (status.connected) {
        void handleSyncGmail(true);
        void handleSyncGoogleCalendar(true);
      }
    });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectEmail = (id: string | null) => {
    setSelectedEmailId(id);
    if (!id) return;
    const target = state.emails.find((e) => e.id === id);
    if (target?.unread && target.gmailMessageId && googleStatus.connected) {
      void modifyGmailMessage('markRead', target.gmailMessageId, target.accountEmail).catch(() => undefined);
    }
    setState((s) => ({
      ...s,
      emails: s.emails.map((e) => (e.id === id && e.unread ? { ...e, unread: false } : e)),
    }));
  };

  const handleMarkEmailDone = (id: string) => {
    const target = state.emails.find((e) => e.id === id);
    if (!target) return;
    const prevPatch = {
      done: target.done,
      unread: target.unread,
      needsReply: target.needsReply,
      bucket: target.bucket,
    };
    setState((s) => ({
      ...s,
      emails: s.emails.map((e) =>
        e.id === id ? { ...e, done: true, unread: false, needsReply: false, bucket: 'done' } : e
      ),
    }));
    if (target.gmailMessageId && googleStatus.connected) {
      void modifyGmailMessage('archive', target.gmailMessageId, target.accountEmail).catch(() => {
        showToast('Archived locally — could not archive in Gmail.');
      });
    }
    showToast('Email marked done.', () =>
      setState((s) => ({
        ...s,
        emails: s.emails.map((e) => (e.id === id ? { ...e, ...prevPatch } : e)),
      }))
    );
  };

  const handleSnoozeEmail = (id: string) => {
    setState((s) => ({
      ...s,
      emails: s.emails.map((e) =>
        e.id === id
          ? {
              ...e,
              snoozedUntil: new Date(Date.now() + 86400000).toISOString(),
              done: true,
              bucket: 'done',
              needsReply: false,
            }
          : e
      ),
    }));
    showToast('Snoozed for 24 hours.');
  };

  const handleNotReply = (id: string) => {
    const target = state.emails.find((e) => e.id === id);
    if (!target) return;
    const sender = target.fromEmail.trim().toLowerCase();
    const prevMuted = state.mutedSenders ?? [];
    const prevPatch = { needsReply: target.needsReply, bucket: target.bucket, urgencyScore: target.urgencyScore };
    const nextMuted = sender && !prevMuted.some((m) => m.toLowerCase() === sender) ? [...prevMuted, sender] : prevMuted;
    setState((s) => ({
      ...s,
      mutedSenders: nextMuted,
      emails: s.emails.map((e) =>
        e.id === id
          ? { ...e, needsReply: false, bucket: 'fyi', urgencyScore: Math.min(e.urgencyScore ?? 20, 28) }
          : e.fromEmail.trim().toLowerCase() === sender && sender
          ? { ...e, needsReply: false, bucket: e.done ? 'done' : 'fyi', urgencyScore: Math.min(e.urgencyScore ?? 20, 28) }
          : e
      ),
    }));
    showToast(
      sender ? `Moved to FYI and muted reply flags for ${sender}.` : 'Moved to FYI.',
      () =>
        setState((s) => ({
          ...s,
          mutedSenders: prevMuted,
          emails: s.emails.map((e) => (e.id === id ? { ...e, ...prevPatch } : e)),
        }))
    );
  };

  const handleSendReply = (id: string, body: string) => {
    const target = state.emails.find((e) => e.id === id);
    if (!target) return;

    if (target.gmailMessageId && googleStatus.connected) {
      setReplySending(true);
      void sendGmailReply({
        accountEmail: target.accountEmail,
        gmailMessageId: target.gmailMessageId,
        gmailThreadId: target.gmailThreadId,
        to: target.fromEmail,
        subject: target.subject,
        replyBody: body,
        inReplyTo: target.gmailRfcMessageId,
        archiveAfter: true,
      })
        .then(() => {
          setState((s) => ({
            ...s,
            emails: s.emails.map((e) =>
              e.id === id
                ? {
                    ...e,
                    replied: true,
                    done: true,
                    unread: false,
                    needsReply: false,
                    bucket: 'done',
                    sentReplies: [...(e.sentReplies ?? []), { body, sentAt: new Date().toISOString() }],
                  }
                : e
            ),
          }));
          showToast(`Reply sent via Gmail to ${target.fromEmail}.`);
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : 'Could not send reply via Gmail.');
        })
        .finally(() => setReplySending(false));
      return;
    }

    setState((s) => ({
      ...s,
      emails: s.emails.map((e) =>
        e.id === id
          ? {
              ...e,
              replied: true,
              done: true,
              unread: false,
              needsReply: false,
              bucket: 'done',
              sentReplies: [...(e.sentReplies ?? []), { body, sentAt: new Date().toISOString() }],
            }
          : e
      ),
    }));
    showToast('Reply logged and thread archived.');
  };

  const handleImportEmail = (raw: { from: string; fromEmail: string; subject: string; body: string }) => {
    const analyzed = analyzeEmail(
      {
        id: uid('em'),
        from: raw.from,
        fromEmail: raw.fromEmail,
        subject: raw.subject,
        body: raw.body,
        receivedAt: new Date().toISOString(),
        unread: true,
      },
      state.courses,
      state.mutedSenders ?? []
    );
    setState((s) => ({ ...s, emails: [analyzed, ...s.emails] }));
    setSelectedEmailId(analyzed.id);
    if (analyzed.needsReply) {
      sendLocalNotification(`Reply needed: ${analyzed.from}`, analyzed.subject);
      showToast(`Flagged for reply (${analyzed.urgencyScore}/100): ${analyzed.subject}`);
    } else {
      showToast(`Filed under ${analyzed.bucket?.toUpperCase()} — no reply required.`);
    }
  };

  const handleRescanInbox = () => {
    const nextEmails = analyzeInbox(state.emails, state.courses, state.mutedSenders ?? []);
    const needs = nextEmails.filter((e) => !e.done && e.needsReply).length;
    setState((s) => ({ ...s, emails: nextEmails }));
    showToast(`Inbox scanned: ${needs} email${needs === 1 ? '' : 's'} need a reply.`);
  };

  const handleCreateTaskFromEmail = (email: EmailMessage) => {
    const task: TaskItem = {
      id: uid('task'),
      title: email.suggestedTaskTitle || `Follow up: ${email.subject}`,
      courseId: email.courseId,
      dueDate: email.detectedDue ?? today,
      estMinutes: 20,
      priority: email.needsReply ? 'high' : 'normal',
      status: 'todo',
      sourceEmailId: email.id,
      subtasks: [],
      createdAt: new Date().toISOString(),
    };
    setState((s) => ({ ...s, tasks: [task, ...s.tasks] }));
    showToast(`Added task: "${task.title}"`);
  };

  // --- Task Handlers ---
  const handleQuickAddTask = (text: string, defaultCourseId?: string) => {
    const parsed = parseNaturalTask(text, state.courses);
    const task: TaskItem = {
      id: uid('task'),
      title: parsed.title,
      courseId: parsed.courseId ?? defaultCourseId,
      energy: inferTaskEnergy(undefined, parsed.title),
      dueDate: parsed.dueDate,
      estMinutes: parsed.estMinutes,
      priority: parsed.priority,
      status: 'todo',
      subtasks: [],
      createdAt: new Date().toISOString(),
    };
    setState((s) => ({ ...s, tasks: [task, ...s.tasks] }));
    showToast(`Added "${task.title}" (${task.estMinutes}m).`);
  };

  const handleToggleTask = (taskId: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (task.status === 'done') {
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, status: 'todo', completedAt: undefined } : t)),
      }));
      return;
    }
    if (completingIds.has(taskId)) return;
    setCompletingIds((prev) => new Set(prev).add(taskId));
    const timer = window.setTimeout(() => {
      toggleTimersRef.current.delete(taskId);
      const completedAt = new Date().toISOString();
      let removedImmediately = false;
      setState((s) => {
        const policy = s.agentSettings.completedTaskPolicy ?? 'midnight';
        if (policy === 'immediate') {
          removedImmediately = true;
          return { ...s, tasks: s.tasks.filter((t) => t.id !== taskId) };
        }
        return {
          ...s,
          tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, status: 'done', completedAt } : t)),
        };
      });
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
      showToast(
        removedImmediately ? `Completed & cleared "${task.title}".` : `Completed "${task.title}".`,
        () =>
          setState((s) => {
            if (s.tasks.some((t) => t.id === taskId)) {
              return {
                ...s,
                tasks: s.tasks.map((t) =>
                  t.id === taskId ? { ...t, status: task.status, completedAt: task.completedAt } : t
                ),
              };
            }
            return { ...s, tasks: [{ ...task }, ...s.tasks] };
          })
      );
    }, 520);
    toggleTimersRef.current.set(taskId, timer);
  };

  const handleUpdateTask = (updated: TaskItem) => {
    const prev = state.tasks.find((t) => t.id === updated.id);
    const transitioningToDone = updated.status === 'done' && prev?.status !== 'done';
    const leavingDone = updated.status !== 'done' && prev?.status === 'done';
    const stamped: TaskItem = transitioningToDone
      ? { ...updated, completedAt: updated.completedAt ?? new Date().toISOString() }
      : leavingDone
      ? { ...updated, completedAt: undefined }
      : updated;

    if (transitioningToDone && (state.agentSettings.completedTaskPolicy ?? 'midnight') === 'immediate' && prev) {
      setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== updated.id) }));
      showToast(`Completed & cleared "${prev.title}".`, () =>
        setState((s) => (s.tasks.some((t) => t.id === prev.id) ? s : { ...s, tasks: [prev, ...s.tasks] }))
      );
      return;
    }

    setState((s) => ({
      ...s,
      tasks: s.tasks.map((t) => (t.id === stamped.id ? stamped : t)),
    }));
  };

  const handleClearCompleted = () => {
    const removed = state.tasks.filter((t) => t.status === 'done');
    if (removed.length === 0) return;
    const removedIds = new Set(removed.map((t) => t.id));
    setState((s) => ({ ...s, tasks: s.tasks.filter((t) => !removedIds.has(t.id)) }));
    showToast(`Cleared ${removed.length} completed task${removed.length === 1 ? '' : 's'}.`, () =>
      setState((s) => {
        const present = new Set(s.tasks.map((t) => t.id));
        const restored = removed.filter((t) => !present.has(t.id));
        return { ...s, tasks: [...s.tasks, ...restored] };
      })
    );
  };

  const handleChangeCompletedPolicy = (policy: 'midnight' | 'immediate' | 'keep') => {
    if (policy === 'midnight') {
      const todayStr = todayKey();
      const nextTasks = sweepMidnightDoneTasks(state.tasks, todayStr);
      const cleared = state.tasks.length - nextTasks.length;
      setState((s) => ({
        ...s,
        agentSettings: { ...s.agentSettings, completedTaskPolicy: policy },
        tasks: nextTasks,
      }));
      showToast(
        cleared > 0
          ? `Done tasks clear at 12:00 AM (cleared ${cleared} old).`
          : 'Done tasks will clear at 12:00 AM.'
      );
      return;
    }
    setState((s) => ({
      ...s,
      agentSettings: { ...s.agentSettings, completedTaskPolicy: policy },
    }));
    showToast(
      policy === 'immediate' ? 'Done tasks will clear right away.' : 'Completed tasks will stay listed.'
    );
  };

  const handleDeleteTask = (taskId: string) => {
    const removed = state.tasks.find((t) => t.id === taskId);
    if (!removed) return;
    const pending = toggleTimersRef.current.get(taskId);
    if (pending) {
      window.clearTimeout(pending);
      toggleTimersRef.current.delete(taskId);
    }
    setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== taskId) }));
    if (focusSession?.taskId === taskId) {
      setFocusSession(null);
      setStudyOverlay('closed');
      setStudyMinimized(false);
    }
    showToast(`Deleted "${removed.title}".`, () =>
      setState((s) => (s.tasks.some((t) => t.id === removed.id) ? s : { ...s, tasks: [removed, ...s.tasks] }))
    );
  };

  const handleStartFocus = (task: TaskItem) => {
    const mins = Math.max(15, Math.min(180, task.estMinutes || 25));
    const secs = mins * 60;
    playTimerStart();
    setFocusSession({
      taskId: task.id,
      taskTitle: task.title,
      secondsLeft: secs,
      totalSeconds: secs,
      running: true,
      phase: 'focus',
    });
    setStudyOverlay('active');
    setStudyMinimized(false);
    showToast(`Focus timer started (${mins}m) for "${task.title}".`);
  };

  const handleStartStudySession = (title: string, workMin: number, breakMin: number, taskId?: string) => {
    const secs = workMin * 60;
    playTimerStart();
    setFocusSession({
      taskId,
      taskTitle: title,
      secondsLeft: secs,
      totalSeconds: secs,
      running: true,
      phase: 'focus',
      breakMinutes: breakMin,
    });
    setStudyOverlay('active');
    setStudyMinimized(false);
    showToast(`Study timer started (${workMin}m / ${breakMin}m break).`);
  };

  const handleStartEventStudy = (ev: CalendarEvent, linkedTask?: TaskItem) => {
    const durMin = Math.max(15, Math.min(180, ev.endMin - ev.startMin || 30));
    const secs = durMin * 60;
    playTimerStart();
    setFocusSession({
      taskId: linkedTask?.id,
      taskTitle: linkedTask ? linkedTask.title : ev.title,
      secondsLeft: secs,
      totalSeconds: secs,
      running: true,
      phase: 'focus',
      breakMinutes: durMin >= 45 ? 10 : 5,
    });
    setStudyOverlay('active');
    setStudyMinimized(false);
    showToast(`Study timer started (${durMin}m) for "${ev.title}".`);
  };

  const handleOpenStudyDesk = () => {
    if (focusSessionRef.current) {
      setStudyOverlay('active');
      setStudyMinimized(false);
    } else {
      setStudyOverlay('setup');
      setStudyMinimized(false);
    }
  };

  const handleCloseStudyOverlay = () => {
    setStudyOverlay('closed');
    setStudyMinimized(false);
    setFocusSession(null);
    if (view === 'mindmap') setStandUpSignal((s) => s + 1);
  };

  const handleShiftRestOfDay = (dateKey: string, deltaMin: number) => {
    const nowMin = dateKey === today ? nowMinutes() : 0;
    const prevEvents = state.events;
    let movedCount = 0;
    const nextEvents = state.events.map((ev) => {
      if (ev.date !== dateKey) return ev;
      // Only shift flexible blocks; classes & exams stay fixed!
      if (ev.category !== 'study' && ev.category !== 'free' && ev.category !== 'personal') return ev;
      if (ev.endMin <= nowMin) return ev;
      const newEnd = Math.min(23 * 60 + 55, ev.endMin + deltaMin);
      const dur = Math.max(15, ev.endMin - ev.startMin);
      const newStart = Math.max(0, newEnd - dur);
      if (newStart === ev.startMin && newEnd === ev.endMin) return ev;
      movedCount += 1;
      return { ...ev, startMin: newStart, endMin: newEnd };
    });
    if (movedCount === 0) {
      showToast('No remaining flexible blocks to shift.');
      return;
    }
    setState((s) => ({ ...s, events: nextEvents }));
    showToast(`Shifted ${movedCount} block${movedCount === 1 ? '' : 's'} by +${deltaMin}m.`, () =>
      setState((s) => ({ ...s, events: prevEvents }))
    );
  };

  const handleOpenNoteByTitle = (title: string) => {
    const q = title.trim().toLowerCase();
    const hit = state.notes.find((n) => n.title.toLowerCase() === q) ?? state.notes.find((n) => n.title.toLowerCase().includes(q));
    if (hit) {
      setSelectedNoteId(hit.id);
      setVaultTab('notes');
      setView('notes');
    } else {
      showToast(`Could not find note "${title}".`);
    }
  };

  const handleScheduleTask = (task: TaskItem) => {
    const block = planSingleTask(task, state.events, state.schedulePrefs, today);
    if (!block) {
      showToast('No open 30m slot found in the next 5 days.');
      return;
    }
    const ev: CalendarEvent = {
      id: uid('ev'),
      title: task.title,
      date: block.date,
      startMin: block.startMin,
      endMin: block.endMin,
      category: 'study',
      courseId: task.courseId,
      source: 'agent',
    };
    setState((s) => ({
      ...s,
      events: [...s.events, ev],
      tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, scheduledEventId: ev.id } : t)),
    }));
    showToast(`Blocked ${formatMin(ev.startMin)}–${formatMin(ev.endMin)} on ${ev.date}.`, () =>
      setState((s) => ({ ...s, events: s.events.filter((x) => x.id !== ev.id) }))
    );
  };

  // --- Calendar Handlers (with optional 2-way Google Calendar push) ---
  const handleSaveEvents = (newEvents: CalendarEvent[], isEdit: boolean) => {
    setState((s) => {
      if (isEdit && newEvents[0]) {
        return {
          ...s,
          events: s.events.map((e) => (e.id === newEvents[0].id ? newEvents[0] : e)),
        };
      }
      return { ...s, events: [...s.events, ...newEvents] };
    });

    if (googleStatus.connected) {
      if (isEdit && newEvents[0]) {
        const ev = newEvents[0];
        if (ev.googleEventId && !ev.googleReadOnly) {
          void upsertGoogleEvent('update', ev, ev.googleEventId, ev.googleCalendarId, ev.accountEmail).catch(() => {
            showToast('Updated locally — Google Calendar sync failed.');
          });
        }
      } else {
        for (const ev of newEvents) {
          void upsertGoogleEvent('create', ev, undefined, ev.googleCalendarId, ev.accountEmail)
            .then((saved) => {
              if (!saved.googleEventId) return;
              setState((s) => ({
                ...s,
                events: s.events.map((e) =>
                  e.id === ev.id
                    ? {
                        ...e,
                        googleEventId: saved.googleEventId,
                        googleCalendarId: saved.googleCalendarId ?? 'primary',
                        accountEmail: saved.accountEmail,
                        source: 'google',
                      }
                    : e
                ),
              }));
            })
            .catch(() => showToast('Saved locally — could not push event to Google Calendar.'));
        }
      }
    }

    showToast(isEdit ? 'Event updated.' : `Added ${newEvents.length} calendar block${newEvents.length === 1 ? '' : 's'}.`);
  };

  const handleMoveEvent = (eventId: string, newDate: string, newStartMin: number) => {
    const existing = state.events.find((e) => e.id === eventId);
    const dur = existing ? Math.max(30, existing.endMin - existing.startMin) : 60;
    const newEndMin = Math.min(1440, newStartMin + dur);

    setState((s) => ({
      ...s,
      events: s.events.map((e) => {
        if (e.id !== eventId) return e;
        return {
          ...e,
          date: newDate,
          startMin: newStartMin,
          endMin: newEndMin,
        };
      }),
    }));

    if (existing?.googleEventId && !existing.googleReadOnly && googleStatus.connected) {
      void upsertGoogleEvent(
        'update',
        {
          title: existing.title,
          date: newDate,
          startMin: newStartMin,
          endMin: newEndMin,
          location: existing.location,
          notes: existing.notes,
        },
        existing.googleEventId,
        existing.googleCalendarId,
        existing.accountEmail
      ).catch(() => showToast('Moved locally — Google Calendar sync failed.'));
    }

    showToast(`Moved to ${formatMin(newStartMin)}.`);
  };

  const handleDropTask = (taskId: string, date: string, startMin: number) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const ev: CalendarEvent = {
      id: uid('ev'),
      title: task.title,
      date,
      startMin,
      endMin: Math.min(1440, startMin + Math.max(30, Math.min(120, task.estMinutes))),
      category: 'study',
      courseId: task.courseId,
      source: 'manual',
    };
    setState((s) => ({
      ...s,
      events: [...s.events, ev],
      tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, scheduledEventId: ev.id } : t)),
    }));
    showToast(`Scheduled "${task.title}" at ${formatMin(startMin)}.`);
  };

  const handleToggleGoogleCalendar = (calKey: string) => {
    setState((s) => {
      const cur = s.hiddenGoogleCalendarKeys ?? [];
      const next = cur.includes(calKey) ? cur.filter((k) => k !== calKey) : [...cur, calKey];
      return { ...s, hiddenGoogleCalendarKeys: next };
    });
  };

  const handleHideEvent = (ev: CalendarEvent) => {
    const key = eventHideKey(ev);
    setState((s) => {
      const cur = s.hiddenEventKeys ?? [];
      if (cur.includes(key)) return s;
      return { ...s, hiddenEventKeys: [...cur, key] };
    });
    showToast(`Hidden "${ev.title}" in Almanac.`, () =>
      setState((s) => ({
        ...s,
        hiddenEventKeys: (s.hiddenEventKeys ?? []).filter((k) => k !== key),
      }))
    );
  };

  const handleRestoreHiddenEvent = (key: string) => {
    setState((s) => ({
      ...s,
      hiddenEventKeys: (s.hiddenEventKeys ?? []).filter((k) => k !== key),
    }));
    showToast('Event restored to Almanac calendar.');
  };

  const handleRestoreAllHiddenEvents = () => {
    setState((s) => ({ ...s, hiddenEventKeys: [] }));
    showToast('Restored all hidden events.');
  };

  const handleDeleteEvent = (id: string) => {
    const removed = state.events.find((e) => e.id === id);
    if (!removed) return;
    const unlinkedTaskIds = state.tasks.filter((t) => t.scheduledEventId === id).map((t) => t.id);
    setState((s) => ({
      ...s,
      events: s.events.filter((e) => e.id !== id),
      tasks: s.tasks.map((t) => (t.scheduledEventId === id ? { ...t, scheduledEventId: undefined } : t)),
    }));
    if (removed.googleEventId && !removed.googleReadOnly && googleStatus.connected) {
      void deleteGoogleEvent(removed.googleEventId, removed.googleCalendarId, removed.accountEmail).catch(() => {
        showToast('Deleted locally — could not remove from Google Calendar.');
      });
    }
    showToast(`Deleted "${removed.title}".`, () => {
      setState((s) => ({
        ...s,
        events: s.events.some((e) => e.id === removed.id) ? s.events : [...s.events, removed],
        tasks: s.tasks.map((t) => (unlinkedTaskIds.includes(t.id) ? { ...t, scheduledEventId: removed.id } : t)),
      }));
      if (removed.googleEventId && !removed.googleReadOnly && googleStatus.connected) {
        void upsertGoogleEvent('create', removed, undefined, removed.googleCalendarId, removed.accountEmail)
          .then((saved) => {
            if (!saved.googleEventId) return;
            setState((s) => ({
              ...s,
              events: s.events.map((e) =>
                e.id === removed.id
                  ? { ...e, googleEventId: saved.googleEventId, googleCalendarId: saved.googleCalendarId ?? e.googleCalendarId }
                  : e
              ),
            }));
          })
          .catch(() => showToast('Restored locally — could not re-add event to Google Calendar.'));
      }
    });
  };

  const handleApplyProposedBlocks = (blocks: ProposedBlock[], msgId?: string, planDate?: string) => {
    const added: CalendarEvent[] = blocks.map((b) => ({
      id: uid('ev'),
      title: b.title,
      date: b.date,
      startMin: b.startMin,
      endMin: b.endMin,
      category: b.category,
      courseId: b.courseId,
      location: b.location,
      notes: b.reason,
      source: 'agent',
    }));
    const addedIds = new Set(added.map((e) => e.id));
    const taskEventLinks = new Map<string, string>();
    blocks.forEach((b, idx) => {
      if (b.taskId) taskEventLinks.set(b.taskId, added[idx].id);
    });
    const prevTaskLinks = new Map<string, string | undefined>();
    state.tasks.forEach((t) => {
      if (taskEventLinks.has(t.id)) prevTaskLinks.set(t.id, t.scheduledEventId);
    });

    setState((s) => ({
      ...s,
      events: [...s.events, ...added],
      tasks: s.tasks.map((t) =>
        taskEventLinks.has(t.id) ? { ...t, scheduledEventId: taskEventLinks.get(t.id) } : t
      ),
      lastPlanDate: planDate ?? s.lastPlanDate,
      agentMessages: msgId
        ? s.agentMessages.map((m) => (m.id === msgId ? { ...m, applied: true } : m))
        : s.agentMessages,
    }));
    showToast(`Applied ${added.length} block${added.length === 1 ? '' : 's'} to calendar.`, () =>
      setState((s) => ({
        ...s,
        events: s.events.filter((e) => !addedIds.has(e.id)),
        tasks: s.tasks.map((t) =>
          prevTaskLinks.has(t.id) ? { ...t, scheduledEventId: prevTaskLinks.get(t.id) } : t
        ),
        agentMessages: msgId
          ? s.agentMessages.map((m) => (m.id === msgId ? { ...m, applied: false } : m))
          : s.agentMessages,
      }))
    );
  };

  const handleImportIcs = (text: string) => {
    const imported = importEventsFromIcs(text);
    if (imported.length === 0) {
      showToast('No calendar events found in that .ics file.');
      return;
    }
    setState((s) => ({ ...s, events: [...s.events, ...imported] }));
    showToast(`Imported ${imported.length} events from .ics.`);
  };

  // --- Live Calendar Feed Sync (Canvas / Google / Apple / Outlook) ---
  const syncFeed = useCallback(
    async (feed: CalendarFeed, silent = false) => {
      setSyncingFeedIds((prev) => new Set(prev).add(feed.id));
      try {
        const text = await fetchIcsFeedText(feed.url);
        if (deletedFeedIdsRef.current.has(feed.id)) return;
        const { events: parsedEvents, canvasTasks } = parseIcsFeed(text, {
          feed,
          courses: state.courses,
        });
        setState((s) => {
          if (deletedFeedIdsRef.current.has(feed.id)) return s;
          if (!(s.calendarFeeds ?? []).some((f) => f.id === feed.id)) return s;
          const otherEvents = s.events.filter((ev) => ev.feedId !== feed.id);
          const existingTaskUids = new Set(
            s.tasks.map((t) => t.sourceFeedUid).filter(Boolean)
          );
          const freshTasks = canvasTasks.filter(
            (t) => t.sourceFeedUid && !existingTaskUids.has(t.sourceFeedUid)
          );
          return {
            ...s,
            events: [...otherEvents, ...parsedEvents],
            tasks: freshTasks.length > 0 ? [...freshTasks, ...s.tasks] : s.tasks,
            calendarFeeds: (s.calendarFeeds ?? []).map((f) =>
              f.id === feed.id
                ? {
                    ...f,
                    lastSyncedAt: new Date().toISOString(),
                    lastEventCount: parsedEvents.length,
                    lastError: null,
                  }
                : f
            ),
          };
        });
        if (!silent) {
          showToast(`Synced ${feed.label} (${parsedEvents.length} events).`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Feed sync failed.';
        setState((s) => ({
          ...s,
          calendarFeeds: (s.calendarFeeds ?? []).map((f) =>
            f.id === feed.id ? { ...f, lastError: message } : f
          ),
        }));
        if (!silent) showToast(message);
      } finally {
        setSyncingFeedIds((prev) => {
          const next = new Set(prev);
          next.delete(feed.id);
          return next;
        });
      }
    },
    [state.courses, showToast]
  );

  const handleAddFeed = async (draft: Omit<CalendarFeed, 'id'>): Promise<boolean> => {
    const newFeed: CalendarFeed = { ...draft, id: uid('feed') };
    setState((s) => ({
      ...s,
      calendarFeeds: [...(s.calendarFeeds ?? []), newFeed],
    }));
    try {
      await syncFeed(newFeed, false);
      return true;
    } catch {
      return false;
    }
  };

  const handleUpdateFeed = (updated: CalendarFeed) => {
    setState((s) => ({
      ...s,
      calendarFeeds: (s.calendarFeeds ?? []).map((f) => (f.id === updated.id ? updated : f)),
    }));
  };

  const handleSyncFeedById = async (feedId: string) => {
    const feed = (state.calendarFeeds ?? []).find((f) => f.id === feedId);
    if (feed) await syncFeed(feed, false);
  };

  const handleSyncAllFeeds = async () => {
    const enabled = (state.calendarFeeds ?? []).filter((f) => f.enabled);
    if (enabled.length === 0) return;
    await Promise.all(enabled.map((f) => syncFeed(f, false)));
  };

  const handleToggleFeed = (feedId: string) => {
    setState((s) => ({
      ...s,
      calendarFeeds: (s.calendarFeeds ?? []).map((f) =>
        f.id === feedId ? { ...f, enabled: !f.enabled } : f
      ),
    }));
  };

  const handleDeleteFeed = (feedId: string) => {
    deletedFeedIdsRef.current.add(feedId);
    setState((s) => ({
      ...s,
      calendarFeeds: (s.calendarFeeds ?? []).filter((f) => f.id !== feedId),
      events: s.events.filter((ev) => ev.feedId !== feedId),
      tasks: s.tasks.filter((t) => !(t.sourceFeedUid?.startsWith(`${feedId}:`) && t.status !== 'done')),
    }));
    showToast('Removed calendar feed and its synced events.');
  };

  // Keep hourly auto-sync refs pointed at latest closures without resetting the timer
  syncGmailFnRef.current = handleSyncGmail;
  syncGcalFnRef.current = handleSyncGoogleCalendar;
  syncFeedFnRef.current = syncFeed;

  // Auto-sync enabled feeds on launch if stale (> 15 min)
  useEffect(() => {
    const stale = (state.calendarFeeds ?? []).filter((f) => {
      if (!f.enabled) return false;
      if (!f.lastSyncedAt) return true;
      return Date.now() - new Date(f.lastSyncedAt).getTime() > 15 * 60 * 1000;
    });
    if (stale.length > 0) {
      stale.forEach((f) => {
        void syncFeed(f, true);
      });
    }
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Silent hourly auto-sync for Gmail, Google Calendar, and enabled .ics feeds while tab is open
  useEffect(() => {
    const HOURLY_SYNC_MS = 60 * 60 * 1000;
    const STALE_ICS_MS = 55 * 60 * 1000;

    const runSilentAutoSync = () => {
      if (document.hidden) return;
      lastGoogleAutoSyncRef.current = Date.now();
      if (googleConnectedRef.current) {
        void syncGmailFnRef.current(true);
        void syncGcalFnRef.current(true);
      }
      const staleFeeds = calendarFeedsRef.current.filter((f) => {
        if (!f.enabled) return false;
        if (!f.lastSyncedAt) return true;
        return Date.now() - new Date(f.lastSyncedAt).getTime() > STALE_ICS_MS;
      });
      staleFeeds.forEach((f) => {
        void syncFeedFnRef.current(f, true);
      });
    };

    const timer = window.setInterval(runSilentAutoSync, HOURLY_SYNC_MS);
    const onVisibility = () => {
      if (!document.hidden && Date.now() - lastGoogleAutoSyncRef.current >= HOURLY_SYNC_MS) {
        runSilentAutoSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const clearAllWriteTimers = () => {
    writeTimersRef.current.forEach((t) => window.clearTimeout(t));
    writeTimersRef.current.clear();
  };

  // --- Local Vault (Obsidian-style nested folders) Handlers ---
  const applyScannedVault = (scanned: Awaited<ReturnType<typeof scanVaultDirectory>>) => {
    clearAllWriteTimers();
    fileHandlesRef.current = scanned.fileHandles;
    setState((s) => ({
      ...s,
      vaultFolders: scanned.folders,
      notes: scanned.notes,
      files: scanned.files,
    }));
    setVaultName(scanned.name);
    setVaultMode('disk');
    setVaultNeedsPermission(false);
    setVaultLastSyncedAt(new Date().toISOString());
    setSelectedNoteId(null);
  };

  const handleConnectVault = async () => {
    if (!isFileSystemAccessSupported()) {
      showToast('This browser does not support direct folder access — use Import instead.');
      return;
    }
    try {
      const handle = await pickLocalVaultFolder();
      if (!handle) return;
      vaultHandleRef.current = handle;
      setVaultBusy(true);
      const scanned = await scanVaultDirectory(handle, state.courses, state.notes, state.files);
      applyScannedVault(scanned);
      showToast(`Connected "${scanned.name}" (${scanned.notes.length} notes, ${scanned.files.length} files).`);
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        showToast('Could not open that local folder.');
      }
    } finally {
      setVaultBusy(false);
    }
  };

  const handleReconnectVault = async () => {
    const handle = vaultHandleRef.current;
    if (!handle) {
      await handleConnectVault();
      return;
    }
    setVaultBusy(true);
    try {
      const ok = await verifyHandlePermission(handle, true);
      if (!ok) {
        showToast('Folder permission was declined.');
        return;
      }
      const scanned = await scanVaultDirectory(handle, state.courses, state.notes, state.files);
      applyScannedVault(scanned);
      showToast(`Synced "${scanned.name}" (${scanned.notes.length} notes, ${scanned.files.length} files).`);
    } catch {
      showToast('Could not re-open that folder.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSyncVault = async () => {
    const handle = vaultHandleRef.current;
    if (!handle) return;
    setVaultBusy(true);
    try {
      const ok = await verifyHandlePermission(handle, true);
      if (!ok) {
        setVaultNeedsPermission(true);
        showToast('Folder permission needed to sync.');
        return;
      }
      const scanned = await scanVaultDirectory(handle, state.courses, state.notes, state.files);
      applyScannedVault(scanned);
      showToast(`Synced "${scanned.name}" (${scanned.notes.length} notes, ${scanned.files.length} files).`);
    } catch {
      showToast('Sync failed for local folder.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleImportFolder = async (fileList: FileList) => {
    setVaultBusy(true);
    try {
      const imported = await importFolderFromFileList(fileList, state.courses);
      vaultHandleRef.current = null;
      fileHandlesRef.current = new Map();
      await clearVaultHandle();
      setState((s) => ({
        ...s,
        vaultFolders: imported.folders,
        notes: imported.notes,
        files: imported.files,
      }));
      setVaultMode('imported');
      setVaultName(imported.name);
      setVaultNeedsPermission(false);
      setVaultLastSyncedAt(new Date().toISOString());
      setSelectedNoteId(null);
      showToast(`Imported "${imported.name}" (${imported.notes.length} notes, ${imported.files.length} files).`);
    } catch {
      showToast('Could not import that folder.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDisconnectVault = async () => {
    clearAllWriteTimers();
    vaultHandleRef.current = null;
    fileHandlesRef.current = new Map();
    await clearVaultHandle();
    setVaultMode('browser');
    setVaultName('');
    setVaultNeedsPermission(false);
    setVaultLastSyncedAt(undefined);
    showToast('Unlinked local folder. Current notes stay saved in browser.');
  };

  const handleCreateFolder = async (rawPath: string) => {
    const clean = normalizeFolderPath(rawPath);
    if (!clean) return;
    setState((s) => ({
      ...s,
      vaultFolders: expandAncestorFolders([...(s.vaultFolders ?? []), clean]),
    }));
    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        await createVaultFolder(vaultHandleRef.current, clean);
      } catch {
        showToast(`Created "${clean}" locally, but disk write failed.`);
        return;
      }
    }
    showToast(`Created folder "/${clean}".`);
  };

  const handleMoveFolder = async (rawSrc: string, rawTargetParent: string) => {
    const src = normalizeFolderPath(rawSrc);
    const targetParent = normalizeFolderPath(rawTargetParent);
    if (!src) return;
    if (targetParent === src || targetParent.startsWith(`${src}/`)) return;
    if (getParentFolder(src) === targetParent) return;

    const folderName = getBaseName(src);
    const newPath = joinPath(targetParent, folderName);
    const existingFolders = expandAncestorFolders([
      ...(state.vaultFolders ?? []),
      ...state.notes.map((n) => n.folderPath ?? ''),
      ...state.files.map((f) => f.folderPath ?? ''),
    ]);
    if (existingFolders.some((f) => f.toLowerCase() === newPath.toLowerCase())) {
      showToast(`Folder "/${newPath}" already exists.`);
      return;
    }

    const isUnder = (fp?: string) => {
      const norm = normalizeFolderPath(fp);
      return norm === src || norm.startsWith(`${src}/`);
    };
    const remapFolder = (fp?: string) => {
      const norm = normalizeFolderPath(fp);
      if (norm === src) return newPath;
      if (norm.startsWith(`${src}/`)) return `${newPath}${norm.slice(src.length)}`;
      return norm;
    };

    const affectedSubfolders = existingFolders.filter(isUnder).map(remapFolder);
    const affectedNotes = state.notes.filter((n) => isUnder(n.folderPath));
    const affectedFiles = state.files.filter((f) => isUnder(f.folderPath));

    for (const rn of affectedNotes) {
      const pending = writeTimersRef.current.get(rn.id);
      if (pending) {
        window.clearTimeout(pending);
        writeTimersRef.current.delete(rn.id);
      }
    }

    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      const root = vaultHandleRef.current;
      try {
        await createVaultFolder(root, newPath);
        for (const sf of affectedSubfolders) {
          if (sf !== newPath) await createVaultFolder(root, sf);
        }
        for (const n of affectedNotes) {
          const nextFolder = remapFolder(n.folderPath);
          const nextVaultPath = joinPath(nextFolder, getBaseName(getNoteVaultPath(n)));
          await writeVaultTextFile(root, nextVaultPath, n.content);
        }
        const newHandles = new Map<string, FileSystemFileHandle>();
        for (const f of affectedFiles) {
          const nextFolder = remapFolder(f.folderPath);
          const nextVaultPath = joinPath(nextFolder, f.name);
          const blob = await handleReadFileBlob(f);
          if (blob) {
            const fh = await writeVaultBinaryFile(root, nextVaultPath, blob);
            newHandles.set(f.id, fh);
          }
        }
        newHandles.forEach((fh, id) => fileHandlesRef.current.set(id, fh));
        await deleteVaultEntry(root, src, true);
      } catch {
        showToast('Could not move folder on disk.');
        return;
      }
    }

    const nowIso = new Date().toISOString();
    setState((s) => ({
      ...s,
      vaultFolders: expandAncestorFolders([
        ...(s.vaultFolders ?? []).filter((f) => !isUnder(f)),
        ...affectedSubfolders,
      ]),
      notes: s.notes.map((n) => {
        if (!isUnder(n.folderPath)) return n;
        const nextFolder = remapFolder(n.folderPath);
        const nextVaultPath = joinPath(nextFolder, getBaseName(getNoteVaultPath(n)));
        return { ...n, folderPath: nextFolder, vaultPath: nextVaultPath, updatedAt: nowIso };
      }),
      files: s.files.map((f) => {
        if (!isUnder(f.folderPath)) return f;
        const nextFolder = remapFolder(f.folderPath);
        return { ...f, folderPath: nextFolder, vaultPath: joinPath(nextFolder, f.name) };
      }),
    }));
    showToast(`Moved folder "${folderName}" to ${targetParent ? `/${targetParent}` : '/ (root)'}.`);
  };

  const handleDeleteFolder = async (rawPath: string) => {
    const clean = normalizeFolderPath(rawPath);
    if (!clean) return;
    const isUnder = (fp?: string) => {
      const norm = normalizeFolderPath(fp);
      return norm === clean || norm.startsWith(`${clean}/`);
    };
    const removedNotes = state.notes.filter((n) => isUnder(n.folderPath));
    for (const rn of removedNotes) {
      const pending = writeTimersRef.current.get(rn.id);
      if (pending) {
        window.clearTimeout(pending);
        writeTimersRef.current.delete(rn.id);
      }
    }
    const removedFiles = state.files.filter((f) => isUnder(f.folderPath));
    for (const f of removedFiles) {
      fileHandlesRef.current.delete(f.id);
      if (vaultMode !== 'disk') await deleteFileBlob(f.id);
    }
    setState((s) => ({
      ...s,
      vaultFolders: (s.vaultFolders ?? []).filter((f) => !isUnder(f)),
      notes: s.notes.filter((n) => !isUnder(n.folderPath)),
      files: s.files.filter((f) => !isUnder(f.folderPath)),
    }));
    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        await deleteVaultEntry(vaultHandleRef.current, clean, true);
      } catch {
        // Ignore if directory already removed on disk
      }
    }
    showToast(`Deleted folder "/${clean}".`);
  };

  // --- Notes & Files Handlers ---
  const handleSaveNote = (note: NoteItem) => {
    const folderPath = normalizeFolderPath(note.folderPath);
    const exists = state.notes.some((n) => n.id === note.id);
    let vaultPath = note.vaultPath ? normalizeFolderPath(note.vaultPath) : getNoteVaultPath({ ...note, folderPath });
    if (!exists && !note.vaultPath) {
      const taken = new Set(state.notes.map((n) => normalizeFolderPath(getNoteVaultPath(n)).toLowerCase()));
      const base = stripMdExt(getBaseName(vaultPath));
      let candidate = vaultPath;
      let n = 2;
      while (taken.has(candidate.toLowerCase())) {
        candidate = joinPath(folderPath, `${base} ${n}.md`);
        n++;
      }
      vaultPath = candidate;
    }
    const normalizedNote: NoteItem = { ...note, folderPath, vaultPath };

    setState((s) => {
      const found = s.notes.some((n) => n.id === normalizedNote.id);
      return {
        ...s,
        vaultFolders: folderPath
          ? expandAncestorFolders([...(s.vaultFolders ?? []), folderPath])
          : s.vaultFolders,
        notes: found
          ? s.notes.map((n) => (n.id === normalizedNote.id ? normalizedNote : n))
          : [normalizedNote, ...s.notes],
      };
    });

    // Debounced write-through to disk when connected to local vault
    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      const handle = vaultHandleRef.current;
      const prevTimer = writeTimersRef.current.get(normalizedNote.id);
      if (prevTimer) window.clearTimeout(prevTimer);
      const timer = window.setTimeout(() => {
        writeTimersRef.current.delete(normalizedNote.id);
        void writeVaultTextFile(handle, vaultPath, normalizedNote.content).catch(() => {
          showToast(`Could not save "${vaultPath}" to disk.`);
        });
      }, 280);
      writeTimersRef.current.set(normalizedNote.id, timer);
    }
  };

  const handleMoveNote = async (noteId: string, rawTargetFolder: string) => {
    const note = state.notes.find((n) => n.id === noteId);
    if (!note) return;
    const targetFolder = normalizeFolderPath(rawTargetFolder);
    if (normalizeFolderPath(note.folderPath) === targetFolder) return;

    const oldPath = getNoteVaultPath(note);
    const filename = getBaseName(oldPath);
    const newPath = joinPath(targetFolder, filename);
    const pending = writeTimersRef.current.get(noteId);
    if (pending) {
      window.clearTimeout(pending);
      writeTimersRef.current.delete(noteId);
    }

    setState((s) => ({
      ...s,
      vaultFolders: targetFolder
        ? expandAncestorFolders([...(s.vaultFolders ?? []), targetFolder])
        : s.vaultFolders,
      notes: s.notes.map((n) =>
        n.id === noteId ? { ...n, folderPath: targetFolder, vaultPath: newPath, updatedAt: new Date().toISOString() } : n
      ),
    }));

    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        await writeVaultTextFile(vaultHandleRef.current, newPath, note.content);
        if (oldPath !== newPath) await deleteVaultEntry(vaultHandleRef.current, oldPath);
      } catch {
        showToast('Could not move file on disk.');
        return;
      }
    }
    showToast(`Moved "${note.title}" to ${targetFolder ? `/${targetFolder}` : '/ (root)'}.`);
  };

  const handleDeleteNote = async (id: string) => {
    const note = state.notes.find((n) => n.id === id);
    const timer = writeTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      writeTimersRef.current.delete(id);
    }
    setState((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id) }));
    if (selectedNoteId === id) setSelectedNoteId(null);

    if (note && vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        await deleteVaultEntry(vaultHandleRef.current, getNoteVaultPath(note));
      } catch {
        // Ignore if file already missing on disk
      }
    }
    showToast('Note deleted.');
  };

  const handleExtractNoteTasks = (items: ReturnType<typeof extractTasksFromNote>) => {
    if (items.length === 0) {
      showToast('No TODO lines or action items detected in this note.');
      return;
    }
    const created: TaskItem[] = items.map((i) => ({
      ...i,
      id: uid('task'),
      createdAt: new Date().toISOString(),
    }));
    setState((s) => ({ ...s, tasks: [...created, ...s.tasks] }));
    showToast(`Pulled ${created.length} task${created.length === 1 ? '' : 's'} into Tasks.`);
  };

  const handleReadFileBlob = async (file: ClassFile): Promise<Blob | null> => {
    const fh = fileHandlesRef.current.get(file.id);
    if (fh) {
      const diskBlob = await readVaultFileHandle(fh);
      if (diskBlob) return diskBlob;
    }
    const local = await getFileBlob(file.id);
    if (local) return local;
    const uidNow = cloudUserIdRef.current;
    if (uidNow && file.hasBlob) {
      const cloudBlob = await downloadCloudFile(uidNow, file.id);
      if (cloudBlob) {
        await putFileBlob(file.id, cloudBlob);
        return cloudBlob;
      }
    }
    return null;
  };

  const handleUploadFile = async (file: File, courseId?: string, kind: FileKind = 'handout', rawFolder = '') => {
    const id = uid('file');
    const folderPath = normalizeFolderPath(rawFolder);
    const vaultPath = joinPath(folderPath, file.name);

    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        const fh = await writeVaultBinaryFile(vaultHandleRef.current, vaultPath, file);
        fileHandlesRef.current.set(id, fh);
      } catch {
        await putFileBlob(id, file);
      }
    } else {
      await putFileBlob(id, file);
    }

    const uidNow = cloudUserIdRef.current;
    if (uidNow) {
      void uploadCloudFile(uidNow, id, file, file.type || 'application/octet-stream').catch((err) => {
        showToast(
          `Saved "${file.name}" locally; cloud upload failed: ${err instanceof Error ? err.message : 'unknown error'}`
        );
      });
    }

    const meta: ClassFile = {
      id,
      name: file.name,
      courseId,
      folderPath,
      vaultPath,
      kind,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      uploadedAt: new Date().toISOString(),
      hasBlob: true,
    };
    setState((s) => ({
      ...s,
      vaultFolders: folderPath
        ? expandAncestorFolders([...(s.vaultFolders ?? []), folderPath])
        : s.vaultFolders,
      files: [meta, ...s.files],
    }));
    showToast(`Saved "${file.name}"${folderPath ? ` in /${folderPath}` : ''}.`);
  };

  const handleUploadFiles = async (list: FileList, targetFolder: string) => {
    for (const f of Array.from(list)) {
      if (/\.(md|markdown)$/i.test(f.name)) {
        const content = await f.text();
        const folderPath = normalizeFolderPath(targetFolder);
        const vaultPath = joinPath(folderPath, f.name);
        const newNote: NoteItem = {
          id: uid('note'),
          title: stripMdExt(f.name),
          folderPath,
          vaultPath,
          content,
          tags: [],
          updatedAt: new Date().toISOString(),
        };
        handleSaveNote(newNote);
        showToast(`Imported note "${newNote.title}"${folderPath ? ` in /${folderPath}` : ''}.`);
      } else {
        await handleUploadFile(f, undefined, 'handout', targetFolder);
      }
    }
  };

  const handleOpenFileInNotes = async (file: ClassFile, editMode: boolean) => {
    const fileVp = normalizeFolderPath(getFileVaultPath(file));
    const existing = state.notes.find(
      (n) =>
        normalizeFolderPath(getNoteVaultPath(n)) === fileVp ||
        (normalizeFolderPath(n.folderPath) === normalizeFolderPath(file.folderPath) &&
          n.title.toLowerCase() === stripMdExt(file.name).toLowerCase())
    );
    if (existing) {
      setSelectedNoteId(existing.id);
      setNotePreferredMode(editMode ? 'edit' : 'read');
      setView('notes');
      return;
    }
    let content = file.generatedContent ?? '';
    if (file.hasBlob) {
      const blob = await handleReadFileBlob(file);
      if (blob) content = await blob.text();
    }
    const created: NoteItem = {
      id: uid('note'),
      title: stripMdExt(file.name),
      courseId: file.courseId,
      folderPath: normalizeFolderPath(file.folderPath),
      vaultPath: fileVp,
      content,
      tags: [],
      updatedAt: new Date().toISOString(),
    };
    handleSaveNote(created);
    setSelectedNoteId(created.id);
    setNotePreferredMode(editMode ? 'edit' : 'read');
    setView('notes');
    showToast(editMode ? `Opened "${created.title}" for editing.` : `Opened "${created.title}" in Read mode.`);
  };

  const handleMoveFile = async (fileId: string, rawTargetFolder: string) => {
    const file = state.files.find((f) => f.id === fileId);
    if (!file) return;
    const targetFolder = normalizeFolderPath(rawTargetFolder);
    if (normalizeFolderPath(file.folderPath) === targetFolder) return;

    const oldPath = getFileVaultPath(file);
    const newPath = joinPath(targetFolder, file.name);

    if (vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        const blob = await handleReadFileBlob(file);
        if (blob) {
          const fh = await writeVaultBinaryFile(vaultHandleRef.current, newPath, blob);
          fileHandlesRef.current.set(fileId, fh);
          if (oldPath !== newPath) await deleteVaultEntry(vaultHandleRef.current, oldPath);
        }
      } catch {
        showToast('Could not move file on disk.');
        return;
      }
    }

    setState((s) => ({
      ...s,
      vaultFolders: targetFolder
        ? expandAncestorFolders([...(s.vaultFolders ?? []), targetFolder])
        : s.vaultFolders,
      files: s.files.map((f) => (f.id === fileId ? { ...f, folderPath: targetFolder, vaultPath: newPath } : f)),
    }));
    showToast(`Moved "${file.name}" to ${targetFolder ? `/${targetFolder}` : '/ (root)'}.`);
  };

  const handleDownloadFile = async (file: ClassFile) => {
    if (file.hasBlob) {
      const blob = await handleReadFileBlob(file);
      if (blob) {
        triggerBlobDownload(file.name, blob);
        return;
      }
    }
    triggerTextDownload(file.name, file.generatedContent ?? file.note ?? file.name, file.mimeType || 'text/plain');
  };

  const handleDeleteFile = async (id: string) => {
    const file = state.files.find((f) => f.id === id);
    fileHandlesRef.current.delete(id);
    await deleteFileBlob(id);
    const uidNow = cloudUserIdRef.current;
    if (uidNow) {
      void deleteCloudFile(uidNow, id);
    }
    setState((s) => ({ ...s, files: s.files.filter((f) => f.id !== id) }));
    if (file && vaultHandleRef.current && vaultMode === 'disk' && !vaultNeedsPermission) {
      try {
        await deleteVaultEntry(vaultHandleRef.current, getFileVaultPath(file));
      } catch {
        // ignore missing
      }
    }
    showToast('Removed file.');
  };

  // --- Agent Runner (Local deterministic + optional Gemini key) ---
  const sendAgentMessage = async (agent: AgentId, userText: string) => {
    const userMsg: AgentMessage = {
      id: uid('msg'),
      agent,
      role: 'user',
      text: userText,
      timestamp: new Date().toISOString(),
    };
    setState((s) => ({ ...s, agentMessages: [...s.agentMessages, userMsg] }));
    setAgentBusy(true);

    let replyMsg: AgentMessage | null = null;
    const apiKey = state.agentSettings.aiApiKey;

    try {
      if (agent === 'inbox') {
        const local = answerInboxQuery(userText, state.emails, state.courses);
        let text = local.text;
        if (apiKey.trim()) {
          const context = state.emails
            .filter((e) => !e.done)
            .slice(0, 8)
            .map((e) => `From: ${e.from} | Subject: ${e.subject} | NeedsReply: ${e.needsReply} | Summary: ${e.summary}`)
            .join('\n');
          const live = await optionalGeminiText(
            apiKey,
            state.agentSettings.aiModel,
            'You are Postmaster, a direct, concise student email assistant. No fluff, no buzzwords.',
            `Active inbox:\n${context}\n\nStudent request: ${userText}`
          );
          if (live) text = live;
        }
        replyMsg = {
          id: uid('msg'),
          agent: 'inbox',
          role: 'agent',
          text,
          timestamp: new Date().toISOString(),
          emailAction: local.emailAction,
        };
      } else if (agent === 'calendar') {
        let result: { text: string; proposedBlocks?: ProposedBlock[] } | null = null;
        if (apiKey.trim()) {
          result = await optionalGeminiCalendarAction(
            apiKey,
            state.agentSettings.aiModel,
            userText,
            state,
            today
          );
        }
        if (!result) {
          result = answerCalendarQuery(userText, state, today);
        }
        replyMsg = {
          id: uid('msg'),
          agent: 'calendar',
          role: 'agent',
          text: result.text,
          timestamp: new Date().toISOString(),
          proposedBlocks: result.proposedBlocks,
        };
      } else {
        const wantsCard = /\b(flash\s*cards?|index\s*cards?|cards?|quiz me|deck)\b/i.test(userText);
        if (wantsCard) {
          let drafts = apiKey.trim()
            ? await optionalGeminiFlashcards(apiKey, state.agentSettings.aiModel, userText, state.courses)
            : null;
          if (!drafts || drafts.length === 0) {
            drafts = buildFlashcardsFromPrompt(userText, state.courses);
          }
          const preview = drafts
            .map((c, i) => `${i + 1}. **Front:** ${c.front}\n   **Back:** ${c.back}`)
            .join('\n\n');
          replyMsg = {
            id: uid('msg'),
            agent: 'course',
            role: 'agent',
            text:
              drafts.length > 0
                ? `Drafted ${drafts.length} Markdown flashcard${drafts.length === 1 ? '' : 's'} for **Card Stacks**:\n\n${preview}`
                : 'Describe a term, definition, or formula and I will format it into a Markdown index card.',
            timestamp: new Date().toISOString(),
            suggestedCards: drafts.length > 0 ? drafts : undefined,
          };
        } else {
          const extracted = extractTasksFromText(userText, state.courses);
          const summary = extracted
            .map((t, i) => `${i + 1}. ${t.title} (${t.estMinutes}m${t.dueDate ? `, due ${t.dueDate}` : ''})`)
            .join('\n');
          replyMsg = {
            id: uid('msg'),
            agent: 'course',
            role: 'agent',
            text:
              extracted.length > 0
                ? `Parsed ${extracted.length} task${extracted.length === 1 ? '' : 's'}:\n\n${summary}`
                : 'Paste assignment lines for tasks, or say "make a flashcard about…" to draft cards.',
            timestamp: new Date().toISOString(),
            suggestedTasks: extracted.length > 0 ? extracted : undefined,
          };
        }
      }
      setState((s) => ({ ...s, agentMessages: [...s.agentMessages, replyMsg!] }));
    } catch {
      setState((s) => ({
        ...s,
        agentMessages: [
          ...s.agentMessages,
          {
            id: uid('msg'),
            agent,
            role: 'agent',
            text: 'Something went wrong handling that request. Try again.',
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    } finally {
      setAgentBusy(false);
    }
  };

  const openAgentWithPrompt = (agent: AgentId, prompt?: string) => {
    setActiveAgent(agent);
    setAgentOpen(true);
    if (prompt) {
      sendAgentMessage(agent, prompt);
    }
  };

  const handleAddSuggestedTasks = (
    msgId: string,
    suggested: Array<{ title: string; courseId?: string; dueDate: string | null; estMinutes: number; priority: TaskPriority }>
  ) => {
    const newTasks = suggested.map(createTaskFromSuggestion);
    setState((s) => ({
      ...s,
      tasks: [...newTasks, ...s.tasks],
      agentMessages: s.agentMessages.map((m) => (m.id === msgId ? { ...m, applied: true } : m)),
    }));
    showToast(`Added ${newTasks.length} tasks.`);
  };

  const handleAddSuggestedCards = (
    msgId: string,
    suggested: Array<{ front: string; back: string; courseId?: string; tags: string[] }>
  ) => {
    const created: StudyCard[] = suggested.map((d, idx) => ({
      id: uid('sc'),
      front: d.front,
      back: d.back,
      courseId: d.courseId,
      tags: d.tags,
      kind: 'manual',
      fsrs: createNewFsrs(),
      starred: false,
      orderIndex: idx,
    }));
    setState((s) => {
      const cur = s.study ?? defaultStudyState();
      return {
        ...s,
        study: { ...cur, cards: [...created, ...cur.cards] },
        agentMessages: s.agentMessages.map((m) => (m.id === msgId ? { ...m, applied: true } : m)),
      };
    });
    showToast(`Saved ${created.length} flashcard${created.length === 1 ? '' : 's'} to Card Stacks.`);
  };

  const handleClearSampleData = useCallback(() => {
    const { next, removedCount } = stripSampleData(latestStateRef.current);
    setSampleSeedingDisabled(true);
    storageLockedRef.current = false;
    setStorageLoadFailed(false);
    setConfirmBlankBanner(false);
    setState(next);
    persistNow(next);
    setSelectedEmailId(null);
    setSelectedNoteId(null);
    showToast(
      removedCount > 0
        ? `Removed ${removedCount} sample item${removedCount === 1 ? '' : 's'} — your real data is untouched.`
        : 'No sample data left to remove.'
    );
  }, [persistNow, showToast]);

  const handleStartBlank = useCallback(() => {
    clearAllWriteTimers();
    vaultHandleRef.current = null;
    fileHandlesRef.current = new Map();
    void clearVaultHandle();
    void clearAllFileBlobs();
    setVaultMode('browser');
    setVaultName('');
    setVaultNeedsPermission(false);
    setVaultLastSyncedAt(undefined);
    undoStackRef.current = [];
    setFocusSession(null);
    setStudyOverlay('closed');
    setStudyMinimized(false);
    setPeekTarget(null);
    setConfirmBlankBanner(false);
    quotaWarnedRef.current = false;
    storageLockedRef.current = false;
    setStorageLoadFailed(false);
    setSampleSeedingDisabled(true);
    const blank = buildEmptyState(latestStateRef.current);
    setState(blank);
    persistNow(blank);
    setSelectedEmailId(null);
    setSelectedNoteId(null);
    showToast('Started a clean blank desk. Sample data will not reload here.');
  }, [clearAllWriteTimers, persistNow, showToast]);

  const handleCloudSyncNow = useCallback(async () => {
    const uidNow = cloudUserIdRef.current;
    if (!uidNow) return;
    if (cloudPushTimerRef.current !== null) {
      window.clearTimeout(cloudPushTimerRef.current);
      cloudPushTimerRef.current = null;
      await pushStateToCloud(latestStateRef.current, uidNow);
      return;
    }
    if (cloudPendingOnboardingRef.current) {
      await hydrateFromCloud(uidNow, cloudEmailRef.current);
      return;
    }
    try {
      const remote = await fetchCloudWorkspace(uidNow);
      if (remote && remote.revision > cloudRevisionRef.current) {
        await hydrateFromCloud(uidNow, cloudEmailRef.current, { onlyIfNewer: true });
        showToast('Pulled newer changes from the cloud.');
      } else {
        await pushStateToCloud(latestStateRef.current, uidNow);
        showToast('Cloud workspace is up to date.');
      }
    } catch (err) {
      setCloudSyncState('error');
      setCloudSyncError(err instanceof Error ? err.message : 'Sync failed.');
    }
  }, [hydrateFromCloud, pushStateToCloud, showToast]);

  const handleCloudUploadClean = useCallback(async () => {
    const uidNow = cloudUserIdRef.current;
    if (!uidNow) return;
    const { next, removedCount } = stripSampleData(latestStateRef.current);
    setSampleSeedingDisabled(true);
    storageLockedRef.current = false;
    setStorageLoadFailed(false);
    cloudPendingOnboardingRef.current = false;
    setCloudPendingOnboarding(false);
    skipNextCloudPushRef.current = true;
    setState(next);
    persistNow(next);
    await pushStateToCloud(next, uidNow);
    showToast(
      removedCount > 0
        ? `Stripped ${removedCount} sample item${removedCount === 1 ? '' : 's'} and saved your real data to the cloud.`
        : 'Saved your workspace to the cloud.'
    );
  }, [persistNow, pushStateToCloud, showToast]);

  const handleCloudStartBlank = useCallback(async () => {
    const uidNow = cloudUserIdRef.current;
    if (!uidNow) return;
    clearAllWriteTimers();
    vaultHandleRef.current = null;
    fileHandlesRef.current = new Map();
    void clearVaultHandle();
    void clearAllFileBlobs();
    setVaultMode('browser');
    setVaultName('');
    setVaultNeedsPermission(false);
    setVaultLastSyncedAt(undefined);
    undoStackRef.current = [];
    setFocusSession(null);
    setStudyOverlay('closed');
    setStudyMinimized(false);
    setPeekTarget(null);
    quotaWarnedRef.current = false;
    storageLockedRef.current = false;
    setStorageLoadFailed(false);
    setSampleSeedingDisabled(true);
    cloudPendingOnboardingRef.current = false;
    setCloudPendingOnboarding(false);
    const blank = buildEmptyState(latestStateRef.current);
    skipNextCloudPushRef.current = true;
    setState(blank);
    persistNow(blank);
    setSelectedEmailId(null);
    setSelectedNoteId(null);
    await pushStateToCloud(blank, uidNow);
    showToast('Blank desk created in Almanac Cloud.');
  }, [clearAllWriteTimers, persistNow, pushStateToCloud, showToast]);

  const handleCloudSignOut = useCallback(async () => {
    if (!supabase) return;
    if (cloudPushTimerRef.current !== null) {
      window.clearTimeout(cloudPushTimerRef.current);
      cloudPushTimerRef.current = null;
    }
    await supabase.auth.signOut();
    cloudUserIdRef.current = null;
    cloudEmailRef.current = null;
    cloudRevisionRef.current = 0;
    cloudPendingOnboardingRef.current = false;
    setCloudUserId(null);
    setCloudEmail(null);
    setCloudLastSyncedAt(null);
    setCloudSyncError(null);
    setCloudPendingOnboarding(false);
    setCloudSyncState('signed_out');
    showToast('Signed out of Almanac Cloud.');
  }, [showToast]);

  return (
    <Shell
      view={view}
      onChangeView={navigateTo}
      onSelectCalendarDate={(dk) => {
        setCalendarDate(dk);
        setView('calendar');
      }}
      termLabel={state.agentSettings.termLabel}
      replyNeededCount={replyEmails.length}
      openTasksCount={openTasksCount}
      todayEventsCount={todayEventsCount}
      filesCount={state.files.length}
      notesCount={state.notes.length}
      openFreeLabel={formatDuration(openFreeMin)}
      events={visibleEvents}
      theme={themePref}
      resolvedTheme={resolvedTheme}
      focusMode={(view === 'notes' && notesFocusMode) || view === 'mindmap'}
      showAssistants={showAssistants}
      onToggleTheme={handleToggleTheme}
      onOpenAgent={(agent) => openAgentWithPrompt(agent)}
      onOpenPalette={() => setPaletteOpen(true)}
      onOpenShortcuts={() => setShortcutsOpen(true)}
      onOpenSettings={() => {
        setSettingsInitialTab('appearance');
        setSettingsOpen(true);
      }}
      onOpenCloudSettings={
        isSupabaseConfigured
          ? () => {
              setSettingsInitialTab('cloud');
              setSettingsOpen(true);
            }
          : undefined
      }
      cloudStatusLabel={cloudStatusLabel}
      cloudSynced={Boolean(cloudEmail && !cloudPendingOnboarding && cloudSyncState === 'synced')}
    >
      {/* Storage corruption recovery guard — never overwrites saved data */}
      {storageLoadFailed && (
        <div
          className="alert-strip no-print"
          role="alert"
          style={{ background: 'var(--accent-wash)', borderBottom: '1px solid var(--accent)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="dot-accent" />
            <span>
              <strong>Saved data couldn’t be read cleanly.</strong> Auto-save is paused so your previous browser data isn’t overwritten.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => {
                const raw = getCorruptBackup() ?? '{}';
                triggerTextDownload(
                  `almanac-corrupt-backup-${new Date().toISOString().slice(0, 10)}.json`,
                  raw,
                  'application/json'
                );
              }}
            >
              Export raw backup
            </button>
            <button
              type="button"
              className="btn btn-xs btn-soft"
              onClick={() => {
                storageLockedRef.current = false;
                setStorageLoadFailed(false);
                setSampleSeedingDisabled(true);
                persistNow(latestStateRef.current);
                showToast('Auto-save resumed on a clean desk.');
              }}
            >
              Start fresh &amp; unlock save
            </button>
          </div>
        </div>
      )}

      {/* High-visibility sample data banner so fake demo items are never hard to clear */}
      {showSampleBanner && (
        <div
          className="alert-strip no-print"
          role="region"
          aria-label="Sample data controls"
          style={{ background: 'var(--accent-wash)', borderBottom: '1px solid var(--accent)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="dot-accent" />
            <span>
              <strong style={{ color: 'var(--accent-ink)', fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: '0.06em', marginRight: 6 }}>
                SAMPLE DATA
              </strong>
              <strong>{sampleCount}</strong> fake preview item{sampleCount === 1 ? '' : 's'} loaded —{' '}
              {cloudEmail && cloudPendingOnboarding
                ? 'finish cloud setup or clear them now.'
                : 'clear them so only your real work stays.'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={handleClearSampleData}
            >
              Remove fake data
            </button>
            {!confirmBlankBanner ? (
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={() => setConfirmBlankBanner(true)}
              >
                Start blank
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-xs btn-primary"
                  onClick={handleStartBlank}
                >
                  Confirm blank
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => setConfirmBlankBanner(false)}
                >
                  Cancel
                </button>
              </>
            )}
            {isSupabaseConfigured && !cloudEmail && (
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={() => {
                  setSettingsInitialTab('cloud');
                  setSettingsOpen(true);
                }}
              >
                Sign in &amp; sync
              </button>
            )}
            {cloudEmail && cloudPendingOnboarding && (
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={() => {
                  setSettingsInitialTab('cloud');
                  setSettingsOpen(true);
                }}
              >
                Set up cloud
              </button>
            )}
          </div>
        </div>
      )}

      {/* Postmaster Alert Banner */}
      {showAlertStrip && (
        <div className="alert-strip no-print">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="dot-accent" />
            <span>
              <strong>{replyEmails.length} email{replyEmails.length === 1 ? '' : 's'}</strong> need a reply — top thread:{' '}
              <em>{replyEmails[0].from}</em> (“{replyEmails[0].subject}”)
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => {
                setSelectedEmailId(replyEmails[0].id);
                setView('inbox');
              }}
            >
              Read & reply
            </button>
            <button
              type="button"
              className="btn btn-xs btn-soft"
              onClick={() =>
                setState((s) => ({ ...s, dismissedAlerts: [...s.dismissedAlerts, urgentAlertKey] }))
              }
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {view === 'desk' && (
        <DeskView
          studentName={state.agentSettings.studentName}
          termLabel={state.agentSettings.termLabel}
          courses={state.courses}
          events={visibleEvents}
          emails={state.emails}
          tasks={state.tasks}
          notes={state.notes}
          files={state.files}
          prefs={state.schedulePrefs}
          completingIds={completingIds}
          showAssistants={showAssistants}
          onNavigate={navigateTo}
          onOpenEmail={(id, openComposer) => {
            handleSelectEmail(id);
            setAutoOpenComposer(!!openComposer);
            setView('inbox');
          }}
          onArchiveEmail={handleMarkEmailDone}
          onToggleTask={handleToggleTask}
          onQuickAddTask={(text) => handleQuickAddTask(text)}
          onScheduleTask={handleScheduleTask}
          onPeekTask={(taskId) => setPeekTarget({ kind: 'task', taskId })}
          onPeekEvent={(eventId) => setPeekTarget({ kind: 'event', eventId })}
          onOpenEventModal={(preset) => setEventModal(preset ?? { date: today })}
          onOpenNote={(id) => {
            setSelectedNoteId(id);
            setVaultTab('notes');
            setView('notes');
          }}
          onDownloadFile={handleDownloadFile}
          onOpenAgent={openAgentWithPrompt}
          onOpenPlanDay={(dk) => setPlanDayDate(dk ?? today)}
          ledgerClosedToday={ledgerClosedToday}
          ledgerMinutesToday={ledgerMinutesToday}
          ledgerCardsToday={ledgerCardsToday}
          ledgerDueTomorrow={ledgerDueTomorrow}
          ledgerReminderTime={studyState.ledgerReminderTime ?? '20:00'}
          ledgerReminderEnabled={studyState.ledgerReminderEnabled !== false}
          onLogDailyLedger={handleLogDailyLedger}
          onUpdateLedgerReminder={handleUpdateLedgerReminder}
          onOpenLedger={() => {
            setStudyTab('ledger');
            setView('study');
          }}
          triageCount={triageDeck.length}
          onOpenTriage={() => setTriageOpen(true)}
          onOpenWeeklyReceipt={() => setWeeklyReceiptOpen(true)}
          onOpenRehearsal={() => setRehearsalOpen(true)}
          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
          undoCount={undoCount}
          onUndo={handleGlobalUndo}
        />
      )}

      {view === 'calendar' && (
        <CalendarView
          courses={state.courses}
          events={visibleEvents}
          tasks={state.tasks}
          prefs={state.schedulePrefs}
          anchorDate={calendarDate}
          onChangeAnchorDate={setCalendarDate}
          showAssistants={showAssistants}
          onCreateEvent={(preset) => setEventModal(preset)}
          onEditEvent={(ev) => setPeekTarget({ kind: 'event', eventId: ev.id })}
          onMoveEvent={handleMoveEvent}
          onDropTask={handleDropTask}
          onImportIcs={handleImportIcs}
          onRunCalendarAgent={(prompt) => openAgentWithPrompt('calendar', prompt)}
          onOpenPlanDay={(dk) => setPlanDayDate(dk)}
          onShiftRestOfDay={handleShiftRestOfDay}
          onOpenCalendarSettings={() => {
            setSettingsInitialTab('calendars');
            setSettingsOpen(true);
          }}
          feedCount={(state.calendarFeeds ?? []).filter((f) => f.enabled).length}
          isSyncingFeeds={syncingFeedIds.size > 0}
          onSyncAllFeeds={() => void handleSyncAllFeeds()}
          googleCalendars={googleCalendars}
          hiddenGoogleCalendarKeys={state.hiddenGoogleCalendarKeys ?? []}
          onToggleGoogleCalendar={handleToggleGoogleCalendar}
          hiddenEventCount={(state.hiddenEventKeys ?? []).length}
          onRestoreAllHiddenEvents={handleRestoreAllHiddenEvents}
          ghostBlocksEnabled={Boolean(state.ghostBlocksEnabled)}
          onToggleGhostBlocks={() => setState((s) => ({ ...s, ghostBlocksEnabled: !s.ghostBlocksEnabled }))}
          onAcceptGhostBlock={handleAcceptGhostBlock}
          energyMode={state.energyMode ?? 'normal'}
          onApplyEnergyReshuffle={handleApplyEnergyReshuffle}
        />
      )}

      {view === 'inbox' && (
        <InboxView
          studentName={state.agentSettings.studentName}
          courses={state.courses}
          emails={state.emails}
          selectedEmailId={selectedEmailId}
          autoOpenComposer={autoOpenComposer}
          onClearAutoComposer={() => setAutoOpenComposer(false)}
          showAssistants={showAssistants}
          modalsOpen={
            landingOpen ||
            agentOpen ||
            paletteOpen ||
            shortcutsOpen ||
            settingsOpen ||
            planDayDate !== null ||
            eventModal !== null ||
            peekTarget !== null ||
            (studyOverlay !== 'closed' && !studyMinimized)
          }
          googleStatus={googleStatus}
          gmailSyncing={gmailSyncing}
          replySending={replySending}
          onSyncGmail={() => void handleSyncGmail(false)}
          onOpenGoogleSettings={() => {
            setSettingsInitialTab('calendars');
            setSettingsOpen(true);
          }}
          onSelectEmail={handleSelectEmail}
          onMarkDone={handleMarkEmailDone}
          onSnooze={handleSnoozeEmail}
          onNotReply={handleNotReply}
          onSendReply={handleSendReply}
          onCreateTaskFromEmail={handleCreateTaskFromEmail}
          onCreateEventFromEmail={(preset) => setEventModal(preset)}
          onImportEmail={handleImportEmail}
          onRescanInbox={handleRescanInbox}
          onOpenInboxAgent={(prompt) => openAgentWithPrompt('inbox', prompt)}
        />
      )}

      {view === 'tasks' && (
        <TasksView
          sprintLabel={state.agentSettings.sprintLabel}
          courses={state.courses}
          tasks={state.tasks}
          completingIds={completingIds}
          activeFocusTaskId={focusSession?.taskId ?? null}
          onQuickAdd={handleQuickAddTask}
          onBulkAdd={(items) => {
            setState((s) => ({ ...s, tasks: [...items, ...s.tasks] }));
            showToast(`Added ${items.length} tasks from syllabus.`);
          }}
          onUpdateTask={handleUpdateTask}
          onToggleTask={handleToggleTask}
          onDeleteTask={handleDeleteTask}
          onScheduleTask={handleScheduleTask}
          onStartFocus={handleStartFocus}
          onOpenNoteByTitle={handleOpenNoteByTitle}
          onOpenCourseSettings={() => {
            setSettingsInitialTab('courses');
            setSettingsOpen(true);
          }}
          completedTaskPolicy={state.agentSettings.completedTaskPolicy ?? 'midnight'}
          onChangeCompletedPolicy={handleChangeCompletedPolicy}
          onClearCompleted={handleClearCompleted}
        />
      )}

      {(view === 'notes' || view === 'files') && (
        <NotesView
          courses={state.courses}
          notes={state.notes}
          files={state.files}
          vaultFolders={vaultFolders}
          vaultInfo={vaultInfo}
          vaultBusy={vaultBusy}
          selectedNoteId={selectedNoteId}
          focusMode={notesFocusMode}
          vaultTab={view === 'files' ? 'attachments' : vaultTab}
          onChangeVaultTab={(nextTab) => {
            setVaultTab(nextTab);
            if (view === 'files') setView('notes');
          }}
          preferredMode={notePreferredMode}
          onClearPreferredMode={() => setNotePreferredMode(null)}
          onToggleFocusMode={() => setNotesFocusMode((v) => !v)}
          onSelectNote={setSelectedNoteId}
          onSaveNote={handleSaveNote}
          onMoveNote={(id, folder) => void handleMoveNote(id, folder)}
          onDeleteNote={(id) => void handleDeleteNote(id)}
          onUploadFile={handleUploadFile}
          onUploadFiles={(fl, folder) => void handleUploadFiles(fl, folder)}
          onReadFileBlob={handleReadFileBlob}
          onOpenFileInNotes={(f, editMode) => void handleOpenFileInNotes(f, editMode)}
          onMoveFile={(id, folder) => void handleMoveFile(id, folder)}
          onDownloadFile={handleDownloadFile}
          onTogglePinFile={(id) =>
            setState((s) => ({
              ...s,
              files: s.files.map((f) => (f.id === id ? { ...f, pinned: !f.pinned } : f)),
            }))
          }
          onDeleteFile={(id) => void handleDeleteFile(id)}
          onCreateFolder={(fp) => void handleCreateFolder(fp)}
          onMoveFolder={(src, target) => void handleMoveFolder(src, target)}
          onDeleteFolder={(fp) => void handleDeleteFolder(fp)}
          onConnectVault={() => void handleConnectVault()}
          onReconnectVault={() => void handleReconnectVault()}
          onSyncVault={() => void handleSyncVault()}
          onImportFolder={(fl) => void handleImportFolder(fl)}
          onDisconnectVault={() => void handleDisconnectVault()}
          onExtractTasks={handleExtractNoteTasks}
          onOpenMindMap={(folderFilter) => {
            setMindMapFolder(folderFilter ?? '');
            setView('mindmap');
          }}
          onShowToast={showToast}
          marginNotes={state.marginNotes ?? []}
          onAddMarginNote={handleAddMarginNote}
          onDeleteMarginNote={handleDeleteMarginNote}
          onCreateCardFromMargin={handleCreateCardFromMargin}
        />
      )}

      {view === 'mindmap' && (
        <Suspense
          fallback={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--ink-muted)' }}>
              <span className="font-mono" style={{ fontSize: 12 }}>Loading Almanac Library…</span>
            </div>
          }
        >
          <MindMapView
            notes={state.notes}
            files={state.files}
            courses={state.courses}
            events={visibleEvents}
            vaultFolders={vaultFolders}
            vaultInfo={vaultInfo}
            resolvedTheme={resolvedTheme}
            themePack={activeThemePack}
            initialFolderFilter={mindMapFolder}
            studyOverlayOpen={(studyOverlay !== 'closed' && !studyMinimized) || libraryStudyOpen}
            standUpSignal={standUpSignal}
            dueCardsCount={studyDueCount}
            nextExamLabel={nextExamLabel}
            atmospherePref={state.atmosphere ?? 'auto'}
            onChangeAtmosphere={(atmosphere) => setState((s) => ({ ...s, atmosphere }))}
            ambientSound={state.ambientSound ?? 'off'}
            onChangeAmbientSound={(ambientSound) => setState((s) => ({ ...s, ambientSound }))}
            dueCourseIds={dueCourseIds}
            examSoonCourseIds={examSoonCourseIds}
            onShowToast={showToast}
            onOpenNote={(id, editMode) => {
              setSelectedNoteId(id);
              setNotePreferredMode(editMode ? 'edit' : 'read');
              setVaultTab('notes');
              setView('notes');
            }}
            onPeekNote={(id) => setPeekTarget({ kind: 'note', noteId: id })}
            onOpenFiles={() => {
              setVaultTab('attachments');
              setView('notes');
            }}
            onConnectVault={() => void handleConnectVault()}
            onExitLibrary={() => setView('desk')}
            onCreateFolder={(fp) => void handleCreateFolder(fp)}
            onOpenStudyDesk={handleOpenStudyDesk}
            onOpenStudySuite={(tab) => {
              if (tab) setStudyTab(tab);
              setLibraryStudyOpen(true);
            }}
            onOpenFullCalendar={(dk) => {
              if (dk) setCalendarDate(dk);
              setView('calendar');
            }}
            onAddCalendarEvent={(preset) => setEventModal(preset ?? { date: today })}
            onTrackExamInCram={handleTrackExamInCram}
          />
        </Suspense>
      )}

      {view === 'study' && (
        <StudySuiteView
          activeTab={studyTab}
          onChangeTab={setStudyTab}
          study={studyState}
          courses={state.courses}
          notes={state.notes}
          events={visibleEvents}
          tasks={state.tasks}
          mode="page"
          onUpdateStudy={handleUpdateStudy}
          onSyncFromNotes={handleSyncCardsFromNotes}
          onAddCards={handleAddStudyCards}
          onAskArchivistCard={handleAskArchivistCard}
          onLogActivity={logStudyActivity}
          onOpenNote={(id) => {
            setSelectedNoteId(id);
            setNotePreferredMode('read');
            setVaultTab('notes');
            setView('notes');
          }}
          onOpenLibrary={() => setView('mindmap')}
          onShowToast={showToast}
        />
      )}

      {view === 'mindmap' && libraryStudyOpen && (
        <StudySuiteView
          activeTab={studyTab}
          onChangeTab={setStudyTab}
          study={studyState}
          courses={state.courses}
          notes={state.notes}
          events={visibleEvents}
          tasks={state.tasks}
          mode="overlay"
          onUpdateStudy={handleUpdateStudy}
          onSyncFromNotes={handleSyncCardsFromNotes}
          onAddCards={handleAddStudyCards}
          onAskArchivistCard={handleAskArchivistCard}
          onLogActivity={logStudyActivity}
          onOpenNote={(id) => {
            setLibraryStudyOpen(false);
            setSelectedNoteId(id);
            setNotePreferredMode('read');
            setVaultTab('notes');
            setView('notes');
          }}
          onClose={() => setLibraryStudyOpen(false)}
          onShowToast={showToast}
        />
      )}

      <SidePeekDrawer
        target={peekTarget}
        courses={state.courses}
        events={visibleEvents}
        tasks={state.tasks}
        notes={state.notes}
        onClose={() => setPeekTarget(null)}
        onEditEventFull={(ev) => setEventModal(ev)}
        onHideEvent={handleHideEvent}
        onDeleteEvent={handleDeleteEvent}
        onUpdateTask={handleUpdateTask}
        onToggleTask={handleToggleTask}
        onDeleteTask={handleDeleteTask}
        onScheduleTask={handleScheduleTask}
        onStartFocus={handleStartFocus}
        onStartEventStudy={handleStartEventStudy}
        onSaveNote={handleSaveNote}
        onOpenNoteInVault={(id, editMode) => {
          setSelectedNoteId(id);
          setNotePreferredMode(editMode ? 'edit' : 'read');
          setVaultTab('notes');
          setView('notes');
        }}
        onOpenNoteByTitle={handleOpenNoteByTitle}
        onOpenWikilink={(target) => {
          const hit = state.notes.find((n) => n.title.toLowerCase() === target.trim().toLowerCase());
          if (hit) setPeekTarget({ kind: 'note', noteId: hit.id });
          else {
            setPeekTarget(null);
            handleOpenNoteByTitle(target);
          }
        }}
      />

      {((studyOverlay === 'setup') || (studyOverlay === 'active' && focusSession && !studyMinimized)) && (
        <StudyTimerOverlay
          mode={studyOverlay === 'setup' ? 'setup' : 'active'}
          session={focusSession}
          tasks={state.tasks}
          courses={state.courses}
          events={visibleEvents}
          inLibrary={view === 'mindmap'}
          onStartSession={handleStartStudySession}
          onAttachTask={(taskId, title) =>
            setFocusSession((prev) =>
              prev ? { ...prev, taskId, taskTitle: title ?? prev.taskTitle } : null
            )
          }
          onToggleRun={() => setFocusSession((prev) => (prev ? { ...prev, running: !prev.running } : null))}
          onAddMinutes={(m) =>
            setFocusSession((prev) =>
              prev
                ? {
                    ...prev,
                    secondsLeft: prev.secondsLeft + m * 60,
                    totalSeconds: prev.totalSeconds + m * 60,
                  }
                : null
            )
          }
          onCompleteTask={(tid) => {
            setFocusSession(null);
            setStudyOverlay('closed');
            setStudyMinimized(false);
            handleToggleTask(tid);
            if (view === 'mindmap') setStandUpSignal((s) => s + 1);
          }}
          onToggleSubtask={(task, stId) =>
            setState((s) => ({
              ...s,
              tasks: s.tasks.map((t) =>
                t.id === task.id
                  ? {
                      ...t,
                      subtasks: t.subtasks.map((st) =>
                        st.id === stId ? { ...st, done: !st.done } : st
                      ),
                    }
                  : t
              ),
            }))
          }
          onMinimize={() => setStudyMinimized(true)}
          onClose={handleCloseStudyOverlay}
        />
      )}

      {focusSession && (studyMinimized || studyOverlay === 'closed') && (
        <FocusTimerBar
          taskTitle={focusSession.taskTitle}
          secondsLeft={focusSession.secondsLeft}
          running={focusSession.running}
          phase={focusSession.phase}
          hasTask={Boolean(focusSession.taskId)}
          inLibrary={view === 'mindmap'}
          onExpand={() => {
            setStudyOverlay('active');
            setStudyMinimized(false);
          }}
          onToggleRun={() => setFocusSession((prev) => (prev ? { ...prev, running: !prev.running } : null))}
          onAddMinutes={(m) =>
            setFocusSession((prev) =>
              prev
                ? {
                    ...prev,
                    secondsLeft: prev.secondsLeft + m * 60,
                    totalSeconds: prev.totalSeconds + m * 60,
                  }
                : null
            )
          }
          onComplete={() => {
            const tid = focusSession.taskId;
            setFocusSession(null);
            setStudyOverlay('closed');
            setStudyMinimized(false);
            if (tid) handleToggleTask(tid);
          }}
          onStop={() => {
            setFocusSession(null);
            setStudyOverlay('closed');
            setStudyMinimized(false);
          }}
        />
      )}

      <AgentDrawer
        open={agentOpen && showAssistants}
        activeAgent={activeAgent}
        onSelectAgent={setActiveAgent}
        onClose={() => setAgentOpen(false)}
        messages={state.agentMessages}
        busy={agentBusy}
        hasLiveKey={!!state.agentSettings.aiApiKey.trim()}
        onSendMessage={sendAgentMessage}
        onApplyBlocks={(msgId, blocks) => handleApplyProposedBlocks(blocks, msgId)}
        onAddSuggestedTasks={handleAddSuggestedTasks}
        onAddSuggestedCards={handleAddSuggestedCards}
        onOpenEmail={(id) => {
          handleSelectEmail(id);
          setView('inbox');
        }}
        onOpenPlanDay={() => setPlanDayDate(today)}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        emails={state.emails}
        tasks={state.tasks}
        events={visibleEvents}
        notes={state.notes}
        files={state.files}
        showAssistants={showAssistants}
        onNavigate={navigateTo}
        onOpenEmail={(id) => {
          handleSelectEmail(id);
          setView('inbox');
        }}
        onOpenNote={(id) => {
          setSelectedNoteId(id);
          setVaultTab('notes');
          setView('notes');
        }}
        onPeekTask={(taskId) => setPeekTarget({ kind: 'task', taskId })}
        onPeekEvent={(eventId) => setPeekTarget({ kind: 'event', eventId })}
        onDownloadFile={handleDownloadFile}
        onQuickAddTask={(text) => handleQuickAddTask(text)}
        onRunAgent={openAgentWithPrompt}
        onOpenPlanDay={() => setPlanDayDate(today)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenSettings={(tab = 'appearance') => {
          setSettingsInitialTab(tab);
          setSettingsOpen(true);
        }}
        onToggleTheme={handleToggleTheme}
        resolvedTheme={resolvedTheme}
      />

      <ShortcutsModal
        open={shortcutsOpen}
        showAssistants={showAssistants}
        onClose={() => setShortcutsOpen(false)}
      />

      <PlanDayModal
        key={planDayDate ?? 'plan-closed'}
        open={planDayDate !== null}
        initialDate={planDayDate ?? today}
        prefs={state.schedulePrefs}
        events={visibleEvents}
        tasks={state.tasks}
        onClose={() => setPlanDayDate(null)}
        onSaveMealPrefs={(partial) =>
          setState((s) => ({ ...s, schedulePrefs: { ...s.schedulePrefs, ...partial } }))
        }
        onApplyPlan={(blocks, date) => handleApplyProposedBlocks(blocks, undefined, date)}
        onUpdateTaskDate={(taskId, dueDate) =>
          setState((s) => ({
            ...s,
            tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, dueDate } : t)),
          }))
        }
        onCompleteTask={handleToggleTask}
      />

      <EventModal
        key={eventModal ? `${eventModal.id ?? 'new'}_${eventModal.date}_${eventModal.startMin}` : 'event-closed'}
        initial={eventModal}
        courses={state.courses}
        events={visibleEvents}
        onClose={() => setEventModal(null)}
        onSave={handleSaveEvents}
        onHide={handleHideEvent}
        onDelete={handleDeleteEvent}
      />

      <SettingsModal
        key={settingsOpen ? `settings-${settingsInitialTab}` : 'settings-closed'}
        open={settingsOpen}
        initialTab={settingsInitialTab}
        state={state}
        onClose={() => setSettingsOpen(false)}
        onUpdatePrefs={(schedulePrefs) => setState((s) => ({ ...s, schedulePrefs }))}
        onUpdateAgentSettings={(agentSettings) => setState((s) => ({ ...s, agentSettings }))}
        onSaveCourses={(courses) => setState((s) => ({ ...s, courses }))}
        onAddFeed={handleAddFeed}
        onUpdateFeed={handleUpdateFeed}
        onSyncFeed={handleSyncFeedById}
        onSyncAllFeeds={handleSyncAllFeeds}
        onToggleFeed={handleToggleFeed}
        onDeleteFeed={handleDeleteFeed}
        syncingFeedIds={syncingFeedIds}
        onImportBackup={(next) => {
          storageLockedRef.current = false;
          setStorageLoadFailed(false);
          setSampleSeedingDisabled(true);
          setState(next);
          persistNow(next);
          showToast('Backup restored.');
        }}
        onClearSampleData={handleClearSampleData}
        onStartBlank={handleStartBlank}
        cloudUserEmail={cloudEmail}
        cloudSyncState={cloudSyncState}
        cloudLastSyncedAt={cloudLastSyncedAt}
        cloudSyncError={cloudSyncError}
        cloudPendingOnboarding={cloudPendingOnboarding}
        sampleCount={sampleCount}
        onCloudSyncNow={handleCloudSyncNow}
        onCloudUploadClean={handleCloudUploadClean}
        onCloudStartBlank={handleCloudStartBlank}
        onCloudSignOut={handleCloudSignOut}
        onResetDemo={() => {
          clearAllWriteTimers();
          vaultHandleRef.current = null;
          fileHandlesRef.current = new Map();
          void clearVaultHandle();
          void clearAllFileBlobs();
          setVaultMode('browser');
          setVaultName('');
          setVaultNeedsPermission(false);
          setVaultLastSyncedAt(undefined);
          undoStackRef.current = [];
          setFocusSession(null);
          setStudyOverlay('closed');
          setStudyMinimized(false);
          setPeekTarget(null);
          if (pendingSaveRef.current !== null) {
            window.clearTimeout(pendingSaveRef.current);
            pendingSaveRef.current = null;
          }
          quotaWarnedRef.current = false;
          storageLockedRef.current = false;
          setStorageLoadFailed(false);
          setSampleSeedingDisabled(false);
          const nextSeed = buildSeedState();
          latestStateRef.current = nextSeed;
          clearState();
          setState(nextSeed);
          persistNow(nextSeed);
          setSelectedEmailId(null);
          setSelectedNoteId(null);
          showToast('Reset to sample semester data and unlinked local folder.');
        }}
        onOpenLanding={() => setLandingOpen(true)}
        onShowToast={showToast}
        googleStatus={googleStatus}
        googleCalendars={googleCalendars}
        onToggleGoogleCalendar={handleToggleGoogleCalendar}
        onRestoreHiddenEvent={handleRestoreHiddenEvent}
        onRestoreAllHiddenEvents={handleRestoreAllHiddenEvents}
        gmailSyncing={gmailSyncing}
        gcalSyncing={gcalSyncing}
        onSyncGmail={() => void handleSyncGmail(false)}
        onSyncGoogleCalendar={() => void handleSyncGoogleCalendar(false)}
        onDisconnectGoogle={(email) => void handleDisconnectGoogle(email)}
      />

      <LandingOverlay
        open={landingOpen}
        onEnterDesk={() => {
          setLandingOpen(false);
          setView('desk');
        }}
        onEnterLibrary={() => {
          setLandingOpen(false);
          setView('mindmap');
        }}
        onShowToast={showToast}
      />

      <WeeklyReceiptModal
        open={weeklyReceiptOpen}
        state={{ ...state, events: visibleEvents }}
        onClose={() => setWeeklyReceiptOpen(false)}
        onSaveAsNote={(title, markdown) => {
          const note: NoteItem = {
            id: uid('note'),
            title,
            folderPath: 'Weekly Reviews',
            content: markdown,
            tags: ['weekly-review'],
            updatedAt: new Date().toISOString(),
          };
          handleSaveNote(note);
          setSelectedNoteId(note.id);
          setVaultTab('notes');
          setView('notes');
          showToast(`Saved "${title}" to Vault.`);
        }}
        onShowToast={showToast}
      />

      <TriageStackModal
        open={triageOpen}
        deck={triageDeck}
        onClose={() => setTriageOpen(false)}
        onFinish={() => setState((s) => ({ ...s, lastTriageDate: today }))}
        onAction={handleTriageAction}
      />

      <RehearsalOverlay
        open={rehearsalOpen}
        courses={state.courses}
        onClose={() => setRehearsalOpen(false)}
        onSaveLog={handleSaveRehearsalLog}
      />

      <QuickCaptureModal
        open={quickCaptureOpen}
        onClose={() => setQuickCaptureOpen(false)}
        onSubmit={handleQuickCaptureSubmit}
      />

      {toast && (
        <div className={`toast-bar ${view === 'mindmap' ? 'in-library' : ''}`} role="status" aria-live="polite">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
              style={{
                color: 'var(--accent)',
                fontWeight: 600,
                textDecoration: 'underline',
                textUnderlineOffset: 3,
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </Shell>
  );
};
