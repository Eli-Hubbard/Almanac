import { CalendarEvent, CalendarFeed, CalendarFeedKind, Course, TaskItem } from '../types';
import { addDays, dayOfWeekFromKey, pad2, parseDateKey, todayKey } from './date';

function icsEscape(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

// Single-pass RFC 5545 unescape so "\\n" becomes literal "\n" instead of backslash + newline
function icsUnescape(str: string): string {
  return str.replace(/\\([nN,;\\])/g, (_m, ch: string) => {
    if (ch === 'n' || ch === 'N') return '\n';
    return ch;
  });
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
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

function convertFromTimeZone(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tzid: string
): Date | null {
  try {
    const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute));
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tzid,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(approxUtc).map((p) => [p.type, p.value]));
    const zonedHour = Number(parts.hour) % 24;
    const zonedAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      zonedHour,
      Number(parts.minute)
    );
    const offsetMs = approxUtc.getTime() - zonedAsUtc;
    return new Date(approxUtc.getTime() + offsetMs);
  } catch {
    return null;
  }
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

  const tzMatch = params.match(/(?:^|;)TZID=([^;]+)/i);
  if (tzMatch) {
    const tzid = tzMatch[1].replace(/^"|"$/g, '').trim();
    const dt = convertFromTimeZone(+y, +mo, +d, +h, +mi, tzid);
    if (dt) {
      return {
        date: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
        min: dt.getHours() * 60 + dt.getMinutes(),
        allDay: false,
      };
    }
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

function expandRrule(
  startDate: string,
  rrule: string,
  windowStart: string,
  windowEnd: string,
  exdates: Set<string>
): string[] {
  const parts = Object.fromEntries(
    rrule.split(';').map((seg) => {
      const [k, v] = seg.split('=');
      return [k.toUpperCase(), v || ''];
    })
  );
  const freq = (parts.FREQ || '').toUpperCase();
  const interval = Math.max(1, parseInt(parts.INTERVAL || '1', 10) || 1);
  const count = parts.COUNT ? parseInt(parts.COUNT, 10) : Infinity;
  let until = windowEnd;
  if (parts.UNTIL) {
    const parsedUntil = parseIcsDateTime(parts.UNTIL);
    if (parsedUntil && parsedUntil.date < until) until = parsedUntil.date;
  }

  const out: string[] = [];
  const pushIfValid = (d: string) => {
    if (d < startDate || d > until || d > windowEnd || exdates.has(d)) return;
    if (d >= windowStart) out.push(d);
  };

  if (freq === 'DAILY') {
    let emitted = 0;
    let cur = startDate;
    for (let i = 0; i < 4000; i++) {
      if (cur > until || cur > windowEnd) break;
      if (!exdates.has(cur)) {
        emitted++;
        pushIfValid(cur);
        if (emitted >= count) break;
      }
      cur = addDays(cur, interval);
    }
    return out;
  }

  if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const base = parseDateKey(startDate);
    let emitted = 0;
    for (let i = 0; i < 200; i++) {
      const dt = new Date(base);
      if (freq === 'MONTHLY') dt.setMonth(base.getMonth() + i * interval);
      else dt.setFullYear(base.getFullYear() + i * interval);
      const ymd = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
      if (ymd > until || ymd > windowEnd) break;
      if (!exdates.has(ymd)) {
        emitted++;
        pushIfValid(ymd);
        if (emitted >= count) break;
      }
    }
    return out;
  }

  if (freq !== 'WEEKLY') return exdates.has(startDate) ? [] : [startDate];

  const byDays = parts.BYDAY
    ? parts.BYDAY.split(',')
        .map((d) => BYDAY_TO_NUM[d.replace(/[^A-Z]/gi, '').toUpperCase()])
        .filter((n) => n !== undefined)
    : [dayOfWeekFromKey(startDate)];
  if (byDays.length === 0) return [startDate];

  // Align to week start (WKST, defaulting to Monday) so bi-weekly intervals land in the right week
  const wkst = BYDAY_TO_NUM[(parts.WKST || 'MO').toUpperCase()] ?? 1;
  const startDow = dayOfWeekFromKey(startDate);
  const deltaToWkst = (startDow - wkst + 7) % 7;
  let weekStart = addDays(startDate, -deltaToWkst);
  let emitted = 0;

  for (let w = 0; w < 600; w++) {
    for (let dOffset = 0; dOffset < 7; dOffset++) {
      const candidate = addDays(weekStart, dOffset);
      if (candidate < startDate) continue;
      if (candidate > until || candidate > windowEnd) return out;
      if (byDays.includes(dayOfWeekFromKey(candidate)) && !exdates.has(candidate)) {
        emitted++;
        if (candidate >= windowStart) out.push(candidate);
        if (emitted >= count) return out;
      }
    }
    weekStart = addDays(weekStart, 7 * interval);
    if (weekStart > until || weekStart > windowEnd) break;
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

  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const rawLines = unfolded.split(/\r?\n/);

  const events: CalendarEvent[] = [];
  const canvasTasks: TaskItem[] = [];
  let current: Record<string, { val: string; params: string }> | null = null;
  let exdates: Set<string> = new Set();
  let alarmDepth = 0;

  for (const line of rawLines) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
      exdates = new Set();
      alarmDepth = 0;
      continue;
    }
    if (line === 'BEGIN:VALARM' && current) {
      alarmDepth += 1;
      continue;
    }
    if (line === 'END:VALARM' && current) {
      alarmDepth = Math.max(0, alarmDepth - 1);
      continue;
    }
    if (line === 'END:VEVENT' && current) {
      const status = (current.STATUS?.val || '').toUpperCase();
      if (status !== 'CANCELLED') {
        const startObj = current.DTSTART;
        const endObj = current.DTEND;
        const start = startObj ? parseIcsDateTime(startObj.val, startObj.params) : null;
        const end = endObj ? parseIcsDateTime(endObj.val, endObj.params) : null;
        const rawTitle = current.SUMMARY ? icsUnescape(current.SUMMARY.val) : 'Calendar Event';
        const rrule = current.RRULE?.val;
        const description = current.DESCRIPTION ? icsUnescape(current.DESCRIPTION.val) : undefined;
        const location = current.LOCATION ? icsUnescape(current.LOCATION.val) : undefined;

        if (start) {
          const baseUid = current.UID
            ? current.UID.val.trim()
            : `gen_${stableHash(`${start.date}|${start.min}|${rawTitle}`)}`;
          const { cleanTitle, courseHint } =
            feed?.kind === 'canvas' ? cleanCanvasTitle(rawTitle) : { cleanTitle: rawTitle };
          const matchedCourse = matchCourseFromTitle(`${rawTitle} ${courseHint ?? ''}`, courses);
          const category = guessCategory(rawTitle, feed?.kind);
          const displayTitle =
            matchedCourse && feed?.kind === 'canvas' && !cleanTitle.toLowerCase().includes(matchedCourse.code.toLowerCase())
              ? `${matchedCourse.code} · ${cleanTitle}`
              : cleanTitle;

          const startMin = start.allDay ? 540 : Math.min(1425, start.min);
          const isMultiDayTimed = !start.allDay && end && !end.allDay && end.date > start.date;
          const rawEndMin = isMultiDayTimed
            ? 1440
            : end && end.date === start.date && !end.allDay && end.min > start.min
              ? end.min
              : startMin + (feed?.kind === 'canvas' ? 45 : 60);
          const endMin = Math.min(1440, Math.max(startMin + 15, rawEndMin));

          const dates = rrule
            ? expandRrule(start.date, rrule, windowStart, windowEnd, exdates)
            : start.date >= windowStart && start.date <= windowEnd && !exdates.has(start.date)
              ? [start.date]
              : [];

          for (const d of dates) {
            const instanceUid = rrule ? `${baseUid}_${d}` : baseUid;
            events.push({
              id: feed ? `feed_${feed.id}_${instanceUid}` : `ics_${instanceUid}`,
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
      }
      current = null;
      alarmDepth = 0;
      continue;
    }
    if (current && alarmDepth === 0) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const head = line.slice(0, colonIdx);
      const semiIdx = head.indexOf(';');
      const key = (semiIdx === -1 ? head : head.slice(0, semiIdx)).toUpperCase();
      const params = semiIdx === -1 ? '' : head.slice(semiIdx + 1);
      const val = line.slice(colonIdx + 1);
      if (key === 'EXDATE') {
        val.split(',').forEach((part) => {
          const dt = parseIcsDateTime(part, params);
          if (dt) exdates.add(dt.date);
        });
      } else {
        current[key] = { val, params };
      }
    }
  }

  return { events, canvasTasks };
}

export function importEventsFromIcs(text: string): CalendarEvent[] {
  return parseIcsFeed(text).events;
}

export async function fetchIcsFeedText(url: string): Promise<string> {
  const endpoint = `/api/ics-feed?url=${encodeURIComponent(url.trim())}`;
  const res = await fetch(endpoint, { cache: 'no-store' });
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
