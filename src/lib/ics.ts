import { CalendarEvent } from '../types';
import { pad2, parseDateKey, uid } from './date';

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

function parseIcsDateTime(raw: string): { date: string; min: number } | null {
  const cleaned = raw.trim();
  const dateOnly = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return { date: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`, min: 540 };
  }
  const dtMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!dtMatch) return null;
  const [, y, mo, d, h, mi, , isUtc] = dtMatch;
  if (isUtc) {
    const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi));
    return {
      date: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
      min: dt.getHours() * 60 + dt.getMinutes(),
    };
  }
  return {
    date: `${y}-${mo}-${d}`,
    min: +h * 60 + +mi,
  };
}

function guessCategory(title: string): CalendarEvent['category'] {
  const t = title.toLowerCase();
  if (/exam|midterm|final|quiz|test/.test(t)) return 'exam';
  if (/club|practice|track|soccer|band|choir|debate|robotics|rehearsal|volunteer|meeting/.test(t)) {
    return 'extracurricular';
  }
  if (/study|homework|review|lab prep|essay/.test(t)) return 'study';
  if (/free|break|rest|dinner|lunch/.test(t)) return 'free';
  if (/lecture|seminar|lab|class|recitation|calc|hist|bio|eng|chem|cs\s?\d|phys/.test(t)) return 'class';
  return 'personal';
}

export function importEventsFromIcs(text: string): CalendarEvent[] {
  // Unfold RFC 5545 folded lines
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const rawLines = unfolded.split(/\r?\n/);
  const imported: CalendarEvent[] = [];

  let current: Partial<Record<string, string>> | null = null;

  for (const line of rawLines) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (line === 'END:VEVENT' && current) {
      const start = current.DTSTART ? parseIcsDateTime(current.DTSTART) : null;
      const end = current.DTEND ? parseIcsDateTime(current.DTEND) : null;
      const title = current.SUMMARY ? icsUnescape(current.SUMMARY) : 'Imported Event';
      if (start) {
        const endMin = end && end.date === start.date && end.min > start.min ? end.min : start.min + 60;
        imported.push({
          id: uid('ics'),
          title,
          date: start.date,
          startMin: start.min,
          endMin: Math.min(1440, endMin),
          category: guessCategory(title),
          location: current.LOCATION ? icsUnescape(current.LOCATION) : undefined,
          notes: current.DESCRIPTION ? icsUnescape(current.DESCRIPTION) : undefined,
          source: 'ics',
        });
      }
      current = null;
      continue;
    }
    if (current) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).split(';')[0].toUpperCase();
      const val = line.slice(colonIdx + 1);
      current[key] = val;
    }
  }

  return imported;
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
