// GET /api/google/calendar — fetches events from primary Google Calendar.
// POST /api/google/calendar — creates, updates, or deletes events (two-way sync!).
import { getValidSession, jsonResponse } from '../_googleAuth.js';

const SAFE_ID_RE = /^[A-Za-z0-9_@.-]+$/;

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
    // Parse YYYY-MM-DD and HH:MM in event's own local wall time if offset present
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

  try {
    const now = Date.now();
    const timeMin = new Date(now - 7 * 86400000).toISOString();
    const timeMax = new Date(now + 45 * 86400000).toISOString();
    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('maxResults', '200');
    url.searchParams.set('timeMin', timeMin);
    url.searchParams.set('timeMax', timeMax);

    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${auth.session.accessToken}` },
    });
    if (!resp.ok) {
      return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
    }

    const data = (await resp.json()) as { items?: GoogleEventItem[] };
    const events = (data.items ?? [])
      .filter((it) => it.status !== 'cancelled')
      .map((it) => {
        const parsed = parseGoogleDateTime(it.start, it.end);
        if (!parsed) return null;
        return {
          googleEventId: it.id,
          title: it.summary || '(Untitled event)',
          date: parsed.date,
          startMin: parsed.startMin,
          endMin: parsed.endMin,
          location: it.location || undefined,
          notes: it.description || undefined,
        };
      })
      .filter(Boolean);

    return jsonResponse({ events, email: auth.session.email }, 200, cookies);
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

  if (body.action === 'delete') {
    const id = body.googleEventId ?? '';
    if (!SAFE_ID_RE.test(id)) {
      return jsonResponse({ error: 'Invalid Google event ID.' }, 400, cookies);
    }
    const resp = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}`,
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
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}`,
        { method: 'PATCH', headers: bearer, body: JSON.stringify(payload) }
      );
      if (!resp.ok) {
        return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
      }
      const saved = (await resp.json()) as { id?: string };
      return jsonResponse({ ok: true, googleEventId: saved.id || id }, 200, cookies);
    }

    const resp = await fetch(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events',
      { method: 'POST', headers: bearer, body: JSON.stringify(payload) }
    );
    if (!resp.ok) {
      return jsonResponse({ error: `Google Calendar returned HTTP ${resp.status}.` }, 502, cookies);
    }
    const saved = (await resp.json()) as { id?: string };
    return jsonResponse({ ok: true, googleEventId: saved.id }, 200, cookies);
  }

  return jsonResponse({ error: 'Unsupported Google Calendar action.' }, 400, cookies);
}
