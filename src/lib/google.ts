export interface GoogleConnectionStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
}

export interface RawGmailItem {
  gmailMessageId: string;
  gmailThreadId: string;
  gmailRfcMessageId?: string;
  from: string;
  fromEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
  unread: boolean;
  isBulk?: boolean;
}

export interface RawGoogleEventItem {
  googleEventId: string;
  googleCalendarId?: string;
  calendarName?: string;
  readOnly?: boolean;
  title: string;
  date: string;
  startMin: number;
  endMin: number;
  location?: string;
  notes?: string;
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export async function getGoogleStatus(): Promise<GoogleConnectionStatus> {
  try {
    const r = await fetch('/api/google/status', { credentials: 'include' });
    if (!r.ok) return { configured: false, connected: false };
    return (await r.json()) as GoogleConnectionStatus;
  } catch {
    return { configured: false, connected: false };
  }
}

export async function disconnectGoogle(): Promise<void> {
  await fetch('/api/google/disconnect', {
    method: 'POST',
    credentials: 'include',
  }).catch(() => undefined);
}

export async function syncGmailInbox(): Promise<{ emails: RawGmailItem[]; email: string }> {
  const r = await fetch('/api/google/gmail', { credentials: 'include' });
  const data = (await r.json().catch(() => ({}))) as { emails?: RawGmailItem[]; email?: string; error?: string };
  if (!r.ok) throw new Error(data.error || `Gmail sync failed (HTTP ${r.status}).`);
  return { emails: data.emails ?? [], email: data.email ?? '' };
}

export async function sendGmailReply(payload: {
  gmailMessageId?: string;
  gmailThreadId?: string;
  to: string;
  subject: string;
  replyBody: string;
  inReplyTo?: string;
  archiveAfter?: boolean;
}): Promise<void> {
  const r = await fetch('/api/google/gmail', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'send', ...payload }),
  });
  const data = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(data.error || `Could not send email (HTTP ${r.status}).`);
}

export async function modifyGmailMessage(
  action: 'archive' | 'markRead',
  gmailMessageId: string
): Promise<void> {
  const r = await fetch('/api/google/gmail', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, gmailMessageId }),
  });
  if (!r.ok) {
    const data = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Gmail update failed (HTTP ${r.status}).`);
  }
}

export async function syncGoogleCalendar(): Promise<{
  events: RawGoogleEventItem[];
  email: string;
  calendarsSynced?: number;
  sharedCalendarsUnavailable?: boolean;
}> {
  const r = await fetch('/api/google/calendar', { credentials: 'include' });
  const data = (await r.json().catch(() => ({}))) as {
    events?: RawGoogleEventItem[];
    email?: string;
    calendarsSynced?: number;
    sharedCalendarsUnavailable?: boolean;
    error?: string;
  };
  if (!r.ok) throw new Error(data.error || `Google Calendar sync failed (HTTP ${r.status}).`);
  return {
    events: data.events ?? [],
    email: data.email ?? '',
    calendarsSynced: data.calendarsSynced,
    sharedCalendarsUnavailable: data.sharedCalendarsUnavailable,
  };
}

export async function upsertGoogleEvent(
  action: 'create' | 'update',
  event: {
    title: string;
    date: string;
    startMin: number;
    endMin: number;
    location?: string;
    notes?: string;
  },
  googleEventId?: string,
  googleCalendarId?: string
): Promise<string | undefined> {
  const r = await fetch('/api/google/calendar', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      googleEventId,
      googleCalendarId,
      timeZone: browserTimeZone(),
      event,
    }),
  });
  const data = (await r.json().catch(() => ({}))) as { googleEventId?: string; error?: string };
  if (!r.ok) throw new Error(data.error || `Google Calendar update failed (HTTP ${r.status}).`);
  return data.googleEventId;
}

export async function deleteGoogleEvent(
  googleEventId: string,
  googleCalendarId?: string
): Promise<void> {
  const r = await fetch('/api/google/calendar', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete', googleEventId, googleCalendarId }),
  });
  if (!r.ok) {
    const data = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Google Calendar delete failed (HTTP ${r.status}).`);
  }
}
