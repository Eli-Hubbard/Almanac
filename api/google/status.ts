// GET /api/google/status — returns connection state without exposing tokens or secrets.
import {
  getValidSession,
  isGoogleConfigured,
  jsonResponse,
} from '../_googleAuth.js';

export async function GET(request: Request): Promise<Response> {
  if (!isGoogleConfigured()) {
    return jsonResponse({ configured: false, connected: false });
  }
  const auth = await getValidSession(request);
  if (!auth) {
    return jsonResponse({ configured: true, connected: false });
  }
  return jsonResponse(
    { configured: true, connected: true, email: auth.session.email },
    200,
    auth.setCookie ? [auth.setCookie] : []
  );
}
