// GET /api/google/calendar — fetches events from primary AND shared/secondary Google Calendars.
// POST /api/google/calendar — creates, updates, or deletes events (two-way sync!).
import { getValidSession, jsonResponse } from '../_googleAuth.js';

const SAFE_ID_RE = /^[A-Za-z0-9_@.-]+$/;

interface GoogleCalendarListItem {
  id: string;
  summary?: string;
  primary?: boolean;
  hidden?: boolean;
  deleted?: boolean;
  accessRole?: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
}

interface GoogleEventItem {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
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

export async function GET(request: Request): Promise<Response> {
  const auth = await getValidSession(request);
  if (!auth) {
    return jsonResponse({ error: 'Not connected to Google.' }, 401);
  }
  const cookies = auth.setCookie ? [auth.setCookie] : [];
  const bearer = { Authorization: `Bearer ${auth.session.accessToken}` };

  try {
    const now = Date.now();
    const timeMin = new Date(now - 7 * 86400000).toISOString();
    const timeMax = new Date(now + 45 * 86400000).toISOString();

    // Discover primary + shared/secondary calendars (gracefully falls back to primary on older OAuth tokens)
    let calendars: GoogleCalendarListItem[] = [
      { id: 'primary', summary: 'Primary', primary: true, accessRole: 'owner' },
    ];
    let sharedCalendarsUnavailable = false;
    const listResp = await fetch(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader',
      { headers: bearer }
    );
    if (listResp.ok) {
      const listData = (await listResp.json()) as { items?: GoogleCalendarListItem[] };
      const visible = (listData.items ?? []).filter((c) => !c.deleted && !c.hidden && c.id);
      if (visible.length > 0) calendars = visible.slice(0, 12);
    } else if (listResp.status === 403) {
      sharedCalendarsUnavailable = true;
    }

    const perCal = await Promise.all(
      calendars.map(async (cal) => {
        const calId = cal.primary ? 'primary' : cal.id;
        const url = new URL(
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`
        );
        url.searchParams.set('singleEvents', 'true');
        url.searchParams.set('orderBy', 'startTime');
        url.searchParams.set('maxResults', '120');
        url.searchParams.set('timeMin', timeMin);
        url.searchParams.set('timeMax', timeMax);

        const resp = await fetch(url.toString(), { headers: bearer });
        if (!resp.ok) return [];
        const data = (await resp.json()) as { items?: GoogleEventItem[] };
        const readOnly = cal.accessRole === 'reader' || cal.accessRole === 'freeBusyReader';
        return (data.items ?? [])
          .filter((it) => it.status !== 'cancelled')
          .map((it) => {
            const parsed = parseGoogleDateTime(it.start, it.end);
            if (!parsed) return null;
            return {
              googleEventId: it.id,
              googleCalendarId: calId,
              calendarName: cal.primary ? undefined : cal.summary || 'Shared Calendar',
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
      })
    );

    const events = perCal.flat();
    return jsonResponse(
      {
        events,
        email: auth.session.email,
        calendarsSynced: calendars.length,
        sharedCalendarsUnavailable,
      },
      200,
      cookies
    );
  } catch {
    return jsonResponse({ error: 'Could not reach Google Calendar right now.' }, 502, cookies);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await getValidSession(request);
  if (!auth) {
    return jsonResponse({ error: 'Not connected to Google.' }, 401);
  }
  const cookies = auth.setCookie ? [auth.setCookie] : [];
  const bearer = {
    Authorization: `Bearer ${auth.session.accessToken}`,
    'Content-Type': 'application/json',
  };

  let body: {
    action?: 'create' | 'update' | 'delete';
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
    return jsonResponse({ error: 'Invalid JSON request.' }, 400, cookies);
  }

  const timeZone = body.timeZone || 'UTC';
  const rawCalId = body.googleCalendarId?.trim() || 'primary';
  const calId = rawCalId === 'primary' || SAFE_ID_RE.test(rawCalId) ? rawCalId : 'primary';
  const encodedCal = encodeURIComponent(calId);

  if (body.action === 'delete') {
    const id = body.googleEventId ?? '';
    if (!SAFE_ID_RE.test(id)) {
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
      if (!SAFE_ID_RE.test(id)) {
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
      return jsonResponse({ ok: true, googleEventId: saved.id || id, googleCalendarId: calId }, 200, cookies);
    }

    const resp = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events`,
      { method: 'POST', headers: bearer, body: JSON.stringify(payload) }
    );
    if (!resp.ok) {
      return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
    }
    const saved = (await resp.json()) as { id?: string };
    return jsonResponse({ ok: true, googleEventId: saved.id, googleCalendarId: calId }, 200, cookies);
  }

  return jsonResponse({ error: 'Unsupported Google Calendar action.' }, 400, cookies);
}
