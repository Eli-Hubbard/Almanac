// Vercel Function (Node.js runtime on Fluid Compute)
// Fetches external Canvas, Google Calendar, Apple iCloud, or Outlook .ics feeds server-side
// so the browser can sync live feeds without CORS errors.

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB safety cap
const FETCH_TIMEOUT_MS = 9000;
const MAX_REDIRECTS = 3;

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '0.0.0.0' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function normalizeFeedUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const converted = trimmed.replace(/^webcals?:\/\//i, 'https://');
  try {
    const parsed = new URL(converted);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (isBlockedHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function fetchSafeIcs(initialUrl: URL): Promise<Response> {
  let current = initialUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const upstream = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
          'User-Agent': 'Almanac-Calendar-Sync/1.0',
        },
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc) {
          return jsonError('Calendar feed redirected without a target URL.', 502);
        }
        const nextUrl = normalizeFeedUrl(new URL(loc, current).toString());
        if (!nextUrl) {
          return jsonError('Redirect target is not a valid public calendar URL.', 400);
        }
        current = nextUrl;
        continue;
      }

      if (!upstream.ok) {
        return jsonError(`Calendar provider returned HTTP ${upstream.status}.`, 502);
      }

      const contentLen = Number(upstream.headers.get('content-length') || 0);
      if (contentLen > MAX_BYTES) {
        return jsonError('Calendar feed exceeds the 4 MB limit.', 413);
      }

      const text = await upstream.text();
      if (text.length > MAX_BYTES) {
        return jsonError('Calendar feed exceeds the 4 MB limit.', 413);
      }

      if (!text.includes('BEGIN:VCALENDAR')) {
        return jsonError('That URL did not return a valid .ics calendar file.', 422);
      }

      return new Response(text, {
        status: 200,
        headers: {
          'Content-Type': 'text/calendar; charset=utf-8',
          'Cache-Control': 'private, max-age=120',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return jsonError('Too many redirects while loading calendar feed.', 502);
  } finally {
    clearTimeout(timer);
  }
}

function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);
  const rawFeed = reqUrl.searchParams.get('url') ?? '';
  const feedUrl = normalizeFeedUrl(rawFeed);

  if (!feedUrl) {
    return jsonError('Enter a valid https:// or webcal:// calendar feed URL.', 400);
  }

  try {
    return await fetchSafeIcs(feedUrl);
  } catch (err) {
    console.error('[ics-feed] Failed to fetch calendar feed:', feedUrl.hostname, err);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return jsonError(
      isAbort
        ? 'Calendar feed timed out. Check the link and try again.'
        : 'Could not reach that calendar feed right now.',
      504
    );
  }
}
