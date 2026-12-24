import React, { useCallback, useEffect, useState } from 'react';
import {
  AgentId,
  AgentMessage,
  AlmanacState,
  CalendarEvent,
  CalendarFeed,
  ClassFile,
  EmailMessage,
  FileKind,
  NoteItem,
  ProposedBlock,
  TaskItem,
  TaskPriority,
  ViewId,
} from './types';
import { buildSeedState } from './data/seedData';
import {
  clearState,
  deleteFileBlob,
  getFileBlob,
  loadState,
  putFileBlob,
  saveState,
} from './lib/storage';
import { formatDuration, formatMin, todayKey, uid } from './lib/date';
import { fetchIcsFeedText, importEventsFromIcs, parseIcsFeed, triggerBlobDownload, triggerTextDownload } from './lib/ics';
import { sendLocalNotification } from './lib/notifications';
import {
  analyzeEmail,
  analyzeInbox,
  answerInboxQuery,
  optionalGeminiText,
} from './agents/inboxAgent';
import {
  answerCalendarQuery,
  planSingleTask,
  totalOpenMinutes,
} from './agents/calendarAgent';
import {
  createTaskFromSuggestion,
  extractTasksFromNote,
  extractTasksFromText,
  parseNaturalTask,
} from './agents/courseAgent';
import { Shell } from './components/Shell';
import { DeskView } from './components/DeskView';
import { CalendarView } from './components/CalendarView';
import { InboxView } from './components/InboxView';
import { TasksView } from './components/TasksView';
import { NotesView } from './components/NotesView';
import { FilesView } from './components/FilesView';
import { AgentDrawer } from './components/AgentDrawer';
import { CommandPalette } from './components/CommandPalette';
import { EventModal } from './components/EventModal';
import { PlanDayModal } from './components/PlanDayModal';
import { SettingsModal } from './components/SettingsModal';

export const App: React.FC = () => {
  const [state, setState] = useState<AlmanacState>(() => {
    const saved = loadState();
    if (!saved) return buildSeedState();
    const seedNotes = buildSeedState().notes;
    const upgradedNotes = saved.notes.map((n) => {
      if (n.id === 'n_1' && n.content.includes('∮_C F · dr')) {
        const fresh = seedNotes.find((sn) => sn.id === 'n_1');
        return fresh ? { ...n, content: fresh.content } : n;
      }
      return n;
    });
    return { ...saved, notes: upgradedNotes, emails: analyzeInbox(saved.emails, saved.courses) };
  });
  const [view, setView] = useState<ViewId>('desk');
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [activeAgent, setActiveAgent] = useState<AgentId>('inbox');
  const [agentBusy, setAgentBusy] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'appearance' | 'calendars'>('appearance');
  const [syncingFeedIds, setSyncingFeedIds] = useState<Set<string>>(() => new Set());
  const [planDayDate, setPlanDayDate] = useState<string | null>(null);
  const [completingIds, setCompletingIds] = useState<Set<string>>(() => new Set());
  const [eventModal, setEventModal] = useState<Partial<CalendarEvent> | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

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

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolvedTheme === 'dark' ? '#131210' : '#F9F8F6');
  }, [resolvedTheme]);

  const handleToggleTheme = () => {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    setState((s) => ({ ...s, agentSettings: { ...s.agentSettings, theme: next } }));
  };

  // Persist every state change
  useEffect(() => {
    saveState(state);
  }, [state]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4600);
    return () => clearTimeout(t);
  }, [toast]);

  const showToast = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
  }, []);

  const today = todayKey();
  const replyEmails = state.emails.filter((e) => !e.done && e.needsReply);
  const openTasksCount = state.tasks.filter((t) => t.status !== 'done').length;
  const doneTasksCount = state.tasks.filter((t) => t.status === 'done').length;
  const todayEventsCount = state.events.filter((e) => e.date === today).length;
  const openFreeMin = totalOpenMinutes(state.events, today, state.schedulePrefs, true);

  // Top alert strip for unanswered emails
  const urgentAlertKey = `reply_${replyEmails.map((e) => e.id).sort().join('_')}`;
  const showAlertStrip =
    replyEmails.length > 0 &&
    !state.dismissedAlerts.includes(urgentAlertKey) &&
    view !== 'inbox';

  // --- Email Handlers ---
  const handleMarkEmailDone = (id: string) => {
    const prev = state.emails;
    setState((s) => ({
      ...s,
      emails: s.emails.map((e) =>
        e.id === id ? { ...e, done: true, unread: false, needsReply: false, bucket: 'done' } : e
      ),
    }));
    showToast('Email marked done.', () => setState((s) => ({ ...s, emails: prev })));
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

  const handleSendReply = (id: string, body: string) => {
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
      state.courses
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
    setState((s) => ({ ...s, emails: analyzeInbox(s.emails, s.courses) }));
    const needs = state.emails.filter((e) => !e.done && e.needsReply).length;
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
        tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, status: 'todo' } : t)),
      }));
      return;
    }
    if (completingIds.has(taskId)) return;
    setCompletingIds((prev) => new Set(prev).add(taskId));
    setTimeout(() => {
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, status: 'done' } : t)),
      }));
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
      showToast(`Completed "${task.title}".`, () =>
        setState((s) => ({
          ...s,
          tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, status: task.status } : t)),
        }))
      );
    }, 580);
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

  // --- Calendar Handlers ---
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
    showToast(isEdit ? 'Event updated.' : `Added ${newEvents.length} calendar block${newEvents.length === 1 ? '' : 's'}.`);
  };

  const handleMoveEvent = (eventId: string, newDate: string, newStartMin: number) => {
    setState((s) => ({
      ...s,
      events: s.events.map((e) => {
        if (e.id !== eventId) return e;
        const dur = Math.max(30, e.endMin - e.startMin);
        return {
          ...e,
          date: newDate,
          startMin: newStartMin,
          endMin: Math.min(1440, newStartMin + dur),
        };
      }),
    }));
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

  const handleApplyProposedBlocks = (blocks: ProposedBlock[], msgId?: string) => {
    const prevEvents = state.events;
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
    setState((s) => ({
      ...s,
      events: [...s.events, ...added],
      agentMessages: msgId
        ? s.agentMessages.map((m) => (m.id === msgId ? { ...m, applied: true } : m))
        : s.agentMessages,
    }));
    showToast(`Applied ${added.length} block${added.length === 1 ? '' : 's'} to calendar.`, () =>
      setState((s) => ({ ...s, events: prevEvents }))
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
        const { events: parsedEvents, canvasTasks } = parseIcsFeed(text, {
          feed,
          courses: state.courses,
        });
        setState((s) => {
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

  const handleAddFeed = async (draft: Omit<CalendarFeed, 'id'>) => {
    const newFeed: CalendarFeed = { ...draft, id: uid('feed') };
    setState((s) => ({
      ...s,
      calendarFeeds: [...(s.calendarFeeds ?? []), newFeed],
    }));
    await syncFeed(newFeed, false);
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
    setState((s) => ({
      ...s,
      calendarFeeds: (s.calendarFeeds ?? []).filter((f) => f.id !== feedId),
      events: s.events.filter((ev) => ev.feedId !== feedId),
    }));
    showToast('Removed calendar feed and its synced events.');
  };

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

  // --- Notes & Files Handlers ---
  const handleSaveNote = (note: NoteItem) => {
    setState((s) => {
      const exists = s.notes.some((n) => n.id === note.id);
      return {
        ...s,
        notes: exists ? s.notes.map((n) => (n.id === note.id ? note : n)) : [note, ...s.notes],
      };
    });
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

  const handleUploadFile = async (file: File, courseId?: string, kind: FileKind = 'handout') => {
    const id = uid('file');
    await putFileBlob(id, file);
    const meta: ClassFile = {
      id,
      name: file.name,
      courseId,
      kind,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      uploadedAt: new Date().toISOString(),
      hasBlob: true,
    };
    setState((s) => ({ ...s, files: [meta, ...s.files] }));
    showToast(`Saved "${file.name}" offline.`);
  };

  const handleDownloadFile = async (file: ClassFile) => {
    if (file.hasBlob) {
      const blob = await getFileBlob(file.id);
      if (blob) {
        triggerBlobDownload(file.name, blob);
        return;
      }
    }
    triggerTextDownload(file.name, file.generatedContent ?? file.note ?? file.name, file.mimeType || 'text/plain');
  };

  const handleDeleteFile = async (id: string) => {
    await deleteFileBlob(id);
    setState((s) => ({ ...s, files: s.files.filter((f) => f.id !== id) }));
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
      const local = answerCalendarQuery(userText, state, today);
      let text = local.text;
      if (apiKey.trim() && (!local.proposedBlocks || local.proposedBlocks.length === 0)) {
        const agenda = state.events
          .filter((e) => e.date === today)
          .map((e) => `${formatMin(e.startMin)}-${formatMin(e.endMin)} ${e.title}`)
          .join('\n');
        const live = await optionalGeminiText(
          apiKey,
          state.agentSettings.aiModel,
          'You are Timekeeper, a calm school scheduling assistant. Be concise and concrete.',
          `Today (${today}) events:\n${agenda}\nOpen minutes: ${openFreeMin}\n\nRequest: ${userText}`
        );
        if (live) text = live;
      }
      replyMsg = {
        id: uid('msg'),
        agent: 'calendar',
        role: 'agent',
        text,
        timestamp: new Date().toISOString(),
        proposedBlocks: local.proposedBlocks,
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
            : 'Paste one or more assignment lines with optional dates and durations.',
        timestamp: new Date().toISOString(),
        suggestedTasks: extracted.length > 0 ? extracted : undefined,
      };
    }

    setState((s) => ({ ...s, agentMessages: [...s.agentMessages, replyMsg!] }));
    setAgentBusy(false);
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

  return (
    <Shell
      view={view}
      onChangeView={setView}
      termLabel={state.agentSettings.termLabel}
      replyNeededCount={replyEmails.length}
      openTasksCount={openTasksCount}
      doneTasksCount={doneTasksCount}
      totalTasksCount={state.tasks.length}
      todayEventsCount={todayEventsCount}
      filesCount={state.files.length}
      notesCount={state.notes.length}
      openFreeLabel={formatDuration(openFreeMin)}
      events={state.events}
      theme={themePref}
      resolvedTheme={resolvedTheme}
      onToggleTheme={handleToggleTheme}
      onOpenAgent={(agent) => openAgentWithPrompt(agent)}
      onOpenPalette={() => setPaletteOpen(true)}
      onOpenSettings={() => {
        setSettingsInitialTab('appearance');
        setSettingsOpen(true);
      }}
    >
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
          events={state.events}
          emails={state.emails}
          tasks={state.tasks}
          notes={state.notes}
          files={state.files}
          prefs={state.schedulePrefs}
          completingIds={completingIds}
          onNavigate={setView}
          onOpenEmail={(id) => {
            setSelectedEmailId(id);
            setView('inbox');
          }}
          onArchiveEmail={handleMarkEmailDone}
          onToggleTask={handleToggleTask}
          onQuickAddTask={(text) => handleQuickAddTask(text)}
          onScheduleTask={handleScheduleTask}
          onOpenEventModal={(preset) => setEventModal(preset ?? { date: today })}
          onOpenNote={(id) => {
            setSelectedNoteId(id);
            setView('notes');
          }}
          onDownloadFile={handleDownloadFile}
          onOpenAgent={openAgentWithPrompt}
          onOpenPlanDay={(dk) => setPlanDayDate(dk ?? today)}
        />
      )}

      {view === 'calendar' && (
        <CalendarView
          courses={state.courses}
          events={state.events}
          tasks={state.tasks}
          prefs={state.schedulePrefs}
          onCreateEvent={(preset) => setEventModal(preset)}
          onEditEvent={(ev) => setEventModal(ev)}
          onMoveEvent={handleMoveEvent}
          onDropTask={handleDropTask}
          onImportIcs={handleImportIcs}
          onRunCalendarAgent={(prompt) => openAgentWithPrompt('calendar', prompt)}
          onOpenPlanDay={(dk) => setPlanDayDate(dk)}
          onOpenCalendarSettings={() => {
            setSettingsInitialTab('calendars');
            setSettingsOpen(true);
          }}
          feedCount={(state.calendarFeeds ?? []).filter((f) => f.enabled).length}
          isSyncingFeeds={syncingFeedIds.size > 0}
          onSyncAllFeeds={() => void handleSyncAllFeeds()}
        />
      )}

      {view === 'inbox' && (
        <InboxView
          studentName={state.agentSettings.studentName}
          courses={state.courses}
          emails={state.emails}
          selectedEmailId={selectedEmailId}
          onSelectEmail={setSelectedEmailId}
          onMarkDone={handleMarkEmailDone}
          onSnooze={handleSnoozeEmail}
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
          onQuickAdd={handleQuickAddTask}
          onBulkAdd={(items) => {
            setState((s) => ({ ...s, tasks: [...items, ...s.tasks] }));
            showToast(`Added ${items.length} tasks from syllabus.`);
          }}
          onUpdateTask={(updated) =>
            setState((s) => ({
              ...s,
              tasks: s.tasks.map((t) => (t.id === updated.id ? updated : t)),
            }))
          }
          onToggleTask={handleToggleTask}
          onDeleteTask={(id) => {
            setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
            showToast('Task deleted.');
          }}
          onScheduleTask={handleScheduleTask}
        />
      )}

      {view === 'notes' && (
        <NotesView
          courses={state.courses}
          notes={state.notes}
          selectedNoteId={selectedNoteId}
          onSelectNote={setSelectedNoteId}
          onSaveNote={handleSaveNote}
          onDeleteNote={(id) => {
            setState((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id) }));
            setSelectedNoteId(null);
            showToast('Note deleted.');
          }}
          onExtractTasks={handleExtractNoteTasks}
        />
      )}

      {view === 'files' && (
        <FilesView
          courses={state.courses}
          files={state.files}
          onUploadFile={handleUploadFile}
          onDownloadFile={handleDownloadFile}
          onTogglePin={(id) =>
            setState((s) => ({
              ...s,
              files: s.files.map((f) => (f.id === id ? { ...f, pinned: !f.pinned } : f)),
            }))
          }
          onDeleteFile={handleDeleteFile}
        />
      )}

      <AgentDrawer
        open={agentOpen}
        activeAgent={activeAgent}
        onSelectAgent={setActiveAgent}
        onClose={() => setAgentOpen(false)}
        messages={state.agentMessages}
        busy={agentBusy}
        hasLiveKey={!!state.agentSettings.aiApiKey.trim()}
        onSendMessage={sendAgentMessage}
        onApplyBlocks={(msgId, blocks) => handleApplyProposedBlocks(blocks, msgId)}
        onAddSuggestedTasks={handleAddSuggestedTasks}
        onOpenEmail={(id) => {
          setSelectedEmailId(id);
          setView('inbox');
        }}
        onOpenPlanDay={() => setPlanDayDate(today)}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        emails={state.emails}
        tasks={state.tasks}
        events={state.events}
        notes={state.notes}
        files={state.files}
        onNavigate={setView}
        onOpenEmail={(id) => {
          setSelectedEmailId(id);
          setView('inbox');
        }}
        onOpenNote={(id) => {
          setSelectedNoteId(id);
          setView('notes');
        }}
        onDownloadFile={handleDownloadFile}
        onQuickAddTask={(text) => handleQuickAddTask(text)}
        onRunAgent={openAgentWithPrompt}
        onOpenPlanDay={() => setPlanDayDate(today)}
        onToggleTheme={handleToggleTheme}
        resolvedTheme={resolvedTheme}
      />

      <PlanDayModal
        key={planDayDate ?? 'plan-closed'}
        open={planDayDate !== null}
        initialDate={planDayDate ?? today}
        prefs={state.schedulePrefs}
        events={state.events}
        tasks={state.tasks}
        onClose={() => setPlanDayDate(null)}
        onSaveMealPrefs={(partial) =>
          setState((s) => ({ ...s, schedulePrefs: { ...s.schedulePrefs, ...partial } }))
        }
        onApplyPlan={(blocks) => handleApplyProposedBlocks(blocks)}
      />

      <EventModal
        key={eventModal ? `${eventModal.id ?? 'new'}_${eventModal.date}_${eventModal.startMin}` : 'event-closed'}
        initial={eventModal}
        courses={state.courses}
        events={state.events}
        onClose={() => setEventModal(null)}
        onSave={handleSaveEvents}
        onDelete={(id) => {
          setState((s) => ({ ...s, events: s.events.filter((e) => e.id !== id) }));
          showToast('Event deleted.');
        }}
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
        onSyncFeed={handleSyncFeedById}
        onSyncAllFeeds={handleSyncAllFeeds}
        onToggleFeed={handleToggleFeed}
        onDeleteFeed={handleDeleteFeed}
        syncingFeedIds={syncingFeedIds}
        onImportBackup={(next) => {
          setState(next);
          showToast('Backup restored.');
        }}
        onResetDemo={() => {
          clearState();
          setState(buildSeedState());
          setSelectedEmailId(null);
          setSelectedNoteId(null);
          showToast('Reset to sample semester data.');
        }}
      />

      {toast && (
        <div className="toast-bar" role="status" aria-live="polite">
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
