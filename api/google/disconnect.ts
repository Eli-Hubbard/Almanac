// POST /api/google/disconnect — disconnects one Google account (by email/slot) or all connected accounts.
import {
  buildCookieHeader,
  decryptSession,
  isHttpsRequest,
  jsonResponse,
  parseCookies,
  SESSION_SLOTS,
} from '../_googleAuth.js';

export async function POST(request: Request): Promise<Response> {
  const cookies = parseCookies(request);
  const secure = isHttpsRequest(request);
  let targetEmail = '';
  let targetSlot = '';
  try {
    const body = (await request.json().catch(() => ({}))) as { email?: string; slot?: string };
    targetEmail = body.email?.trim().toLowerCase() ?? '';
    targetSlot = body.slot?.trim() ?? '';
  } catch {
    // Empty body disconnects all
  }

  const clearHeaders: string[] = [];
  for (const slot of SESSION_SLOTS) {
    const session = decryptSession(cookies[slot]);
    const matchAll = !targetEmail && !targetSlot;
    const matchEmail = Boolean(targetEmail && session?.email.toLowerCase() === targetEmail);
    const matchSlot = Boolean(targetSlot && slot === targetSlot);
    if (matchAll || matchEmail || matchSlot) {
      if (session?.accessToken) {
        void fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(session.accessToken)}`, {
          method: 'POST',
        }).catch(() => undefined);
      }
      clearHeaders.push(buildCookieHeader(slot, '', 0, secure));
    }
  }

  return jsonResponse({ ok: true }, 200, clearHeaders);
}
