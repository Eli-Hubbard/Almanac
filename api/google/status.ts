// GET /api/google/status — returns connection state for up to 3 connected Google accounts.
import {
  getAllValidSessions,
  isGoogleConfigured,
  jsonResponse,
} from '../_googleAuth.js';

export async function GET(request: Request): Promise<Response> {
  if (!isGoogleConfigured()) {
    return jsonResponse({ configured: false, connected: false, accounts: [] });
  }
  const { sessions, setCookies } = await getAllValidSessions(request);
  if (sessions.length === 0) {
    return jsonResponse({ configured: true, connected: false, accounts: [] }, 200, setCookies);
  }
  return jsonResponse(
    {
      configured: true,
      connected: true,
      email: sessions[0].session.email,
      accounts: sessions.map((s) => ({ slot: s.slot, email: s.session.email })),
    },
    200,
    setCookies
  );
}
