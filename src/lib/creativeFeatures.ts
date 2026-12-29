import {
  AlmanacState,
  CalendarEvent,
  EmailMessage,
  SchedulePreferences,
  StudyAtmosphere,
  TaskEnergy,
  TaskItem,
} from '../types';
import { findOpenGaps } from '../agents/calendarAgent';
import { addDays, diffDays, getWeekKeys, todayKey } from './date';

// ---------------------------------------------------------------------------
// #1 Ghost Time-Blocks ("What Could Fit")
// ---------------------------------------------------------------------------
export interface GhostBlock {
  id: string;
  taskId: string;
  title: string;
  courseId?: string;
  date: string;
  startMin: number;
  endMin: number;
  estMinutes: number;
  reason: string;
}

export function computeGhostBlocks(
  events: CalendarEvent[],
  tasks: TaskItem[],
  dateKeys: string[],
  prefs: SchedulePreferences,
  energyMode: 'normal' | 'fried' | 'locked_in' = 'normal'
): GhostBlock[] {
  const scheduledTaskIds = new Set(tasks.filter((t) => t.scheduledEventId).map((t) => t.id));
  const today = todayKey();
  const candidates = tasks
    .filter((t) => t.status !== 'done' && !scheduledTaskIds.has(t.id))
    .sort((a, b) => {
      // Energy mode nudges priority cleanly
      const eScore = (t: TaskItem) => {
        if (energyMode === 'fried') return t.energy === 'light' || t.energy === 'errand' ? -10 : 10;
        if (energyMode === 'locked_in') return t.energy === 'deep' ? -10 : 4;
        return 0;
      };
      const dueA = a.dueDate ? diffDays(today, a.dueDate) : 99;
      const dueB = b.dueDate ? diffDays(today, b.dueDate) : 99;
      const prio = (t: TaskItem) => (t.priority === 'high' ? -3 : t.priority === 'low' ? 2 : 0);
      return dueA + prio(a) + eScore(a) - (dueB + prio(b) + eScore(b));
    });

  if (candidates.length === 0) return [];
  const used = new Set<string>();
  const ghosts: GhostBlock[] = [];

  for (const dk of dateKeys) {
    if (diffDays(today, dk) < 0) continue;
    const gaps = findOpenGaps(events, dk, prefs, { minGapMin: 30 });
    for (const gap of gaps) {
      if (ghosts.length >= 12) return ghosts;
      const gapDur = gap.endMin - gap.startMin;
      const isLate = gap.startMin >= 18 * 60 + 30;
      const pick = candidates.find((t) => {
        if (used.has(t.id)) return false;
        if (energyMode === 'fried' && isLate && t.energy === 'deep') return false;
        return Math.min(90, Math.max(30, t.estMinutes)) <= gapDur;
      }) ?? candidates.find((t) => !used.has(t.id) && gapDur >= 30);

      if (!pick) continue;
      used.add(pick.id);
      const dur = Math.min(gapDur, Math.min(90, Math.max(30, pick.estMinutes)));
      const dueDelta = pick.dueDate ? diffDays(today, pick.dueDate) : null;
      const reason =
        dueDelta !== null && dueDelta < 0
          ? 'Overdue'
          : dueDelta === 0
            ? 'Due today'
            : dueDelta === 1
              ? 'Due tomorrow'
              : pick.energy === 'deep'
                ? 'Deep focus'
                : `${dur}m fits`;
      ghosts.push({
        id: `ghost_${dk}_${gap.startMin}_${pick.id}`,
        taskId: pick.id,
        title: pick.title,
        courseId: pick.courseId,
        date: dk,
        startMin: gap.startMin,
        endMin: gap.startMin + dur,
        estMinutes: dur,
        reason,
      });
    }
  }
  return ghosts;
}

// ---------------------------------------------------------------------------
// #7 Energy-Matched Day Re-shuffler
// ---------------------------------------------------------------------------
export interface ReshuffleSuggestion {
  eventId: string;
  title: string;
  fromStartMin: number;
  fromEndMin: number;
  toStartMin: number;
  toEndMin: number;
  toDate: string;
  reason: string;
}

export function inferTaskEnergy(task: TaskItem | undefined, title: string): TaskEnergy {
  if (task?.energy) return task.energy;
  if (/email|reply|errand|laundry|grocery|submit|upload|print|form|quiz check/i.test(title)) return 'errand';
  if (/read|review|flashcard|notes|skim|outline|summary/i.test(title)) return 'light';
  return 'deep';
}

export function computeEnergyReshuffle(
  events: CalendarEvent[],
  tasks: TaskItem[],
  dateKey: string,
  mode: 'fried' | 'locked_in',
  prefs: SchedulePreferences
): ReshuffleSuggestion[] {
  const dayStudy = events.filter(
    (e) => e.date === dateKey && !e.googleEventId && !e.feedId && (e.category === 'study' || e.source === 'manual' || e.source === 'agent')
  );
  if (dayStudy.length === 0) return [];
  const taskByEv = new Map(tasks.filter((t) => t.scheduledEventId).map((t) => [t.scheduledEventId!, t]));
  const suggestions: ReshuffleSuggestion[] = [];

  if (mode === 'fried') {
    // Move heavy deep-work blocks scheduled after 17:00 to tomorrow morning's first open slot
    const heavyLate = dayStudy.filter(
      (e) => e.startMin >= 17 * 60 && inferTaskEnergy(taskByEv.get(e.id), e.title) === 'deep'
    );
    const tomorrow = addDays(dateKey, 1);
    let gaps = findOpenGaps(events, tomorrow, prefs, { minGapMin: 30 });
    for (const ev of heavyLate) {
      const dur = Math.max(30, ev.endMin - ev.startMin);
      const slot = gaps.find((g) => g.endMin - g.startMin >= dur);
      if (!slot) continue;
      suggestions.push({
        eventId: ev.id,
        title: ev.title,
        fromStartMin: ev.startMin,
        fromEndMin: ev.endMin,
        toStartMin: slot.startMin,
        toEndMin: slot.startMin + dur,
        toDate: tomorrow,
        reason: 'Heavy block shifted to tomorrow morning',
      });
      gaps = gaps
        .map((g) =>
          g === slot
            ? { ...g, startMin: slot.startMin + dur, durationMin: g.endMin - (slot.startMin + dur) }
            : g
        )
        .filter((g) => g.endMin - g.startMin >= 30);
    }
  } else {
    // Locked in: pull deep blocks into the earliest open focus window today
    const heavyLate = dayStudy
      .filter((e) => e.startMin >= 14 * 60 && inferTaskEnergy(taskByEv.get(e.id), e.title) === 'deep')
      .sort((a, b) => b.startMin - a.startMin);
    const gaps = findOpenGaps(events, dateKey, prefs, { minGapMin: 30 }).filter((g) => g.startMin < 16 * 60);
    for (const ev of heavyLate) {
      const dur = Math.max(30, ev.endMin - ev.startMin);
      const slot = gaps.find((g) => g.endMin - g.startMin >= dur && g.startMin < ev.startMin);
      if (!slot) continue;
      suggestions.push({
        eventId: ev.id,
        title: ev.title,
        fromStartMin: ev.startMin,
        fromEndMin: ev.endMin,
        toStartMin: slot.startMin,
        toEndMin: slot.startMin + dur,
        toDate: dateKey,
        reason: 'Pulled earlier into peak focus window',
      });
      break;
    }
  }
  return suggestions;
}

// ---------------------------------------------------------------------------
// #3 "Triage Stack" Morning Ritual
// ---------------------------------------------------------------------------
export interface TriageCard {
  id: string;
  kind: 'task' | 'email' | 'event';
  title: string;
  subtitle: string;
  badge: string;
  refId: string;
}

export function buildTriageDeck(state: AlmanacState, today: string): TriageCard[] {
  const cards: TriageCard[] = [];
  const courseById = new Map(state.courses.map((c) => [c.id, c.code]));

  // Overdue or due-today tasks (max 4)
  const urgentTasks = state.tasks
    .filter((t) => t.status !== 'done' && t.dueDate && diffDays(today, t.dueDate) <= 0)
    .sort((a, b) => diffDays(today, a.dueDate!) - diffDays(today, b.dueDate!))
    .slice(0, 4);

  for (const t of urgentTasks) {
    const delta = diffDays(today, t.dueDate!);
    const course = t.courseId ? courseById.get(t.courseId) : 'Personal';
    cards.push({
      id: `tri_t_${t.id}`,
      kind: 'task',
      title: t.title,
      subtitle: `${course} · ${t.estMinutes}m estimate`,
      badge: delta < 0 ? `${Math.abs(delta)}d overdue` : 'Due today',
      refId: t.id,
    });
  }

  // Needs-reply emails (max 2)
  const urgentEmails: EmailMessage[] = state.emails
    .filter((e) => !e.done && e.needsReply)
    .slice(0, 2);
  for (const em of urgentEmails) {
    cards.push({
      id: `tri_e_${em.id}`,
      kind: 'email',
      title: em.subject,
      subtitle: `From ${em.from}`,
      badge: 'Needs reply',
      refId: em.id,
    });
  }

  // Today's key upcoming event (max 2)
  const keyEvents = state.events
    .filter((ev) => ev.date === today && (ev.category === 'exam' || ev.category === 'class' || ev.category === 'personal'))
    .sort((a, b) => a.startMin - b.startMin)
    .slice(0, 2);
  for (const ev of keyEvents) {
    cards.push({
      id: `tri_ev_${ev.id}`,
      kind: 'event',
      title: ev.title,
      subtitle: `${ev.location || ev.category}`,
      badge: ev.category === 'exam' ? 'Exam' : 'Today',
      refId: ev.id,
    });
  }

  return cards.slice(0, 8);
}

// ---------------------------------------------------------------------------
// #8 End-of-Week Receipt
// ---------------------------------------------------------------------------
export interface WeeklyReceipt {
  weekStart: string;
  weekEnd: string;
  focusMinutes: number;
  cardsReviewed: number;
  tasksCompleted: number;
  emailsCleared: number;
  rehearsalsTaken: number;
  busiestCourse: string;
  streakDays: number;
  tip: string;
}

export function buildWeeklyReceipt(state: AlmanacState, anchorDate?: string): WeeklyReceipt {
  const weekKeys = getWeekKeys(anchorDate ?? todayKey());
  const weekSet = new Set(weekKeys);
  const logs = state.study?.logs ?? [];
  const weekLogs = logs.filter((l) => weekSet.has(l.date));
  const focusMinutes = weekLogs.reduce((s, l) => s + l.minutes, 0);
  const cardsReviewed = weekLogs.reduce((s, l) => s + l.cardsReviewed, 0);

  const tasksCompleted = state.tasks.filter(
    (t) => t.status === 'done' && (!t.completedAt || weekSet.has(t.completedAt.slice(0, 10)))
  ).length;
  const emailsCleared = state.emails.filter((e) => e.done).length;
  const rehearsalsTaken = (state.rehearsalLogs ?? []).filter((r) => weekSet.has(r.date)).length;

  const courseCounts = new Map<string, number>();
  for (const ev of state.events) {
    if (weekSet.has(ev.date) && ev.courseId) {
      courseCounts.set(ev.courseId, (courseCounts.get(ev.courseId) ?? 0) + (ev.endMin - ev.startMin));
    }
  }
  for (const t of state.tasks) {
    if (t.status === 'done' && t.courseId) {
      courseCounts.set(t.courseId, (courseCounts.get(t.courseId) ?? 0) + t.estMinutes);
    }
  }
  let busiestCourse = 'Balanced';
  let bestMin = 0;
  for (const [cid, mins] of courseCounts) {
    if (mins > bestMin) {
      bestMin = mins;
      busiestCourse = state.courses.find((c) => c.id === cid)?.code ?? 'General';
    }
  }

  // Consecutive logged days ending today (or yesterday)
  const loggedDates = new Set(logs.filter((l) => l.minutes > 0 || l.cardsReviewed > 0).map((l) => l.date));
  let streakDays = 0;
  let cursor = todayKey();
  if (!loggedDates.has(cursor)) cursor = addDays(cursor, -1);
  while (loggedDates.has(cursor)) {
    streakDays++;
    cursor = addDays(cursor, -1);
    if (streakDays > 365) break;
  }

  const overdueCount = state.tasks.filter((t) => t.status !== 'done' && t.dueDate && diffDays(todayKey(), t.dueDate) < 0).length;
  const tip =
    overdueCount > 0
      ? `Start Monday with the Triage Stack to clear ${overdueCount} overdue item${overdueCount === 1 ? '' : 's'}.`
      : cardsReviewed < 20
        ? 'Try one 10-minute Card Stacks sprint each morning to keep recall warm.'
        : 'Strong pacing — protect two uninterrupted morning deep-focus blocks next week.';

  return {
    weekStart: weekKeys[0],
    weekEnd: weekKeys[weekKeys.length - 1],
    focusMinutes,
    cardsReviewed,
    tasksCompleted,
    emailsCleared,
    rehearsalsTaken,
    busiestCourse,
    streakDays,
    tip,
  };
}

export function receiptToMarkdown(r: WeeklyReceipt): string {
  const hrs = (r.focusMinutes / 60).toFixed(1);
  return [
    `# Weekly Receipt · ${r.weekStart} → ${r.weekEnd}`,
    '',
    `- **Focus logged:** ${r.focusMinutes}m (${hrs}h)`,
    `- **Cards reviewed:** ${r.cardsReviewed}`,
    `- **Tasks completed:** ${r.tasksCompleted}`,
    `- **Emails cleared:** ${r.emailsCleared}`,
    `- **Exam rehearsals:** ${r.rehearsalsTaken}`,
    `- **Busiest course:** ${r.busiestCourse}`,
    `- **Current streak:** ${r.streakDays} day${r.streakDays === 1 ? '' : 's'}`,
    '',
    `> [!TIP] Next week`,
    `> ${r.tip}`,
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// #2 Study Weather & Atmosphere
// ---------------------------------------------------------------------------
export function resolveAtmosphere(pref: StudyAtmosphere = 'auto', hour = new Date().getHours()): Exclude<StudyAtmosphere, 'auto'> {
  if (pref !== 'auto') return pref;
  if (hour >= 17 && hour <= 20) return 'golden';
  if (hour >= 21 || hour <= 5) return 'night';
  return 'clear';
}

export async function fetchLocalAtmosphere(): Promise<Exclude<StudyAtmosphere, 'auto'> | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
  const coords = await new Promise<GeolocationCoordinates | null>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos.coords),
      () => resolve(null),
      { timeout: 5000, maximumAge: 600000 }
    );
  });
  if (!coords) return null;
  try {
    const r = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${coords.latitude.toFixed(2)}&longitude=${coords.longitude.toFixed(2)}&current=weather_code,is_day`
    );
    if (!r.ok) return null;
    const data = (await r.json()) as { current?: { weather_code?: number; is_day?: number } };
    const code = data.current?.weather_code ?? 0;
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 99)) return 'rain';
    if (data.current?.is_day === 0) return 'night';
    const hour = new Date().getHours();
    if (hour >= 17 && hour <= 20) return 'golden';
    return 'clear';
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// #9 Quiet Room Codes (local multi-tab BroadcastChannel sync)
// ---------------------------------------------------------------------------
const ROOM_PREFIXES = ['LAMP', 'ARCH', 'FOLIO', 'INK', 'QUIET', 'DESK'];

export function generateRoomCode(): string {
  const prefix = ROOM_PREFIXES[Math.floor(Math.random() * ROOM_PREFIXES.length)];
  const num = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${num}`;
}

export interface QuietRoomPeer {
  id: string;
  name: string;
  seat: number;
  goal: string;
  updatedAt: number;
}

export function openQuietRoomChannel(roomCode: string, onPeers: (peers: QuietRoomPeer[]) => void) {
  if (typeof BroadcastChannel === 'undefined') {
    return { broadcast: () => undefined, close: () => undefined };
  }
  const ch = new BroadcastChannel(`almanac-room-${roomCode.toUpperCase()}`);
  const peers = new Map<string, QuietRoomPeer>();

  const prune = () => {
    const cutoff = Date.now() - 15000;
    for (const [id, p] of peers) {
      if (p.updatedAt < cutoff) peers.delete(id);
    }
    onPeers(Array.from(peers.values()));
  };

  ch.onmessage = (ev: MessageEvent<{ type: 'heartbeat' | 'leave'; peer: QuietRoomPeer }>) => {
    if (!ev.data?.peer?.id) return;
    if (ev.data.type === 'leave') peers.delete(ev.data.peer.id);
    else peers.set(ev.data.peer.id, { ...ev.data.peer, updatedAt: Date.now() });
    prune();
  };

  return {
    broadcast: (peer: QuietRoomPeer, type: 'heartbeat' | 'leave' = 'heartbeat') => {
      ch.postMessage({ type, peer: { ...peer, updatedAt: Date.now() } });
    },
    close: () => ch.close(),
  };
}
