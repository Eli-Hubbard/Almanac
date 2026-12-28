// Shared Google OAuth + AES-256-GCM encrypted HttpOnly cookie helper (Node.js runtime).
// Leading underscore prevents Vercel from exposing this file as a public HTTP route.
import crypto from 'node:crypto';

export const SESSION_COOKIE = 'almanac_g_session';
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
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host')?.split(',')[0].trim() || request.headers.get('host') || url.host;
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

export async function getValidSession(
  request: Request
): Promise<{ session: GoogleSessionData; setCookie?: string } | null> {
  if (!isGoogleConfigured()) return null;
  const cookies = parseCookies(request);
  const session = decryptSession(cookies[SESSION_COOKIE]);
  if (!session) return null;

  // Still valid with 60s safety margin
  if (session.expiresAt > Date.now() + 60_000) {
    return { session };
  }

  // Refresh access token seamlessly using stored refresh_token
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
    if (!resp.ok) return null;
    const tok = (await resp.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!tok.access_token) return null;
    const updated: GoogleSessionData = {
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || session.refreshToken,
      expiresAt: Date.now() + (tok.expires_in ?? 3600) * 1000,
      email: session.email,
    };
    const setCookie = buildCookieHeader(
      SESSION_COOKIE,
      encryptSession(updated),
      60 * 60 * 24 * 30,
      isHttpsRequest(request)
    );
    return { session: updated, setCookie };
  } catch {
    return null;
  }
}
