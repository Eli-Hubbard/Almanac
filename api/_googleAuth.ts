// Shared Google OAuth + multi-account AES-256-GCM encrypted HttpOnly cookie helper (Node.js runtime).
// Leading underscore prevents Vercel from exposing this file as a public HTTP route.
// Supports up to 3 connected Google accounts in separate HttpOnly cookies (stays well under the 4 KB cookie cap).
import crypto from 'node:crypto';

export const SESSION_COOKIE = 'almanac_g_session';
export const SESSION_SLOTS = [
  'almanac_g_session',
  'almanac_g_session_2',
  'almanac_g_session_3',
] as const;
export type SessionSlotName = (typeof SESSION_SLOTS)[number];

export const STATE_COOKIE = 'almanac_oauth_state';

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
].join(' ');

export interface GoogleSessionData {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // ms epoch
  email: string;
}

export interface ValidAccountSession {
  slot: SessionSlotName;
  session: GoogleSessionData;
  setCookie?: string;
}

export function isGoogleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function getClientCreds(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  return { clientId, clientSecret };
}

function getEncryptionKey(): Buffer {
  const raw =
    process.env.GOOGLE_SESSION_SECRET?.trim() ||
    `${process.env.GOOGLE_CLIENT_SECRET ?? 'almanac-dev'}:almanac-session-v1`;
  return crypto.createHash('sha256').update(raw).digest();
}

export function getRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const rawProto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  const proto = rawProto === 'https' || rawProto === 'http' ? rawProto : 'https';
  const rawHost =
    request.headers.get('x-forwarded-host')?.split(',')[0].trim() ||
    request.headers.get('host') ||
    url.host;
  // Strip any unexpected characters from forwarded host headers
  const host = rawHost.replace(/[^A-Za-z0-9.:-]/g, '') || url.host;
  return `${proto}://${host}`;
}

export function getRedirectUri(request: Request): string {
  return `${getRequestOrigin(request)}/api/google/callback`;
}

export function isHttpsRequest(request: Request): boolean {
  return getRequestOrigin(request).startsWith('https://');
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('cookie') ?? '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function encryptSession(data: GoogleSessionData): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload = Buffer.from(JSON.stringify(data), 'utf8');
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

export function decryptSession(token: string | undefined): GoogleSessionData | null {
  if (!token) return null;
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const body = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as Partial<GoogleSessionData>;
    if (!parsed.accessToken || !parsed.refreshToken || !parsed.email) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      email: parsed.email,
    };
  } catch {
    return null;
  }
}

export function buildCookieHeader(
  name: string,
  value: string,
  maxAgeSec: number,
  secure: boolean
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function jsonResponse(
  data: unknown,
  status = 200,
  setCookies: string[] = []
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  for (const c of setCookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

async function refreshSlotSession(
  slot: SessionSlotName,
  session: GoogleSessionData,
  secure: boolean
): Promise<{ valid: ValidAccountSession | null; clearCookie?: string }> {
  if (session.expiresAt > Date.now() + 60_000) {
    return { valid: { slot, session } };
  }

  const { clientId, clientSecret } = getClientCreds();
  try {
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: session.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!resp.ok) {
      // Clear stale/revoked session cookie cleanly so future requests stop failing silently
      return {
        valid: null,
        clearCookie: buildCookieHeader(slot, '', 0, secure),
      };
    }
    const tok = (await resp.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!tok.access_token) {
      return { valid: null, clearCookie: buildCookieHeader(slot, '', 0, secure) };
    }
    const updated: GoogleSessionData = {
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || session.refreshToken,
      expiresAt: Date.now() + (tok.expires_in ?? 3600) * 1000,
      email: session.email,
    };
    const setCookie = buildCookieHeader(slot, encryptSession(updated), 60 * 60 * 24 * 30, secure);
    return { valid: { slot, session: updated, setCookie } };
  } catch {
    return { valid: null };
  }
}

export async function getAllValidSessions(
  request: Request
): Promise<{ sessions: ValidAccountSession[]; setCookies: string[] }> {
  if (!isGoogleConfigured()) return { sessions: [], setCookies: [] };
  const cookies = parseCookies(request);
  const secure = isHttpsRequest(request);
  const results = await Promise.all(
    SESSION_SLOTS.map(async (slot) => {
      const dec = decryptSession(cookies[slot]);
      if (!dec) return null;
      return refreshSlotSession(slot, dec, secure);
    })
  );

  const sessions: ValidAccountSession[] = [];
  const setCookies: string[] = [];
  const seenEmails = new Set<string>();
  for (const res of results) {
    if (!res) continue;
    if (res.clearCookie) setCookies.push(res.clearCookie);
    if (res.valid) {
      const key = res.valid.session.email.toLowerCase();
      if (seenEmails.has(key)) continue;
      seenEmails.add(key);
      if (res.valid.setCookie) setCookies.push(res.valid.setCookie);
      sessions.push(res.valid);
    }
  }
  return { sessions, setCookies };
}

export async function getValidSession(
  request: Request,
  preferredEmail?: string
): Promise<{ session: GoogleSessionData; setCookie?: string; setCookies: string[] } | null> {
  const { sessions, setCookies } = await getAllValidSessions(request);
  if (sessions.length === 0) return null;
  const pick = preferredEmail
    ? sessions.find((s) => s.session.email.toLowerCase() === preferredEmail.toLowerCase())
    : sessions[0];
  if (!pick) return null;
  return { session: pick.session, setCookie: pick.setCookie, setCookies };
}

export function pickTargetSlotForEmail(
  request: Request,
  email: string
): SessionSlotName {
  const cookies = parseCookies(request);
  const target = email.toLowerCase();
  // Reuse existing slot if re-connecting same account
  for (const slot of SESSION_SLOTS) {
    const dec = decryptSession(cookies[slot]);
    if (dec && dec.email.toLowerCase() === target) return slot;
  }
  // Otherwise take first empty slot
  for (const slot of SESSION_SLOTS) {
    if (!decryptSession(cookies[slot])) return slot;
  }
  // All 3 full — replace the last slot
  return SESSION_SLOTS[SESSION_SLOTS.length - 1];
}
