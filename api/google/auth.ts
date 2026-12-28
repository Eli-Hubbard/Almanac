// GET /api/google/auth — starts Google OAuth 2.0 consent flow for Gmail + Calendar (supports ?mode=add for a 2nd/3rd inbox).
import crypto from 'node:crypto';
import {
  buildCookieHeader,
  getClientCreds,
  getRedirectUri,
  getRequestOrigin,
  GOOGLE_SCOPES,
  isGoogleConfigured,
  isHttpsRequest,
  STATE_COOKIE,
} from '../_googleAuth.js';

export async function GET(request: Request): Promise<Response> {
  if (!isGoogleConfigured()) {
    const origin = getRequestOrigin(request);
    return Response.redirect(`${origin}/?google=unconfigured`, 302);
  }

  const { clientId } = getClientCreds();
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = getRedirectUri(request);

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  // Always show account chooser + consent so users can cleanly add a second Gmail account!
  authUrl.searchParams.set('prompt', 'select_account consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);

  const headers = new Headers({ Location: authUrl.toString(), 'Cache-Control': 'no-store' });
  headers.append(
    'Set-Cookie',
    buildCookieHeader(STATE_COOKIE, state, 600, isHttpsRequest(request))
  );
  return new Response(null, { status: 302, headers });
}
