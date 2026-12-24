import { CalendarEvent, CalendarFeed, CalendarFeedKind, Course, TaskItem } from '../types';
import { addDays, dayOfWeekFromKey, pad2, parseDateKey, todayKey, uid } from './date';

function icsEscape(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function icsUnescape(str: string): string {
  return str
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function formatIcsDateTime(dateKey: string, min: number): string {
  const d = parseDateKey(dateKey);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(h)}${pad2(m)}00`;
}

export function exportEventsToIcs(events: CalendarEvent[], calName = 'Almanac Student Desk'): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Almanac//Student Desk//EN',
    `X-WR-CALNAME:${icsEscape(calName)}`,
    'CALSCALE:GREGORIAN',
  ];

  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';

  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@almanac.local`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${formatIcsDateTime(ev.date, ev.startMin)}`);
    lines.push(`DTEND:${formatIcsDateTime(ev.date, Math.max(ev.startMin + 15, ev.endMin))}`);
    lines.push(`SUMMARY:${icsEscape(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
    if (ev.notes) lines.push(`DESCRIPTION:${icsEscape(ev.notes)}`);
    lines.push(`CATEGORIES:${ev.category.toUpperCase()}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

interface ParsedDt {
  date: string;
  min: number;
  allDay: boolean;
}

function parseIcsDateTime(raw: string, params = ''): ParsedDt | null {
  const cleaned = raw.trim();
  const isDateParam = /VALUE=DATE\b/i.test(params);
  const dateOnly = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly || isDateParam) {
    const m = dateOnly ?? cleaned.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!m) return null;
    return { date: `${m[1]}-${m[2]}-${m[3]}`, min: 540, allDay: true };
  }
  const dtMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!dtMatch) return null;
  const [, y, mo, d, h, mi, , isUtc] = dtMatch;
  if (isUtc) {
    const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi));
    return {
      date: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
      min: dt.getHours() * 60 + dt.getMinutes(),
      allDay: false,
    };
  }
  return {
    date: `${y}-${mo}-${d}`,
    min: +h * 60 + +mi,
    allDay: false,
  };
}

function guessCategory(title: string, feedKind?: CalendarFeedKind): CalendarEvent['category'] {
  const t = title.toLowerCase();
  if (/exam|midterm|final|quiz|test/.test(t)) return 'exam';
  if (/club|practice|track|soccer|band|choir|debate|robotics|rehearsal|volunteer|meeting/.test(t)) {
    return 'extracurricular';
  }
  if (/study|homework|assignment|essay|problem set|lab report|reading|paper|due/.test(t)) return 'study';
  if (/free|break|rest|dinner|lunch/.test(t)) return 'free';
  if (feedKind === 'canvas') return 'study';
  if (/lecture|seminar|lab|class|recitation|calc|hist|bio|eng|chem|cs\s?\d|phys/.test(t)) return 'class';
  return 'personal';
}

const BYDAY_TO_NUM: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function expandWeeklyRrule(
  startDate: string,
  rrule: string,
  windowStart: string,
  windowEnd: string
): string[] {
  const parts = Object.fromEntries(
    rrule.split(';').map((seg) => {
      const [k, v] = seg.split('=');
      return [k.toUpperCase(), v || ''];
    })
  );
  if (parts.FREQ !== 'WEEKLY') return [startDate];

  const interval = Math.max(1, parseInt(parts.INTERVAL || '1', 10) || 1);
  const count = parts.COUNT ? parseInt(parts.COUNT, 10) : Infinity;
  let until = windowEnd;
  if (parts.UNTIL) {
    const parsedUntil = parseIcsDateTime(parts.UNTIL);
    if (parsedUntil && parsedUntil.date < until) until = parsedUntil.date;
  }

  const byDays = parts.BYDAY
    ? parts.BYDAY.split(',')
        .map((d) => BYDAY_TO_NUM[d.replace(/[^A-Z]/gi, '').toUpperCase()])
        .filter((n) => n !== undefined)
    : [dayOfWeekFromKey(startDate)];

  if (byDays.length === 0) return [startDate];

  const out: string[] = [];
  let emitted = 0;
  let cursor = startDate;
  // Walk week-by-week starting from startDate's week (max ~120 weeks safety bound)
  for (let w = 0; w < 120; w++) {
    for (let dOffset = 0; dOffset < 7; dOffset++) {
      const candidate = addDays(cursor, dOffset);
      if (candidate < startDate) continue;
      if (candidate > until || candidate > windowEnd) return out;
      if (byDays.includes(dayOfWeekFromKey(candidate))) {
        emitted++;
        if (candidate >= windowStart) out.push(candidate);
        if (emitted >= count) return out;
      }
    }
    cursor = addDays(cursor, 7 * interval);
    if (cursor > until || cursor > windowEnd) break;
  }

  return out;
}

function matchCourseFromTitle(title: string, courses: Course[]): Course | undefined {
  const lower = title.toLowerCase();
  return courses.find((c) => {
    const code = c.code.toLowerCase();
    const compact = code.replace(/\s+/g, '');
    return lower.includes(code) || lower.includes(compact);
  });
}

function cleanCanvasTitle(rawTitle: string): { cleanTitle: string; courseHint?: string } {
  // Canvas events often look like: "Problem Set 8 [CALC 240]" or "Quiz 4 [BIO-180-01]"
  const bracket = rawTitle.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
  if (bracket) {
    return { cleanTitle: bracket[1].trim(), courseHint: bracket[2].trim() };
  }
  return { cleanTitle: rawTitle.trim() };
}

export interface ParsedFeedResult {
  events: CalendarEvent[];
  canvasTasks: TaskItem[];
}

export function parseIcsFeed(
  text: string,
  options?: {
    feed?: CalendarFeed;
    courses?: Course[];
  }
): ParsedFeedResult {
  const feed = options?.feed;
  const courses = options?.courses ?? [];
  const today = todayKey();
  const windowStart = addDays(today, -14);
  const windowEnd = addDays(today, 90);

  // Unfold RFC 5545 folded lines
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const rawLines = unfolded.split(/\r?\n/);

  const events: CalendarEvent[] = [];
  const canvasTasks: TaskItem[] = [];
  let current: Record<string, { val: string; params: string }> | null = null;

  for (const line of rawLines) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (line === 'END:VEVENT' && current) {
      const startObj = current.DTSTART;
      const endObj = current.DTEND;
      const start = startObj ? parseIcsDateTime(startObj.val, startObj.params) : null;
      const end = endObj ? parseIcsDateTime(endObj.val, endObj.params) : null;
      const rawTitle = current.SUMMARY ? icsUnescape(current.SUMMARY.val) : 'Calendar Event';
      const baseUid = current.UID ? current.UID.val.trim() : uid('ics');
      const rrule = current.RRULE?.val;
      const description = current.DESCRIPTION ? icsUnescape(current.DESCRIPTION.val) : undefined;
      const location = current.LOCATION ? icsUnescape(current.LOCATION.val) : undefined;

      if (start) {
        const { cleanTitle, courseHint } =
          feed?.kind === 'canvas' ? cleanCanvasTitle(rawTitle) : { cleanTitle: rawTitle };
        const matchedCourse = matchCourseFromTitle(
          `${rawTitle} ${courseHint ?? ''}`,
          courses
        );
        const category = guessCategory(rawTitle, feed?.kind);
        const displayTitle =
          matchedCourse && feed?.kind === 'canvas' && !cleanTitle.toLowerCase().includes(matchedCourse.code.toLowerCase())
            ? `${matchedCourse.code} · ${cleanTitle}`
            : cleanTitle;

        // Canvas assignments are often all-day or 23:59 markers — give them a readable 30m slot if midnight/all-day
        const isAllDayOrMidnight = start.allDay || start.min >= 1410;
        const startMin = start.allDay ? 540 : isAllDayOrMidnight ? 1320 : start.min;
        const rawEndMin =
          end && end.date === start.date && !end.allDay && end.min > start.min
            ? end.min
            : startMin + (feed?.kind === 'canvas' ? 45 : 60);
        const endMin = Math.min(1440, Math.max(startMin + 25, rawEndMin));

        const dates = rrule
          ? expandWeeklyRrule(start.date, rrule, windowStart, windowEnd)
          : start.date >= windowStart && start.date <= windowEnd
          ? [start.date]
          : [];

        for (const d of dates) {
          const instanceUid = rrule ? `${baseUid}_${d}` : baseUid;
          events.push({
            id: feed ? `feed_${feed.id}_${instanceUid}` : uid('ics'),
            title: displayTitle,
            date: d,
            startMin,
            endMin,
            category,
            courseId: matchedCourse?.id,
            location,
            notes: description,
            source: feed ? 'feed' : 'ics',
            feedId: feed?.id,
            sourceUid: instanceUid,
          });
        }

        // Pull upcoming Canvas deadlines into Tasks when enabled
        if (
          feed?.kind === 'canvas' &&
          feed.importAssignmentsAsTasks &&
          start.date >= addDays(today, -3) &&
          start.date <= addDays(today, 45)
        ) {
          canvasTasks.push({
            id: `ctask_${feed.id}_${baseUid}`,
            title: cleanTitle,
            courseId: matchedCourse?.id,
            dueDate: start.date,
            estMinutes: /exam|midterm|final|paper|essay|project/i.test(cleanTitle) ? 90 : /quiz/i.test(cleanTitle) ? 30 : 45,
            priority: /exam|midterm|final|quiz/i.test(cleanTitle) ? 'high' : 'normal',
            status: 'todo',
            notes: description?.slice(0, 240),
            subtasks: [],
            sourceFeedUid: `${feed.id}:${baseUid}`,
            createdAt: new Date().toISOString(),
          });
        }
      }
      current = null;
      continue;
    }
    if (current) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const head = line.slice(0, colonIdx);
      const semiIdx = head.indexOf(';');
      const key = (semiIdx === -1 ? head : head.slice(0, semiIdx)).toUpperCase();
      const params = semiIdx === -1 ? '' : head.slice(semiIdx + 1);
      current[key] = { val: line.slice(colonIdx + 1), params };
    }
  }

  return { events, canvasTasks };
}

export function importEventsFromIcs(text: string): CalendarEvent[] {
  return parseIcsFeed(text).events;
}

export async function fetchIcsFeedText(url: string): Promise<string> {
  const endpoint = `/api/ics-feed?url=${encodeURIComponent(url.trim())}`;
  const res = await fetch(endpoint);
  if (!res.ok) {
    let msg = `Could not sync feed (HTTP ${res.status}).`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) msg = payload.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(msg);
  }
  return await res.text();
}

export function triggerTextDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  triggerBlobDownload(filename, blob);
}

export function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
