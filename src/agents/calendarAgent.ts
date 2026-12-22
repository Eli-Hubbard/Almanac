import {
  AlmanacState,
  CalendarEvent,
  Course,
  EventCategory,
  ProposedBlock,
  SchedulePreferences,
  TaskItem,
} from '../types';
import {
  addDays,
  dayOfWeekFromKey,
  diffDays,
  formatDateShort,
  formatDuration,
  formatMin,
  nowMinutes,
  todayKey,
  uid,
  weekdayShort,
} from '../lib/date';

export interface TimeGap {
  date: string;
  startMin: number;
  endMin: number;
  durationMin: number;
}

export function eventsOnDate(events: CalendarEvent[], dateKey: string): CalendarEvent[] {
  return events
    .filter((e) => e.date === dateKey)
    .sort((a, b) => a.startMin - b.startMin);
}

export function findConflicts(
  events: CalendarEvent[],
  candidate: { date: string; startMin: number; endMin: number; excludeId?: string }
): CalendarEvent[] {
  return events.filter(
    (e) =>
      e.id !== candidate.excludeId &&
      e.date === candidate.date &&
      candidate.startMin < e.endMin &&
      candidate.endMin > e.startMin
  );
}

export function findOpenGaps(
  events: CalendarEvent[],
  dateKey: string,
  prefs: SchedulePreferences,
  options?: { respectCurrentTime?: boolean; minGapMin?: number; includeMealsAsBusy?: boolean }
): TimeGap[] {
  const minGap = options?.minGapMin ?? 25;
  const isToday = dateKey === todayKey();
  const windowStart =
    options?.respectCurrentTime && isToday
      ? Math.max(prefs.dayStartMin, Math.ceil((nowMinutes() + 10) / 15) * 15)
      : prefs.dayStartMin;
  const windowEnd = prefs.dayEndMin;

  if (windowStart >= windowEnd) return [];

  const busy: Array<{ startMin: number; endMin: number }> = eventsOnDate(events, dateKey).map((e) => ({
    startMin: Math.max(windowStart, e.startMin - prefs.bufferMin),
    endMin: Math.min(windowEnd, e.endMin + prefs.bufferMin),
  }));

  if (options?.includeMealsAsBusy !== false) {
    if (prefs.lunchEndMin > windowStart && prefs.lunchStartMin < windowEnd) {
      busy.push({ startMin: prefs.lunchStartMin, endMin: prefs.lunchEndMin });
    }
    if (prefs.dinnerEndMin > windowStart && prefs.dinnerStartMin < windowEnd) {
      busy.push({ startMin: prefs.dinnerStartMin, endMin: prefs.dinnerEndMin });
    }
  }

  // Merge overlapping busy windows
  busy.sort((a, b) => a.startMin - b.startMin);
  const merged: Array<{ startMin: number; endMin: number }> = [];
  for (const b of busy) {
    if (b.endMin <= windowStart || b.startMin >= windowEnd) continue;
    const last = merged[merged.length - 1];
    if (last && b.startMin <= last.endMin) {
      last.endMin = Math.max(last.endMin, b.endMin);
    } else {
      merged.push({ ...b });
    }
  }

  const gaps: TimeGap[] = [];
  let cursor = windowStart;
  for (const b of merged) {
    if (b.startMin - cursor >= minGap) {
      gaps.push({
        date: dateKey,
        startMin: cursor,
        endMin: b.startMin,
        durationMin: b.startMin - cursor,
      });
    }
    cursor = Math.max(cursor, b.endMin);
  }
  if (windowEnd - cursor >= minGap) {
    gaps.push({
      date: dateKey,
      startMin: cursor,
      endMin: windowEnd,
      durationMin: windowEnd - cursor,
    });
  }

  return gaps;
}

export function totalOpenMinutes(
  events: CalendarEvent[],
  dateKey: string,
  prefs: SchedulePreferences,
  respectCurrentTime = true
): number {
  return findOpenGaps(events, dateKey, prefs, { respectCurrentTime, minGapMin: 20 }).reduce(
    (sum, g) => sum + g.durationMin,
    0
  );
}

const DAY_NAMES: Array<{ regex: RegExp; day: number }> = [
  { regex: /\bsun(day)?s?\b/i, day: 0 },
  { regex: /\bmon(day)?s?\b/i, day: 1 },
  { regex: /\btue(s|sday)?s?\b/i, day: 2 },
  { regex: /\bwed(nesday)?s?\b/i, day: 3 },
  { regex: /\bthu(r|rs|rsday)?s?\b/i, day: 4 },
  { regex: /\bfri(day)?s?\b/i, day: 5 },
  { regex: /\bsat(urday)?s?\b/i, day: 6 },
];

function nextDateForDay(anchor: string, targetDay: number): string {
  const cur = dayOfWeekFromKey(anchor);
  let delta = targetDay - cur;
  if (delta < 0) delta += 7;
  return addDays(anchor, delta);
}

function guessCategoryFromText(text: string): EventCategory {
  const t = text.toLowerCase();
  if (/exam|midterm|final|quiz|test/.test(t)) return 'exam';
  if (/club|practice|track|soccer|basketball|robotics|band|choir|debate|rehearsal|volunteer|shift|meeting|gym/.test(t)) {
    return 'extracurricular';
  }
  if (/free time|rest|downtime|break|walk|movie|hang out|gaming|read for fun|nap|relax/.test(t)) return 'free';
  if (/homework|study|essay|problem set|lab report|prep|review/.test(t)) return 'study';
  if (/lecture|seminar|class|recitation|calc|bio|hist|lit|eng|cs\s?\d|chem|phys/.test(t)) return 'class';
  return 'personal';
}

export function parseNaturalEvent(
  input: string,
  courses: Course[],
  events: CalendarEvent[],
  anchorDate = todayKey()
): ProposedBlock[] {
  const raw = input.trim();
  if (!raw) return [];

  // Extract time range: "4:00 to 5:30 pm", "4-5:30pm", "16:00-17:30", or single "at 7pm for 90m"
  let startMin: number | null = null;
  let endMin: number | null = null;

  const rangeMatch = raw.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i
  );
  if (rangeMatch) {
    const sH = parseInt(rangeMatch[1], 10);
    const sM = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : 0;
    const eH = parseInt(rangeMatch[4], 10);
    const eM = rangeMatch[5] ? parseInt(rangeMatch[5], 10) : 0;
    const eMer = rangeMatch[6].toLowerCase();
    const sMer = (rangeMatch[3] || eMer).toLowerCase();
    const toM = (h: number, m: number, mer: string) => (h % 12) * 60 + (mer === 'pm' ? 720 : 0) + m;
    startMin = toM(sH, sM, sMer);
    endMin = toM(eH, eM, eMer);
    // handle e.g. "11 to 1pm" -> 11am to 1pm
    if (endMin <= startMin && !rangeMatch[3] && sMer === 'pm') {
      startMin = toM(sH, sM, 'am');
    }
  } else {
    const single = raw.match(/\b(?:at|from)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (single) {
      let hh = parseInt(single[1], 10) % 12;
      const mm = single[2] ? parseInt(single[2], 10) : 0;
      if (single[3].toLowerCase() === 'pm') hh += 12;
      startMin = hh * 60 + mm;
      const durMinMatch = raw.match(/\bfor\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins)\b/i);
      let dur = 60;
      if (durMinMatch) {
        const val = parseFloat(durMinMatch[1]);
        dur = /^h/i.test(durMinMatch[2]) ? Math.round(val * 60) : Math.round(val);
      }
      endMin = Math.min(1440, startMin + dur);
    }
  }

  if (startMin === null || endMin === null || endMin <= startMin) {
    return [];
  }

  // Extract location ("at Eng Hall 104", "in Room 208")
  const locMatch = raw.match(/\b(?:at|in)\s+([A-Z][A-Za-z0-9]*(?:\s+[A-Za-z0-9-]+){0,3})(?=\s|$|,|\.)/);
  const location =
    locMatch && !/^\d/.test(locMatch[1]) && !/^(am|pm|today|tomorrow|tonight|mon|tue|wed|thu|fri|sat|sun)/i.test(locMatch[1])
      ? locMatch[1].trim()
      : undefined;

  // Determine target date(s)
  const matchedDays: number[] = [];
  if (/\bmon(?:day)?s?\s*(?:-|–|through|to)\s*fri(?:day)?s?\b/i.test(raw) || /\bweekdays?\b/i.test(raw)) {
    matchedDays.push(1, 2, 3, 4, 5);
  } else if (/\bmon(?:day)?s?\s*(?:-|–|through|to)\s*thu(?:r|rs|rsday)?s?\b/i.test(raw)) {
    matchedDays.push(1, 2, 3, 4);
  } else {
    for (const d of DAY_NAMES) {
      if (d.regex.test(raw)) matchedDays.push(d.day);
    }
  }

  const dates: string[] = [];
  if (/\btoday\b|\btonight\b/i.test(raw)) {
    dates.push(anchorDate);
  } else if (/\btomorrow\b/i.test(raw)) {
    dates.push(addDays(anchorDate, 1));
  } else if (matchedDays.length > 0) {
    const unique = [...new Set(matchedDays)].sort();
    for (const wd of unique) {
      dates.push(nextDateForDay(anchorDate, wd));
    }
  } else {
    dates.push(anchorDate);
  }

  // Build clean title
  let title = raw
    .replace(/^(add|schedule|put|block|create|book|set up|log)\s+/i, '')
    .replace(/\b(on|every|for|from|at|in)\s+(\d{1,2}(?::\d{2})?\s*(am|pm)?.*$)/i, '')
    .replace(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi, '')
    .replace(/\b(today|tonight|tomorrow|weekdays?|every|and)\b/gi, ' ')
    .replace(/\b(mon(?:day)?s?|tue(?:s|sday)?s?|wed(?:nesday)?s?|thu(?:r|rs|rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)\b/gi, ' ')
    .replace(/\bfor\s+\d+(?:\.\d+)?\s*(h|hr|hrs|hour|hours|m|min|mins)\b/gi, ' ')
    .replace(location ? new RegExp(`\\b(at|in)\\s+${location.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') : /$^/, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,.\-–\s]+|[,.\-–\s]+$/g, '')
    .trim();

  if (!title) title = 'Scheduled Block';
  title = title.charAt(0).toUpperCase() + title.slice(1);

  const course = courses.find((c) => {
    const code = c.code.toLowerCase();
    const dept = code.split(' ')[0];
    return raw.toLowerCase().includes(code) || new RegExp(`\\b${dept}\\b`, 'i').test(raw);
  });

  const category = guessCategoryFromText(raw);

  return dates.map((d) => {
    const conflicts = findConflicts(events, { date: d, startMin: startMin!, endMin: endMin! });
    const reason =
      conflicts.length > 0
        ? `Overlaps with "${conflicts[0].title}" (${formatMin(conflicts[0].startMin)}–${formatMin(conflicts[0].endMin)}).`
        : `${weekdayShort(dayOfWeekFromKey(d))} slot is clear.`;
    return {
      id: uid('prop'),
      title,
      date: d,
      startMin: startMin!,
      endMin: endMin!,
      category,
      courseId: course?.id,
      location,
      reason,
    };
  });
}

export function planStudyAndFreeTime(
  tasks: TaskItem[],
  events: CalendarEvent[],
  targetDate: string,
  prefs: SchedulePreferences,
  options?: {
    reserveFreeMin?: number;
    maxStudyBlocks?: number;
    preferCourseId?: string;
    lunchWindow?: { startMin: number; endMin: number } | null;
    dinnerWindow?: { startMin: number; endMin: number } | null;
    includeMealBlocks?: boolean;
  }
): ProposedBlock[] {
  const proposals: ProposedBlock[] = [];
  const effectivePrefs: SchedulePreferences = {
    ...prefs,
    lunchStartMin: options?.lunchWindow ? options.lunchWindow.startMin : options?.lunchWindow === null ? 0 : prefs.lunchStartMin,
    lunchEndMin: options?.lunchWindow ? options.lunchWindow.endMin : options?.lunchWindow === null ? 0 : prefs.lunchEndMin,
    dinnerStartMin: options?.dinnerWindow ? options.dinnerWindow.startMin : options?.dinnerWindow === null ? 0 : prefs.dinnerStartMin,
    dinnerEndMin: options?.dinnerWindow ? options.dinnerWindow.endMin : options?.dinnerWindow === null ? 0 : prefs.dinnerEndMin,
  };
  const tempEvents: CalendarEvent[] = [...events];
  const freeTarget = options?.reserveFreeMin ?? effectivePrefs.dailyFreeTargetMin;
  const maxBlocks = options?.maxStudyBlocks ?? 4;

  // Optionally place explicit visible lunch/dinner markers when the user chose meal times
  if (options?.includeMealBlocks) {
    if (options.lunchWindow && options.lunchWindow.endMin > options.lunchWindow.startMin) {
      const lunchBlock: ProposedBlock = {
        id: uid('prop'),
        title: 'Lunch',
        date: targetDate,
        startMin: options.lunchWindow.startMin,
        endMin: options.lunchWindow.endMin,
        category: 'free',
        reason: 'Reserved meal break.',
      };
      proposals.push(lunchBlock);
      tempEvents.push({
        id: lunchBlock.id,
        title: lunchBlock.title,
        date: targetDate,
        startMin: lunchBlock.startMin,
        endMin: lunchBlock.endMin,
        category: 'free',
      });
    }
    if (options.dinnerWindow && options.dinnerWindow.endMin > options.dinnerWindow.startMin) {
      const dinnerBlock: ProposedBlock = {
        id: uid('prop'),
        title: 'Dinner',
        date: targetDate,
        startMin: options.dinnerWindow.startMin,
        endMin: options.dinnerWindow.endMin,
        category: 'free',
        reason: 'Reserved meal break.',
      };
      proposals.push(dinnerBlock);
      tempEvents.push({
        id: dinnerBlock.id,
        title: dinnerBlock.title,
        date: targetDate,
        startMin: dinnerBlock.startMin,
        endMin: dinnerBlock.endMin,
        category: 'free',
      });
    }
  }

  // Candidate open gaps
  const gaps = findOpenGaps(tempEvents, targetDate, effectivePrefs, {
    respectCurrentTime: targetDate === todayKey(),
    minGapMin: 30,
  });

  // 1) Reserve evening free time first if requested/configured and gap exists after 6:30 PM
  if (freeTarget > 0) {
    const eveningGap = [...gaps]
      .reverse()
      .find((g) => g.endMin >= 1110 && g.durationMin >= Math.min(freeTarget, 60));
    if (eveningGap) {
      const dur = Math.min(freeTarget, eveningGap.durationMin);
      const startMin = eveningGap.endMin - dur;
      const endMin = eveningGap.endMin;
      const freeBlock: ProposedBlock = {
        id: uid('prop'),
        title: 'Free time · Unscheduled',
        date: targetDate,
        startMin,
        endMin,
        category: 'free',
        reason: `Protects ${formatDuration(dur)} of downtime tonight.`,
      };
      proposals.push(freeBlock);
      tempEvents.push({
        id: freeBlock.id,
        title: freeBlock.title,
        date: freeBlock.date,
        startMin,
        endMin,
        category: 'free',
      });
    }
  }

  // 2) Rank pending tasks by urgency: overdue > due today/soon > high priority > course match
  const candidates = tasks
    .filter((t) => t.status !== 'done')
    .map((t) => {
      let score = 0;
      if (t.dueDate) {
        const d = diffDays(targetDate, t.dueDate);
        if (d < 0) score += 120;
        else if (d === 0) score += 95;
        else if (d === 1) score += 72;
        else if (d <= 3) score += 45;
        else if (d <= 7) score += 20;
      }
      if (t.priority === 'high') score += 35;
      else if (t.priority === 'normal') score += 12;
      if (options?.preferCourseId && t.courseId === options.preferCourseId) score += 50;
      if (t.scheduledEventId) score -= 25;
      return { task: t, score };
    })
    .sort((a, b) => b.score - a.score);

  let placed = 0;
  for (const { task } of candidates) {
    if (placed >= maxBlocks) break;
    const openGaps = findOpenGaps(tempEvents, targetDate, effectivePrefs, {
      respectCurrentTime: targetDate === todayKey(),
      minGapMin: 30,
    });
    const wanted = Math.min(effectivePrefs.maxBlockMin, Math.max(30, task.estMinutes));
    const slot = openGaps.find((g) => g.durationMin >= wanted) || openGaps.find((g) => g.durationMin >= 30);
    if (!slot) break;

    const dur = Math.min(wanted, slot.durationMin);
    const startMin = slot.startMin;
    const endMin = startMin + dur;
    const dueLabel = task.dueDate ? `due ${formatDateShort(task.dueDate)}` : 'open deadline';
    const prop: ProposedBlock = {
      id: uid('prop'),
      title: task.title,
      date: targetDate,
      startMin,
      endMin,
      category: 'study',
      courseId: task.courseId,
      reason: `Fits ${formatDuration(dur)} gap (${dueLabel}, ${task.priority} priority).`,
      taskId: task.id,
    };
    proposals.push(prop);
    tempEvents.push({
      id: prop.id,
      title: prop.title,
      date: prop.date,
      startMin,
      endMin,
      category: 'study',
      courseId: task.courseId,
    });
    placed++;
  }

  return proposals.sort((a, b) => a.startMin - b.startMin);
}

export function planSingleTask(
  task: TaskItem,
  events: CalendarEvent[],
  prefs: SchedulePreferences,
  startDate = todayKey()
): ProposedBlock | null {
  for (let offset = 0; offset < 5; offset++) {
    const d = addDays(startDate, offset);
    const gaps = findOpenGaps(events, d, prefs, {
      respectCurrentTime: d === todayKey(),
      minGapMin: 30,
    });
    const wanted = Math.min(prefs.maxBlockMin, Math.max(30, task.estMinutes));
    const match = gaps.find((g) => g.durationMin >= wanted) || gaps.find((g) => g.durationMin >= 30);
    if (match) {
      const dur = Math.min(wanted, match.durationMin);
      return {
        id: uid('prop'),
        title: task.title,
        date: d,
        startMin: match.startMin,
        endMin: match.startMin + dur,
        category: 'study',
        courseId: task.courseId,
        reason: `First clear ${formatDuration(dur)} slot with ${prefs.bufferMin}m buffers.`,
        taskId: task.id,
      };
    }
  }
  return null;
}

export function answerCalendarQuery(
  input: string,
  state: AlmanacState,
  anchorDate = todayKey()
): { text: string; proposedBlocks?: ProposedBlock[] } {
  const q = input.toLowerCase();
  const isTomorrow = /\btomorrow\b/.test(q);
  const targetDate = isTomorrow ? addDays(anchorDate, 1) : anchorDate;

  // 1) Check if asking about open/free slots
  if (/(where|when|how much).*(free|open|time|gap)|free time tomorrow|open today/i.test(q) && !/protect|reserve|schedule|plan|fit|add/i.test(q)) {
    const gaps = findOpenGaps(state.events, targetDate, state.schedulePrefs, {
      respectCurrentTime: targetDate === todayKey(),
      minGapMin: 25,
    });
    if (gaps.length === 0) {
      return {
        text: `No open blocks of 25m+ left on ${formatDateShort(targetDate)}. Consider shortening or moving a study block.`,
      };
    }
    const total = gaps.reduce((s, g) => s + g.durationMin, 0);
    const list = gaps
      .map((g) => `• ${formatMin(g.startMin)} – ${formatMin(g.endMin)} (${formatDuration(g.durationMin)})`)
      .join('\n');
    return {
      text: `${formatDuration(total)} open on ${formatDateShort(targetDate)}:\n\n${list}`,
    };
  }

  // 2) Check if user wants to schedule / add a specific event with time
  const parsedEvents = parseNaturalEvent(input, state.courses, state.events, anchorDate);
  if (parsedEvents.length > 0) {
    const lines = parsedEvents.map(
      (b) => `• ${formatDateShort(b.date)} · ${formatMin(b.startMin)}–${formatMin(b.endMin)} — ${b.title}${b.location ? ` (${b.location})` : ''}\n  ${b.reason}`
    );
    return {
      text: `Ready to add ${parsedEvents.length} block${parsedEvents.length === 1 ? '' : 's'} to your calendar:\n\n${lines.join('\n')}`,
      proposedBlocks: parsedEvents,
    };
  }

  // 3) Check if user wants to plan homework + free time
  if (/plan|fit|homework|study|rebalance|schedule my|work out time|free time|protect|downtime|evening/i.test(q)) {
    const hourMatch = q.match(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)/);
    const freeMin = hourMatch && /free|rest|downtime|break/i.test(q)
      ? Math.round(parseFloat(hourMatch[1]) * 60)
      : state.schedulePrefs.dailyFreeTargetMin;

    const courseMatch = state.courses.find((c) => {
      const dept = c.code.toLowerCase().split(' ')[0];
      return q.includes(c.code.toLowerCase()) || new RegExp(`\\b${dept}\\b`, 'i').test(q);
    });

    const proposals = planStudyAndFreeTime(
      state.tasks,
      state.events,
      targetDate,
      state.schedulePrefs,
      { reserveFreeMin: freeMin, preferCourseId: courseMatch?.id, maxStudyBlocks: 4 }
    );

    if (proposals.length === 0) {
      return {
        text: `Your ${formatDateShort(targetDate)} schedule has no remaining gaps large enough to fit homework right now. Try tomorrow or widen your day window in Settings.`,
      };
    }

    const lunchLbl = `${formatMin(state.schedulePrefs.lunchStartMin)}–${formatMin(state.schedulePrefs.lunchEndMin)}`;
    const dinnerLbl = `${formatMin(state.schedulePrefs.dinnerStartMin)}–${formatMin(state.schedulePrefs.dinnerEndMin)}`;
    const summaryLines = proposals.map(
      (p) => `• ${formatMin(p.startMin)}–${formatMin(p.endMin)} — ${p.title}${p.category === 'free' ? ' [PROTECTED]' : ''}\n  ${p.reason}`
    );
    return {
      text: `Before locking this in, when would you like lunch and dinner on ${formatDateShort(targetDate)}? (Using saved defaults: lunch ${lunchLbl}, dinner ${dinnerLbl}.)\n\nDraft plan:\n\n${summaryLines.join('\n')}`,
      proposedBlocks: proposals,
    };
  }

  // 4) Default helpful briefing of the day
  const todays = eventsOnDate(state.events, targetDate);
  const open = totalOpenMinutes(state.events, targetDate, state.schedulePrefs, targetDate === todayKey());
  return {
    text: `${formatDateShort(targetDate)} has ${todays.length} scheduled item${todays.length === 1 ? '' : 's'} and about ${formatDuration(open)} open.\n\nTry saying:\n• "Add robotics club Tue and Thu 4:00 to 5:30 PM at Eng Hall 104"\n• "Plan my homework today and protect 2 hours free tonight"\n• "Where am I free tomorrow?"`,
  };
}
