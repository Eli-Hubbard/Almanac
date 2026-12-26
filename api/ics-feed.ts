// Vercel Function (Node.js runtime)
// Safely fetches external Canvas, Google Calendar, Apple iCloud, or Outlook .ics feeds server-side.
import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB safety cap
const FETCH_TIMEOUT_MS = 9000;
const MAX_REDIRECTS = 3;

function isBlockedIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const rest = lower.slice(7);
    if (net.isIPv4(rest)) return isBlockedIp(rest);
    const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const n1 = parseInt(hexMatch[1], 16);
      const n2 = parseInt(hexMatch[2], 16);
      const ipv4 = `${(n1 >> 8) & 0xff}.${n1 & 0xff}.${(n2 >> 8) & 0xff}.${n2 & 0xff}`;
      return isBlockedIp(ipv4);
    }
    return true;
  }

  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(lower)) {
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local
    if (/^fe[89ab]/.test(lower)) return true; // Link-local fe80::/10
    if (lower.startsWith('ff')) return true; // Multicast
    return false;
  }

  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(h)) return isBlockedIp(h);
  return false;
}

async function resolvesToBlockedIp(hostname: string): Promise<boolean> {
  const clean = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(clean)) return isBlockedIp(clean);
  try {
    const results = await dns.lookup(clean, { all: true, verbatim: true });
    if (results.length === 0) return true;
    return results.some((r) => isBlockedIp(r.address));
  } catch {
    return true;
  }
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

async function readBodyWithByteLimit(response: Response, limit: number): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > limit) return null;
    return new TextDecoder('utf-8').decode(buf);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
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

async function fetchSafeIcs(initialUrl: URL): Promise<Response> {
  let current = initialUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (await resolvesToBlockedIp(current.hostname)) {
        return jsonError('Calendar host is not a public address.', 400);
      }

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
        if (!loc) return jsonError('Calendar feed redirected without a target URL.', 502);
        const nextUrl = normalizeFeedUrl(new URL(loc, current).toString());
        if (!nextUrl) return jsonError('Redirect target is not a valid public calendar URL.', 400);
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

      const text = await readBodyWithByteLimit(upstream, MAX_BYTES);
      if (text === null) {
        return jsonError('Calendar feed exceeds the 4 MB limit.', 413);
      }

      if (!text.includes('BEGIN:VCALENDAR')) {
        return jsonError('That URL did not return a valid .ics calendar file.', 422);
      }

      return new Response(text, {
        status: 200,
        headers: {
          'Content-Type': 'text/calendar; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return jsonError('Too many redirects while loading calendar feed.', 502);
  } finally {
    clearTimeout(timer);
  }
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
