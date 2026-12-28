// POST /api/google/disconnect — clears encrypted Google session cookie & revokes token best-effort.
import {
  buildCookieHeader,
  decryptSession,
  isHttpsRequest,
  jsonResponse,
  parseCookies,
  SESSION_COOKIE,
} from '../_googleAuth.js';

export async function POST(request: Request): Promise<Response> {
  const cookies = parseCookies(request);
  const session = decryptSession(cookies[SESSION_COOKIE]);

  if (session?.accessToken) {
    void fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(session.accessToken)}`, {
      method: 'POST',
    }).catch(() => undefined);
  }

  const clearSession = buildCookieHeader(SESSION_COOKIE, '', 0, isHttpsRequest(request));
  return jsonResponse({ connected: false }, 200, [clearSession]);
}
