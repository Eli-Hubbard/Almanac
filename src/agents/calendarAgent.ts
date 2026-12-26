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
import { escapeRegExp } from '../lib/utils';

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

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

function isValidYmd(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day, 12, 0, 0);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function nextDateForDay(anchor: string, targetDay: number, forceNextWeek = false): string {
  const cur = dayOfWeekFromKey(anchor);
  let delta = targetDay - cur;
  if (delta < 0 || (forceNextWeek && delta === 0)) delta += 7;
  if (forceNextWeek && delta < 7) delta += 7;
  return addDays(anchor, delta);
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function guessCategoryFromText(text: string): EventCategory {
  const t = text.toLowerCase();
  if (/exam|midterm|final|quiz|test/.test(t)) return 'exam';
  if (/club|practice|track|soccer|basketball|robotics|band|choir|debate|rehearsal|volunteer|shift|meeting|gym|workout|lift|run\b/.test(t)) {
    return 'extracurricular';
  }
  if (/free time|rest|downtime|break|walk|movie|hang out|gaming|read for fun|nap|relax|coffee|lunch|dinner|breakfast/.test(t)) {
    return 'free';
  }
  if (/homework|hw\b|study|essay|problem set|pset|lab report|prep|review|read\b|chapter|assignment|paper|project/.test(t)) {
    return 'study';
  }
  if (/lecture|seminar|class|recitation|office hours/.test(t)) return 'class';
  return 'personal';
}

function parseDurationMinutes(raw: string): number | null {
  const lower = raw.toLowerCase();
  if (/\b(?:for\s+)?half\s+an?\s+hour\b/.test(lower)) return 30;
  if (/\b(?:for\s+)?an?\s+hour\s+and\s+a?\s*half\b/.test(lower)) return 90;
  if (/\b(?:for\s+)?a\s+couple\s+(?:of\s+)?hours?\b/.test(lower)) return 120;
  if (/\b(?:for\s+)?an?\s+hour\b/.test(lower)) return 60;

  const hrMin = lower.match(/\b(\d+)\s*(?:h|hr|hrs|hour|hours)\s*(\d+)\s*(?:m|min|mins|minute|minutes)\b/);
  if (hrMin) return parseInt(hrMin[1], 10) * 60 + parseInt(hrMin[2], 10);

  const single = lower.match(/\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/);
  if (single) {
    const val = parseFloat(single[1]);
    return /^h/i.test(single[2]) ? Math.round(val * 60) : Math.round(val);
  }
  return null;
}

function smartMeridiem(hour: number, mer: string | undefined, text: string): number {
  const h = hour;
  if (mer === 'am') return (h % 12) * 60;
  if (mer === 'pm') return ((h % 12) + 12) * 60;
  if (h >= 13 && h <= 23) return h * 60;
  if (h === 12) return /\b(midnight|12\s*am)\b/i.test(text) ? 0 : 12 * 60;
  const wantsMorning = /\b(morning|early|breakfast|wake|sunrise)\b/i.test(text);
  const wantsEvening = /\b(evening|tonight|night|dinner|pm|afternoon|late)\b/i.test(text);
  if (wantsMorning) return h * 60;
  if (wantsEvening) return (h + 12) * 60;
  // Natural daytime heuristic: 1..6 defaults to PM, 7..11 defaults to AM
  return h >= 1 && h <= 6 ? (h + 12) * 60 : h * 60;
}

function extractDates(raw: string, anchorDate: string): { dates: string[]; explicitDate: boolean } {
  const lower = raw.toLowerCase();

  // Explicit ISO date: 2026-12-28
  const iso = raw.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso && isValidYmd(parseInt(iso[1], 10), parseInt(iso[2], 10), parseInt(iso[3], 10))) {
    return { dates: [iso[0]], explicitDate: true };
  }

  // Explicit MM/DD (ignore ratios like "part 3/4", "scored 3/4", and invalid dates like "2/31")
  const slash = raw.match(/\b(1[0-2]|0?[1-9])\/([12]?\d|3[01])(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const before = raw.slice(Math.max(0, (slash.index ?? 0) - 14), slash.index ?? 0);
    const isRatio = /\b(part|chapter|ch|section|sec|problem|prob|score|scored|grade|step|page|pg|pp|vol|ratio)\s*$/i.test(before);
    const baseYear = parseInt(anchorDate.slice(0, 4), 10);
    const mo = parseInt(slash[1], 10);
    const da = parseInt(slash[2], 10);
    const yr = slash[3] ? (slash[3].length === 2 ? 2000 + parseInt(slash[3], 10) : parseInt(slash[3], 10)) : baseYear;
    if (!isRatio && isValidYmd(yr, mo, da)) {
      const candidate = formatYmd(yr, mo, da);
      return { dates: [candidate], explicitDate: true };
    }
  }

  // Explicit Month Day: "Jan 5", "January 5th"
  const mRegex = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i;
  const mHit = raw.match(mRegex);
  if (mHit) {
    const mo = MONTHS[mHit[1].toLowerCase()];
    const da = parseInt(mHit[2], 10);
    const baseYear = parseInt(anchorDate.slice(0, 4), 10);
    if (isValidYmd(baseYear, mo, da)) {
      let candidate = formatYmd(baseYear, mo, da);
      if (diffDays(anchorDate, candidate) < -30) candidate = formatYmd(baseYear + 1, mo, da);
      return { dates: [candidate], explicitDate: true };
    }
  }

  // Relative days
  if (/\b(today|tonight|this (?:morning|afternoon|evening))\b/i.test(lower)) {
    return { dates: [anchorDate], explicitDate: true };
  }
  if (/\b(tomorrow|tmr|tmrw|tomorow|tommorrow)\b/i.test(lower)) {
    return { dates: [addDays(anchorDate, 1)], explicitDate: true };
  }
  if (/\bin\s+(\d+)\s+days?\b/i.test(lower)) {
    const n = parseInt(lower.match(/\bin\s+(\d+)\s+days?\b/i)![1], 10);
    return { dates: [addDays(anchorDate, n)], explicitDate: true };
  }

  // Multi-day shorthand: mwf, tth, weekdays, weekend, daily
  const matchedDays: number[] = [];
  if (/\bmwf\b/i.test(lower)) matchedDays.push(1, 3, 5);
  else if (/\bt\/?th\b|\btth\b/i.test(lower)) matchedDays.push(2, 4);
  else if (/\bweekdays?\b|\bmon(?:day)?s?\s*(?:-|–|through|to)\s*fri(?:day)?s?\b/i.test(lower)) matchedDays.push(1, 2, 3, 4, 5);
  else if (/\bweekends?\b/i.test(lower)) matchedDays.push(6, 0);
  else if (/\b(every\s*day|daily)\b/i.test(lower)) matchedDays.push(0, 1, 2, 3, 4, 5, 6);
  else {
    for (const d of DAY_NAMES) {
      if (d.regex.test(raw)) matchedDays.push(d.day);
    }
  }

  if (matchedDays.length > 0) {
    const forceNext = /\bnext\s+(?:sun|mon|tue|wed|thu|fri|sat)/i.test(lower);
    const unique = [...new Set(matchedDays)].sort();
    return {
      dates: unique.map((wd) => nextDateForDay(anchorDate, wd, forceNext)),
      explicitDate: true,
    };
  }

  return { dates: [anchorDate], explicitDate: false };
}

function extractTimeWindow(
  raw: string,
  prefs?: SchedulePreferences
): { startMin: number; endMin: number; explicitTime: boolean; partOfDay?: 'morning' | 'afternoon' | 'evening' | 'tonight' } | null {
  const lower = raw.toLowerCase();

  // Named range or single: "noon to 1:30", "11-1pm", "2:30 to 4", "14:00-15:30", "4-5:30pm"
  const norm = raw
    .replace(/\bnoon\b|\bmidday\b/gi, '12:00pm')
    .replace(/\bmidnight\b/gi, '12:00am');

  const rangeMatch = norm.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to|until|til)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i
  );
  if (rangeMatch && (rangeMatch[3] || rangeMatch[6] || rangeMatch[2] || rangeMatch[5] || /\b(from|between)\b/i.test(norm))) {
    const sH = parseInt(rangeMatch[1], 10);
    const sM = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : 0;
    const eH = parseInt(rangeMatch[4], 10);
    const eM = rangeMatch[5] ? parseInt(rangeMatch[5], 10) : 0;
    if (sH <= 23 && eH <= 23 && sM <= 59 && eM <= 59) {
      const eMer = rangeMatch[6]?.toLowerCase();
      const sMer = rangeMatch[3]?.toLowerCase() ?? eMer;
      let startMin = smartMeridiem(sH, sMer, norm) + sM;
      let endMin = smartMeridiem(eH, eMer ?? sMer, norm) + eM;
      // Treat "11pm-12am" or "10pm to midnight" as ending at 24:00 (1440)
      if (endMin === 0 && eMer === 'am' && startMin >= 720) {
        endMin = 1440;
      }
      if (endMin <= startMin && !rangeMatch[3] && sMer === 'pm' && sH >= 7 && sH <= 11) {
        startMin = sH * 60 + sM;
      }
      if (endMin <= startMin && sH < 12 && eH <= 12 && !rangeMatch[6]) {
        endMin += 12 * 60;
      }
      if (endMin > startMin && endMin <= 1440) {
        return { startMin, endMin, explicitTime: true };
      }
    }
  }

  // Single explicit time with am/pm OR preceded by "at" / "around" / "@"
  const singleMer = norm.match(/\b(?:at|around|@|by|from)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  const singleAt = !singleMer ? norm.match(/\b(?:at|around|@)\s*(\d{1,2})(?::(\d{2}))?\b/i) : null;
  const single24 = !singleMer && !singleAt ? norm.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/) : null;
  const hit = singleMer ?? singleAt ?? single24;

  if (hit) {
    const h = parseInt(hit[1], 10);
    const m = hit[2] ? parseInt(hit[2], 10) : 0;
    const mer = singleMer ? hit[3].toLowerCase() : undefined;
    if (h <= 23 && m <= 59) {
      const startMin = smartMeridiem(h, mer, norm) + m;
      const dur = parseDurationMinutes(raw) ?? 60;
      return { startMin, endMin: Math.min(1440, startMin + Math.max(15, dur)), explicitTime: true };
    }
  }

  // Contextual meal / part-of-day anchors
  const dur = parseDurationMinutes(raw) ?? 60;
  if (/\bafter\s+lunch\b/.test(lower) && prefs) {
    return { startMin: prefs.lunchEndMin, endMin: Math.min(1440, prefs.lunchEndMin + dur), explicitTime: true };
  }
  if (/\bafter\s+dinner\b/.test(lower) && prefs) {
    return { startMin: prefs.dinnerEndMin, endMin: Math.min(1440, prefs.dinnerEndMin + dur), explicitTime: true };
  }
  if (/\b(?:for\s+)?lunch\b/.test(lower) && prefs) {
    return { startMin: prefs.lunchStartMin, endMin: prefs.lunchEndMin, explicitTime: true };
  }
  if (/\b(?:for\s+)?dinner\b/.test(lower) && prefs) {
    return { startMin: prefs.dinnerStartMin, endMin: prefs.dinnerEndMin, explicitTime: true };
  }
  if (/\bmorning\b/.test(lower)) return { startMin: 540, endMin: Math.min(1440, 540 + dur), explicitTime: false, partOfDay: 'morning' };
  if (/\bafternoon\b/.test(lower)) return { startMin: 840, endMin: Math.min(1440, 840 + dur), explicitTime: false, partOfDay: 'afternoon' };
  if (/\btonight\b/.test(lower)) return { startMin: 1140, endMin: Math.min(1440, 1140 + dur), explicitTime: false, partOfDay: 'tonight' };
  if (/\bevening\b/.test(lower)) return { startMin: 1080, endMin: Math.min(1440, 1080 + dur), explicitTime: false, partOfDay: 'evening' };

  return null;
}

function cleanEventTitle(raw: string): { title: string; location?: string } {
  const locMatch = raw.match(/\b(?:in|at)\s+([A-Z][A-Za-z0-9]*(?:\s+[A-Za-z0-9-]+){0,3})(?=\s|$|,|\.)/);
  const location =
    locMatch &&
    !/^\d/.test(locMatch[1]) &&
    !/^(am|pm|noon|midnight|today|tomorrow|tmr|tmrw|tonight|morning|afternoon|evening|mon|tue|wed|thu|fri|sat|sun)/i.test(locMatch[1])
      ? locMatch[1].trim()
      : undefined;

  let title = raw
    .replace(/^(?:can you|could you|would you|please|hey|yo|timekeeper[,:]?)?\s*/i, '')
    .replace(/^(?:add|schedule|put|block(?:\s+off|\s+out)?|create|book|set up|log|remind me to|make time for|pencil in|fit in|i need to|i have)\s+/i, '')
    .replace(/\b(?:on|to|into)\s+(?:my|the)\s+(?:cal(?:l)?end(?:a|e)r|schedule)\b/gi, '')
    .replace(/\b(?:for\s+)?(?:half\s+an?\s+hour|an?\s+hour\s+and\s+a?\s*half|a\s+couple\s+(?:of\s+)?hours?|an?\s+hour)\b/gi, '')
    .replace(/\b(?:for\s+)?\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/gi, '')
    .replace(/\b(?:from|between|around|at|@|by)\s+(?:noon|midday|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm)?(?:\s*(?:-|–|—|to|until|til)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)\b/gi, '')
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|to|until|til)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, (m) =>
      /(am|pm|:)/i.test(m) ? '' : m
    )
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, '')
    .replace(/\b(?:noon|midday|midnight)\b/gi, '')
    .replace(/\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/g, '')
    .replace(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?\b/gi, '')
    .replace(/\b(this|next|every|on|for|before|after)\s+(today|tonight|tomorrow|tmr|tmrw|tomorow|tommorrow|morning|afternoon|evening|lunch|dinner|week|weekend|weekday|mon(?:day)?s?|tue(?:s|sday)?s?|wed(?:nesday)?s?|thu(?:r|rs|rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)\b/gi, ' ')
    .replace(/\b(today|tonight|tomorrow|tmr|tmrw|tomorow|tommorrow|weekdays?|weekends?|daily|mwf|tth|t\/th|morning|afternoon|evening|every)\b/gi, ' ')
    .replace(/\b(mon(?:day)?s?|tue(?:s|sday)?s?|wed(?:nesday)?s?|thu(?:r|rs|rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)\b/gi, ' ')
    .replace(location ? new RegExp(`\\b(at|in)\\s+${escapeRegExp(location)}`, 'i') : /$^/, '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:and|on|for|at|from|to|the|my|in)\s+/i, '')
    .replace(/\s+(?:and|on|for|at|from|to|the|my|in)$/i, '')
    .replace(/^[,.\-–:;\s]+|[,.\-–:;\s]+$/g, '')
    .trim();

  if (!title) title = 'Scheduled Block';
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return { title, location };
}

function findBestGapForPartOfDay(
  events: CalendarEvent[],
  dateKey: string,
  prefs: SchedulePreferences,
  durMin: number,
  part?: 'morning' | 'afternoon' | 'evening' | 'tonight'
): TimeGap | null {
  const gaps = findOpenGaps(events, dateKey, prefs, {
    respectCurrentTime: dateKey === todayKey(),
    minGapMin: Math.min(30, durMin),
  });
  if (gaps.length === 0) return null;

  const fits = gaps.filter((g) => g.durationMin >= durMin);
  const pool = fits.length > 0 ? fits : gaps;

  if (part === 'morning') return pool.find((g) => g.startMin < 720) ?? pool[0];
  if (part === 'afternoon') return pool.find((g) => g.endMin > 720 && g.startMin < 1020) ?? pool[0];
  if (part === 'evening' || part === 'tonight') return [...pool].reverse().find((g) => g.endMin >= 1020) ?? pool[pool.length - 1];
  return pool[0];
}

export function parseNaturalEvent(
  input: string,
  courses: Course[],
  events: CalendarEvent[],
  anchorDate = todayKey(),
  prefs?: SchedulePreferences,
  tasks: TaskItem[] = []
): ProposedBlock[] {
  const raw = input.trim();
  if (!raw) return [];

  const { dates, explicitDate } = extractDates(raw, anchorDate);
  const timeWin = extractTimeWindow(raw, prefs);
  const hasSchedulingVerb = /\b(add|schedule|put|block|book|create|set up|log|remind|pencil|fit|do|need to|have)\b/i.test(raw);

  // If neither time nor scheduling verb nor explicit date, don't force-parse a question
  if (!timeWin && !hasSchedulingVerb) return [];
  if (!timeWin && !explicitDate && /\?$/.test(raw)) return [];

  const { title: rawTitle, location } = cleanEventTitle(raw);

  // Match an existing pending task if the user says e.g. "schedule my problem set tomorrow"
  const lowerTitle = rawTitle.toLowerCase();
  const matchedTask = tasks.find((t) => {
    if (t.status === 'done') return false;
    const tl = t.title.toLowerCase();
    return (lowerTitle.length >= 4 && tl.includes(lowerTitle)) || tl.split(/\s+/).filter((w) => w.length >= 4 && lowerTitle.includes(w)).length >= 2;
  });

  const title = rawTitle === 'Scheduled Block' && matchedTask ? matchedTask.title : rawTitle;
  const duration = parseDurationMinutes(raw) ?? matchedTask?.estMinutes ?? 60;

  const course = courses.find((c) => {
    const code = c.code.toLowerCase();
    const dept = code.split(' ')[0];
    return raw.toLowerCase().includes(code) || (dept.length >= 2 && new RegExp(`(^|[^a-z0-9])${escapeRegExp(dept)}([^a-z0-9]|$)`, 'i').test(raw));
  }) ?? (matchedTask?.courseId ? courses.find((c) => c.id === matchedTask.courseId) : undefined);

  const category = guessCategoryFromText(raw);

  return dates.map((d) => {
    let startMin: number;
    let endMin: number;
    let reason: string;

    if (timeWin && timeWin.explicitTime) {
      startMin = timeWin.startMin;
      endMin = timeWin.endMin;
      const conflicts = findConflicts(events, { date: d, startMin, endMin });
      reason =
        conflicts.length > 0
          ? `Overlaps with "${conflicts[0].title}" (${formatMin(conflicts[0].startMin)}–${formatMin(conflicts[0].endMin)}).`
          : `${weekdayShort(dayOfWeekFromKey(d))} slot is clear.`;
    } else if (prefs) {
      const gap = findBestGapForPartOfDay(events, d, prefs, duration, timeWin?.partOfDay);
      if (gap) {
        startMin = timeWin?.partOfDay === 'tonight' && gap.endMin - duration >= Math.max(gap.startMin, 1080)
          ? gap.endMin - duration
          : gap.startMin;
        endMin = Math.min(gap.endMin, startMin + Math.min(duration, gap.durationMin));
        reason = timeWin?.partOfDay
          ? `Best open ${timeWin.partOfDay} slot on ${formatDateShort(d)}.`
          : `No time specified — placed in first open ${formatDuration(endMin - startMin)} gap.`;
      } else {
        startMin = timeWin?.startMin ?? 960;
        endMin = Math.min(1440, startMin + duration);
        reason = `No open gap found — defaulted to ${formatMin(startMin)}.`;
      }
    } else {
      startMin = timeWin?.startMin ?? 960;
      endMin = Math.min(1440, startMin + duration);
      reason = `Suggested ${formatMin(startMin)}–${formatMin(endMin)} slot.`;
    }

    return {
      id: uid('prop'),
      title,
      date: d,
      startMin,
      endMin,
      category,
      courseId: course?.id,
      location,
      reason,
      taskId: matchedTask?.id,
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

  if (options?.includeMealBlocks) {
    const isToday = targetDate === todayKey();
    const curMin = nowMinutes();
    const tryMeal = (title: string, win: { startMin: number; endMin: number } | null | undefined) => {
      if (!win || win.endMin <= win.startMin) return;
      if (isToday && win.endMin <= curMin) return;
      if (findConflicts(tempEvents, { date: targetDate, startMin: win.startMin, endMin: win.endMin }).length > 0) return;
      const mealBlock: ProposedBlock = {
        id: uid('prop'),
        title,
        date: targetDate,
        startMin: win.startMin,
        endMin: win.endMin,
        category: 'free',
        reason: 'Reserved meal break.',
      };
      proposals.push(mealBlock);
      tempEvents.push({
        id: mealBlock.id,
        title: mealBlock.title,
        date: targetDate,
        startMin: mealBlock.startMin,
        endMin: mealBlock.endMin,
        category: 'free',
      });
    };
    tryMeal('Lunch', options.lunchWindow);
    tryMeal('Dinner', options.dinnerWindow);
  }

  const gaps = findOpenGaps(tempEvents, targetDate, effectivePrefs, {
    respectCurrentTime: targetDate === todayKey(),
    minGapMin: 30,
  });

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
  const { dates } = extractDates(input, anchorDate);
  const targetDate = dates[0] ?? anchorDate;

  // 1) Open/free gap questions
  if (/(where|when|how much).*(free|open|time|gap)|what.*free|open today|free tomorrow/i.test(q) && !/add|put|block|book|protect|reserve|plan|fit|schedule/i.test(q)) {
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

  // 2) Day-planning request ("plan my day", "fit my homework", "protect 2 hours free tonight")
  const wantsFullPlan = /\b(plan\s+(my\s+)?(day|today|tomorrow|week|homework|evening)|rebalance|fit\s+all|protect\s+\d|reserve\s+\d)\b/i.test(q);
  if (wantsFullPlan) {
    const hourMatch = q.match(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)/);
    const freeMin =
      hourMatch && /free|rest|downtime|break/i.test(q)
        ? Math.round(parseFloat(hourMatch[1]) * 60)
        : state.schedulePrefs.dailyFreeTargetMin;

    const courseMatch = state.courses.find((c) => {
      const dept = c.code.toLowerCase().split(' ')[0];
      return q.includes(c.code.toLowerCase()) || (dept.length >= 2 && new RegExp(`(^|[^a-z0-9])${escapeRegExp(dept)}([^a-z0-9]|$)`, 'i').test(q));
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
      text: `Draft plan for ${formatDateShort(targetDate)} (lunch ${lunchLbl}, dinner ${dinnerLbl}):\n\n${summaryLines.join('\n')}`,
      proposedBlocks: proposals,
    };
  }

  // 3) Natural-language event / task scheduling (handles missing time or missing am/pm gracefully!)
  const parsedEvents = parseNaturalEvent(input, state.courses, state.events, anchorDate, state.schedulePrefs, state.tasks);
  if (parsedEvents.length > 0) {
    const lines = parsedEvents.map(
      (b) => `• ${formatDateShort(b.date)} · ${formatMin(b.startMin)}–${formatMin(b.endMin)} — ${b.title}${b.location ? ` (${b.location})` : ''}\n  ${b.reason}`
    );
    return {
      text: `Ready to add ${parsedEvents.length} block${parsedEvents.length === 1 ? '' : 's'} to your calendar:\n\n${lines.join('\n')}`,
      proposedBlocks: parsedEvents,
    };
  }

  // 4) Default helpful briefing of the day
  const todays = eventsOnDate(state.events, targetDate);
  const open = totalOpenMinutes(state.events, targetDate, state.schedulePrefs, targetDate === todayKey());
  return {
    text: `${formatDateShort(targetDate)} has ${todays.length} scheduled item${todays.length === 1 ? '' : 's'} and about ${formatDuration(open)} open.\n\nTry anything natural, like:\n• "gym tomorrow at 5"\n• "add calc study for 2 hours tonight"\n• "dentist jan 5 at 2:30"\n• "plan my day"`,
  };
}

// Structured Gemini calendar scheduling when an API key is configured
export async function optionalGeminiCalendarAction(
  apiKey: string,
  model: string,
  userPrompt: string,
  state: AlmanacState,
  anchorDate = todayKey()
): Promise<{ text: string; proposedBlocks?: ProposedBlock[] } | null> {
  if (!apiKey?.trim()) return null;
  const upcoming = state.events
    .filter((e) => diffDays(anchorDate, e.date) >= 0 && diffDays(anchorDate, e.date) <= 7)
    .slice(0, 30)
    .map((e) => `${e.date} ${formatMin(e.startMin)}-${formatMin(e.endMin)} ${e.title}`)
    .join('\n');
  const openTasks = state.tasks
    .filter((t) => t.status !== 'done')
    .slice(0, 12)
    .map((t) => `${t.title} (${t.estMinutes}m, due ${t.dueDate ?? 'none'})`)
    .join('\n');

  const systemPrompt = `You are Timekeeper, a calm student scheduling assistant. Today is ${anchorDate} (${weekdayShort(dayOfWeekFromKey(anchorDate))}).
Return ONLY valid JSON with shape:
{"reply":"concise message","blocks":[{"title":"string","date":"YYYY-MM-DD","startMin":540,"endMin":600,"category":"class|extracurricular|study|free|exam|personal","location":"","reason":"short reason"}]}
Use minutes from midnight for startMin/endMin (e.g. 9:00 AM = 540, 2:30 PM = 870). If the user is only asking a question, return "blocks": [].`;

  const prompt = `Upcoming events:\n${upcoming || '(none)'}\n\nOpen tasks:\n${openTasks || '(none)'}\n\nUser request: ${userPrompt}`;

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 15000);
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model || 'gemini-2.0-flash'
    )}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 700,
          responseMimeType: 'application/json',
        },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== 'string' || !rawText.trim()) return null;
    const parsed = JSON.parse(rawText) as {
      reply?: string;
      blocks?: Array<{
        title?: string;
        date?: string;
        startMin?: number;
        endMin?: number;
        category?: EventCategory;
        location?: string;
        reason?: string;
      }>;
    };
    const blocks: ProposedBlock[] = (parsed.blocks ?? [])
      .filter((b) => {
        if (!b.title || !b.date || typeof b.startMin !== 'number' || typeof b.endMin !== 'number' || b.endMin <= b.startMin) return false;
        const m = b.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return false;
        return isValidYmd(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
      })
      .map((b) => ({
        id: uid('prop'),
        title: b.title!,
        date: b.date!,
        startMin: Math.max(0, Math.min(1410, Math.round(b.startMin!))),
        endMin: Math.max(15, Math.min(1440, Math.round(b.endMin!))),
        category: (['class', 'extracurricular', 'study', 'free', 'exam', 'personal'] as EventCategory[]).includes(b.category!)
          ? b.category!
          : 'personal',
        location: b.location || undefined,
        reason: b.reason || 'Suggested by Timekeeper.',
      }));
    return {
      text: parsed.reply?.trim() || (blocks.length > 0 ? `Ready to add ${blocks.length} block(s):` : 'Done.'),
      proposedBlocks: blocks.length > 0 ? blocks : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
