// GET /api/google/gmail — fetches recent inbox messages across ALL connected Google accounts.
// POST /api/google/gmail — sends real replies, archives threads, or marks messages read from the matching account.
import { getAllValidSessions, getValidSession, jsonResponse } from '../_googleAuth.js';

const SAFE_ID_RE = /^[A-Za-z0-9_-]+$/;
const MAX_MESSAGES_PER_ACCOUNT = 25;

interface GmailHeader {
  name?: string;
  value?: string;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

interface GmailMessagePayload {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: {
    mimeType?: string;
    headers?: GmailHeader[];
    body?: { data?: string };
    parts?: GmailPart[];
  };
}

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const hit = headers.find((h) => h.name?.toLowerCase() === name.toLowerCase());
  return hit?.value?.trim() ?? '';
}

function sanitizeHeader(v: string): string {
  return v.replace(/[\r\n]+/g, ' ').trim();
}

function parseFromHeader(raw: string): { from: string; fromEmail: string } {
  const angleMatch = raw.match(/^(.*?)\s*<([^>]+)>$/);
  if (angleMatch) {
    const name = angleMatch[1].replace(/^"|"$/g, '').trim() || angleMatch[2].trim();
    return { from: name, fromEmail: angleMatch[2].trim() };
  }
  const clean = raw.trim();
  return { from: clean || 'Sender', fromEmail: clean || 'unknown@gmail.com' };
}

function decodeBase64Url(data: string): string {
  try {
    return Buffer.from(data, 'base64url').toString('utf8');
  } catch {
    return '';
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractBody(part: GmailPart | undefined): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return decodeBase64Url(part.body.data).trim();
  }
  if (part.parts && part.parts.length > 0) {
    for (const sub of part.parts) {
      if (sub.mimeType === 'text/plain' && sub.body?.data) {
        return decodeBase64Url(sub.body.data).trim();
      }
    }
    for (const sub of part.parts) {
      const nested = extractBody(sub);
      if (nested) return nested;
    }
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return stripHtml(decodeBase64Url(part.body.data));
  }
  if (part.body?.data) {
    const raw = decodeBase64Url(part.body.data);
    return raw.includes('<') && raw.includes('>') ? stripHtml(raw) : raw.trim();
  }
  return '';
}

export async function GET(request: Request): Promise<Response> {
  const { sessions, setCookies } = await getAllValidSessions(request);
  if (sessions.length === 0) {
    return jsonResponse({ error: 'Not connected to Google.' }, 401, setCookies);
  }

  try {
    const perAccount = await Promise.all(
      sessions.map(async (acct) => {
        const bearer = { Authorization: `Bearer ${acct.session.accessToken}` };
        const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
        listUrl.searchParams.set('q', 'in:inbox');
        listUrl.searchParams.set('maxResults', String(MAX_MESSAGES_PER_ACCOUNT));

        const listResp = await fetch(listUrl.toString(), { headers: bearer });
        if (!listResp.ok) return [];
        const listJson = (await listResp.json()) as { messages?: Array<{ id: string }> };
        const ids = (listJson.messages ?? []).map((m) => m.id).filter((id) => SAFE_ID_RE.test(id));

        const details = await Promise.all(
          ids.map(async (id) => {
            const r = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`,
              { headers: bearer }
            );
            if (!r.ok) return null;
            return (await r.json()) as GmailMessagePayload;
          })
        );

        return details
          .filter((m): m is GmailMessagePayload => Boolean(m))
          .map((m) => {
            const headers = m.payload?.headers;
            const { from, fromEmail } = parseFromHeader(getHeader(headers, 'From'));
            const subject = getHeader(headers, 'Subject') || '(no subject)';
            const rfcId = getHeader(headers, 'Message-ID');
            const dateHeader = getHeader(headers, 'Date');
            const internalMs = Number(m.internalDate || 0);
            const receivedAt = internalMs
              ? new Date(internalMs).toISOString()
              : dateHeader && !Number.isNaN(Date.parse(dateHeader))
                ? new Date(dateHeader).toISOString()
                : new Date().toISOString();
            const body = (extractBody(m.payload) || m.snippet || '').slice(0, 6000);
            const labelIds = m.labelIds ?? [];
            const unread = labelIds.includes('UNREAD');
            const listUnsub = getHeader(headers, 'List-Unsubscribe');
            const precedence = getHeader(headers, 'Precedence').toLowerCase();
            const autoSub = getHeader(headers, 'Auto-Submitted').toLowerCase();
            const isBulk =
              Boolean(listUnsub) ||
              /bulk|list|junk/.test(precedence) ||
              Boolean(autoSub && autoSub !== 'no') ||
              labelIds.some((l) =>
                l === 'CATEGORY_PROMOTIONS' ||
                l === 'CATEGORY_SOCIAL' ||
                l === 'CATEGORY_UPDATES' ||
                l === 'CATEGORY_FORUMS' ||
                l === 'SPAM'
              );

            return {
              gmailMessageId: m.id,
              gmailThreadId: m.threadId,
              gmailRfcMessageId: rfcId || undefined,
              accountEmail: acct.session.email,
              from,
              fromEmail,
              subject,
              body,
              receivedAt,
              unread,
              isBulk,
            };
          });
      })
    );

    const emails = perAccount
      .flat()
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

    return jsonResponse(
      {
        emails,
        email: sessions[0].session.email,
        accounts: sessions.map((s) => ({ slot: s.slot, email: s.session.email })),
      },
      200,
      setCookies
    );
  } catch {
    return jsonResponse({ error: 'Could not reach Gmail right now.' }, 502, setCookies);
  }
}

export async function POST(request: Request): Promise<Response> {
  let body: {
    action?: string;
    accountEmail?: string;
    gmailMessageId?: string;
    gmailThreadId?: string;
    to?: string;
    subject?: string;
    replyBody?: string;
    inReplyTo?: string;
    archiveAfter?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request.' }, 400);
  }

  const auth = await getValidSession(request, body.accountEmail);
  if (!auth) {
    return jsonResponse({ error: 'Connected Google account not found.' }, 401);
  }
  const cookies = auth.setCookies;
  const bearer = {
    Authorization: `Bearer ${auth.session.accessToken}`,
    'Content-Type': 'application/json',
  };

  const action = body.action;

  if (action === 'archive' || action === 'markRead') {
    const id = body.gmailMessageId ?? '';
    if (!SAFE_ID_RE.test(id)) {
      return jsonResponse({ error: 'Invalid Gmail message ID.' }, 400, cookies);
    }
    const removeLabelIds = action === 'archive' ? ['INBOX', 'UNREAD'] : ['UNREAD'];
    const resp = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}/modify`,
      {
        method: 'POST',
        headers: bearer,
        body: JSON.stringify({ removeLabelIds }),
      }
    );
    if (!resp.ok) {
      return jsonResponse({ error: `Gmail returned HTTP ${resp.status}.` }, 502, cookies);
    }
    return jsonResponse({ ok: true }, 200, cookies);
  }

  if (action === 'send') {
    const to = sanitizeHeader(body.to ?? '');
    const rawSubj = sanitizeHeader(body.subject ?? '');
    const subj = /^re:/i.test(rawSubj) ? rawSubj : `Re: ${rawSubj}`;
    const replyBody = (body.replyBody ?? '').trim();
    const inReplyTo = sanitizeHeader(body.inReplyTo ?? '');
    const threadId = body.gmailThreadId && SAFE_ID_RE.test(body.gmailThreadId) ? body.gmailThreadId : undefined;

    if (!to || !replyBody) {
      return jsonResponse({ error: 'Recipient and message body are required.' }, 400, cookies);
    }
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) {
      return jsonResponse({ error: 'Invalid recipient email address.' }, 400, cookies);
    }
    if (replyBody.length > 50_000) {
      return jsonResponse({ error: 'Reply body exceeds maximum length (50,000 characters).' }, 400, cookies);
    }

    const lines = [
      `To: ${to}`,
      `From: ${sanitizeHeader(auth.session.email)}`,
      `Subject: =?UTF-8?B?${Buffer.from(subj, 'utf8').toString('base64')}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
    ];
    if (inReplyTo) {
      lines.push(`In-Reply-To: ${inReplyTo}`);
      lines.push(`References: ${inReplyTo}`);
    }
    lines.push('', replyBody);

    const rawMime = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
    const sendResp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: bearer,
      body: JSON.stringify(threadId ? { raw: rawMime, threadId } : { raw: rawMime }),
    });
    if (!sendResp.ok) {
      return jsonResponse(
        { error: `Could not send reply via Gmail (HTTP ${sendResp.status}).` },
        502,
        cookies
      );
    }

    if (body.archiveAfter !== false && body.gmailMessageId && SAFE_ID_RE.test(body.gmailMessageId)) {
      void fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${body.gmailMessageId}/modify`,
        {
          method: 'POST',
          headers: bearer,
          body: JSON.stringify({ removeLabelIds: ['INBOX', 'UNREAD'] }),
        }
      ).catch(() => undefined);
    }

    return jsonResponse({ ok: true, accountEmail: auth.session.email }, 200, cookies);
  }

  return jsonResponse({ error: 'Unsupported Gmail action.' }, 400, cookies);
}
