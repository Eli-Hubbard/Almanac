// GET /api/google/calendar — fetches events across ALL connected Google accounts & ALL shared/secondary calendars.
// POST /api/google/calendar — creates, updates, or deletes events (two-way sync!) on the matching account/calendar.
import { getAllValidSessions, getValidSession, jsonResponse } from '../_googleAuth.js';

const SAFE_EVENT_ID_RE = /^[A-Za-z0-9_@.-]+$/;
const SAFE_CAL_ID_RE = /^[^/\\?#]+$/;

interface GoogleCalendarListItem {
  id: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  hidden?: boolean;
  selected?: boolean;
  deleted?: boolean;
  accessRole?: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
}

interface GoogleEventItem {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
}

function minToHhMm(min: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(min)));
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}:00`;
}

function parseGoogleDateTime(
  startObj: { dateTime?: string; date?: string } | undefined,
  endObj: { dateTime?: string; date?: string } | undefined
): { date: string; startMin: number; endMin: number } | null {
  if (!startObj || !endObj) return null;
  if (startObj.dateTime && endObj.dateTime) {
    const sm = startObj.dateTime.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    const em = endObj.dateTime.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    if (!sm || !em) return null;
    const startMin = Number(sm[2]) * 60 + Number(sm[3]);
    let endMin = Number(em[2]) * 60 + Number(em[3]);
    if (em[1] !== sm[1] || endMin <= startMin) endMin = Math.min(1440, startMin + 60);
    return { date: sm[1], startMin, endMin };
  }
  if (startObj.date) {
    return { date: startObj.date, startMin: 8 * 60, endMin: 9 * 60 };
  }
  return null;
}

async function listAllCalendars(
  bearer: Record<string, string>
): Promise<{ calendars: GoogleCalendarListItem[]; unavailable: boolean }> {
  const collected: GoogleCalendarListItem[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 4; page++) {
    const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
    url.searchParams.set('showHidden', 'true');
    url.searchParams.set('maxResults', '250');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const resp = await fetch(url.toString(), { headers: bearer });
    if (!resp.ok) {
      if (page === 0) {
        return {
          calendars: [{ id: 'primary', summary: 'Primary', primary: true, accessRole: 'owner' }],
          unavailable: resp.status === 403,
        };
      }
      break;
    }
    const data = (await resp.json()) as {
      items?: GoogleCalendarListItem[];
      nextPageToken?: string;
    };
    for (const c of data.items ?? []) {
      if (!c.deleted && c.id && c.accessRole !== 'freeBusyReader') {
        collected.push(c);
      }
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  if (collected.length === 0) {
    return {
      calendars: [{ id: 'primary', summary: 'Primary', primary: true, accessRole: 'owner' }],
      unavailable: false,
    };
  }
  return { calendars: collected.slice(0, 25), unavailable: false };
}

export async function GET(request: Request): Promise<Response> {
  const { sessions, setCookies } = await getAllValidSessions(request);
  if (sessions.length === 0) {
    return jsonResponse({ error: 'Not connected to Google.' }, 401, setCookies);
  }

  try {
    const reqUrl = new URL(request.url);
    const requestedTz = reqUrl.searchParams.get('timeZone')?.trim();
    const timeZone = requestedTz && /^[A-Za-z0-9_/+.-]+$/.test(requestedTz) ? requestedTz : undefined;
    const now = Date.now();
    const timeMin = new Date(now - 7 * 86400000).toISOString();
    const timeMax = new Date(now + 60 * 86400000).toISOString();
    let sharedCalendarsUnavailable = false;
    const discoveredCalendars: Array<{
      id: string;
      name: string;
      accountEmail: string;
      primary: boolean;
      hidden: boolean;
      readOnly: boolean;
      eventCount: number;
    }> = [];

    const allEventGroups = await Promise.all(
      sessions.map(async (acct) => {
        const bearer = { Authorization: `Bearer ${acct.session.accessToken}` };
        const { calendars, unavailable } = await listAllCalendars(bearer);
        if (unavailable) sharedCalendarsUnavailable = true;

        const perCal = await Promise.all(
          calendars.map(async (cal) => {
            const calId = cal.primary ? 'primary' : cal.id;
            const calName = (cal.summaryOverride || cal.summary || (cal.primary ? 'Primary' : 'Shared Calendar')).trim();
            const readOnly = cal.accessRole === 'reader';
            const url = new URL(
              `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`
            );
            url.searchParams.set('singleEvents', 'true');
            url.searchParams.set('orderBy', 'startTime');
            url.searchParams.set('maxResults', '150');
            url.searchParams.set('timeMin', timeMin);
            url.searchParams.set('timeMax', timeMax);
            if (timeZone) url.searchParams.set('timeZone', timeZone);

            const resp = await fetch(url.toString(), { headers: bearer });
            if (!resp.ok) {
              discoveredCalendars.push({
                id: calId,
                name: calName,
                accountEmail: acct.session.email,
                primary: Boolean(cal.primary),
                hidden: Boolean(cal.hidden),
                readOnly,
                eventCount: 0,
              });
              return [];
            }

            const data = (await resp.json()) as { items?: GoogleEventItem[] };
            const parsedEvents = (data.items ?? [])
              .filter((it) => it.status !== 'cancelled')
              .map((it) => {
                const parsed = parseGoogleDateTime(it.start, it.end);
                if (!parsed) return null;
                return {
                  googleEventId: it.id,
                  googleCalendarId: calId,
                  calendarName: cal.primary ? undefined : calName,
                  accountEmail: acct.session.email,
                  readOnly,
                  title: it.summary || '(Untitled event)',
                  date: parsed.date,
                  startMin: parsed.startMin,
                  endMin: parsed.endMin,
                  location: it.location || undefined,
                  notes: it.description || undefined,
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null);

            discoveredCalendars.push({
              id: calId,
              name: calName,
              accountEmail: acct.session.email,
              primary: Boolean(cal.primary),
              hidden: Boolean(cal.hidden),
              readOnly,
              eventCount: parsedEvents.length,
            });
            return parsedEvents;
          })
        );

        return perCal.flat();
      })
    );

    const events = allEventGroups.flat();
    return jsonResponse(
      {
        events,
        calendars: discoveredCalendars,
        calendarsSynced: discoveredCalendars.length,
        email: sessions[0].session.email,
        accounts: sessions.map((s) => ({ slot: s.slot, email: s.session.email })),
        sharedCalendarsUnavailable,
      },
      200,
      setCookies
    );
  } catch {
    return jsonResponse({ error: 'Could not reach Google Calendar right now.' }, 502, setCookies);
  }
}

export async function POST(request: Request): Promise<Response> {
  let body: {
    action?: 'create' | 'update' | 'delete';
    accountEmail?: string;
    googleEventId?: string;
    googleCalendarId?: string;
    timeZone?: string;
    event?: {
      title: string;
      date: string;
      startMin: number;
      endMin: number;
      location?: string;
      notes?: string;
    };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request.' }, 400);
  }

  const auth = await getValidSession(request, body.accountEmail);
  if (!auth) {
    return jsonResponse({ error: 'Connected Google account not found.' }, 401);
  }
  const cookies = auth.setCookies;
  const bearer = {
    Authorization: `Bearer ${auth.session.accessToken}`,
    'Content-Type': 'application/json',
  };

  const timeZone = body.timeZone || 'UTC';
  const rawCalId = body.googleCalendarId?.trim() || 'primary';
  const calId = rawCalId === 'primary' || SAFE_CAL_ID_RE.test(rawCalId) ? rawCalId : 'primary';
  const encodedCal = encodeURIComponent(calId);

  if (body.action === 'delete') {
    const id = body.googleEventId ?? '';
    if (!SAFE_EVENT_ID_RE.test(id)) {
      return jsonResponse({ error: 'Invalid Google event ID.' }, 400, cookies);
    }
    const resp = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events/${encodeURIComponent(id)}`,
      { method: 'DELETE', headers: bearer }
    );
    if (!resp.ok && resp.status !== 404 && resp.status !== 410) {
      return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
    }
    return jsonResponse({ ok: true }, 200, cookies);
  }

  if ((body.action === 'create' || body.action === 'update') && body.event) {
    const ev = body.event;
    const payload = {
      summary: ev.title,
      location: ev.location || undefined,
      description: ev.notes || undefined,
      start: { dateTime: `${ev.date}T${minToHhMm(ev.startMin)}`, timeZone },
      end: { dateTime: `${ev.date}T${minToHhMm(ev.endMin)}`, timeZone },
    };

    if (body.action === 'update') {
      const id = body.googleEventId ?? '';
      if (!SAFE_EVENT_ID_RE.test(id)) {
        return jsonResponse({ error: 'Invalid Google event ID.' }, 400, cookies);
      }
      const resp = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events/${encodeURIComponent(id)}`,
        { method: 'PATCH', headers: bearer, body: JSON.stringify(payload) }
      );
      if (!resp.ok) {
        return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
      }
      const saved = (await resp.json()) as { id?: string };
      return jsonResponse(
        { ok: true, googleEventId: saved.id || id, googleCalendarId: calId, accountEmail: auth.session.email },
        200,
        cookies
      );
    }

    const resp = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events`,
      { method: 'POST', headers: bearer, body: JSON.stringify(payload) }
    );
    if (!resp.ok) {
      return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
    }
    const saved = (await resp.json()) as { id?: string };
    return jsonResponse(
      { ok: true, googleEventId: saved.id, googleCalendarId: calId, accountEmail: auth.session.email },
      200,
      cookies
    );
  }

  return jsonResponse({ error: 'Unsupported Google Calendar action.' }, 400, cookies);
}
