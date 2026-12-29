import { CalendarEvent } from '../types';

export function googleCalendarKey(accountEmail?: string, googleCalendarId?: string): string {
  return `${(accountEmail ?? '').toLowerCase()}::${googleCalendarId || 'primary'}`;
}

export function eventHideKey(ev: Pick<CalendarEvent, 'id' | 'googleEventId' | 'googleCalendarId' | 'accountEmail' | 'feedId' | 'sourceUid'>): string {
  if (ev.googleEventId) {
    return `g::${(ev.accountEmail ?? '').toLowerCase()}::${ev.googleCalendarId || 'primary'}::${ev.googleEventId}`;
  }
  if (ev.feedId && ev.sourceUid) {
    return `f::${ev.feedId}::${ev.sourceUid}`;
  }
  return `e::${ev.id}`;
}

export function isEventVisible(
  ev: CalendarEvent,
  hiddenCalKeys: Set<string>,
  hiddenEventKeys: Set<string>
): boolean {
  if (hiddenEventKeys.size > 0 && hiddenEventKeys.has(eventHideKey(ev))) {
    return false;
  }
  if (ev.googleEventId && hiddenCalKeys.size > 0) {
    if (hiddenCalKeys.has(googleCalendarKey(ev.accountEmail, ev.googleCalendarId))) {
      return false;
    }
  }
  return true;
}

export function visibleEventsFor(
  events: CalendarEvent[],
  hiddenGoogleCalendarKeys?: string[],
  hiddenEventKeys?: string[]
): CalendarEvent[] {
  const calSet = new Set(hiddenGoogleCalendarKeys ?? []);
  const evSet = new Set(hiddenEventKeys ?? []);
  if (calSet.size === 0 && evSet.size === 0) return events;
  return events.filter((ev) => isEventVisible(ev, calSet, evSet));
}
