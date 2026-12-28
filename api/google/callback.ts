// GET /api/google/callback — exchanges OAuth code and stores encrypted HttpOnly cookie in the right account slot.
import {
  buildCookieHeader,
  encryptSession,
  getClientCreds,
  getRedirectUri,
  getRequestOrigin,
  isGoogleConfigured,
  isHttpsRequest,
  parseCookies,
  pickTargetSlotForEmail,
  safeEqual,
  STATE_COOKIE,
} from '../_googleAuth.js';

function redirectWith(origin: string, query: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: `${origin}/?${query}`, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

export async function GET(request: Request): Promise<Response> {
  const origin = getRequestOrigin(request);
  const secure = isHttpsRequest(request);
  const clearState = buildCookieHeader(STATE_COOKIE, '', 0, secure);

  if (!isGoogleConfigured()) {
    return redirectWith(origin, 'google=unconfigured', [clearState]);
  }

  const url = new URL(request.url);
  const errParam = url.searchParams.get('error');
  if (errParam) {
    return redirectWith(origin, `google=error&reason=${encodeURIComponent(errParam)}`, [clearState]);
  }

  const code = url.searchParams.get('code') ?? '';
  const state = url.searchParams.get('state') ?? '';
  const cookies = parseCookies(request);
  const expectedState = cookies[STATE_COOKIE] ?? '';

  if (!code || !state || !expectedState || !safeEqual(state, expectedState)) {
    return redirectWith(origin, 'google=error&reason=invalid_state', [clearState]);
  }

  const { clientId, clientSecret } = getClientCreds();
  try {
    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getRedirectUri(request),
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenResp.ok) {
      return redirectWith(origin, 'google=error&reason=token_exchange_failed', [clearState]);
    }

    const tok = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!tok.access_token || !tok.refresh_token) {
      return redirectWith(origin, 'google=error&reason=missing_refresh_token', [clearState]);
    }

    const userResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    const userJson = userResp.ok ? ((await userResp.json()) as { email?: string }) : {};
    const email = userJson.email || 'Google account';

    const targetSlot = pickTargetSlotForEmail(request, email);
    const sessionVal = encryptSession({
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresAt: Date.now() + (tok.expires_in ?? 3600) * 1000,
      email,
    });

    const sessionCookie = buildCookieHeader(targetSlot, sessionVal, 60 * 60 * 24 * 30, secure);
    return redirectWith(origin, 'google=connected', [clearState, sessionCookie]);
  } catch {
    return redirectWith(origin, 'google=error&reason=server_error', [clearState]);
  }
}
