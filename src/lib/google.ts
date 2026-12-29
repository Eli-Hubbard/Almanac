export interface GoogleAccountInfo {
  slot: string;
  email: string;
}

export interface DiscoveredGoogleCalendar {
  id: string;
  name: string;
  accountEmail: string;
  primary: boolean;
  hidden: boolean;
  readOnly: boolean;
  eventCount: number;
}

export interface GoogleConnectionStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
  accounts?: GoogleAccountInfo[];
}

export interface RawGmailItem {
  gmailMessageId: string;
  gmailThreadId: string;
  gmailRfcMessageId?: string;
  accountEmail?: string;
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
  accountEmail?: string;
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
    if (!r.ok) return { configured: false, connected: false, accounts: [] };
    return (await r.json()) as GoogleConnectionStatus;
  } catch {
    return { configured: false, connected: false, accounts: [] };
  }
}

export async function disconnectGoogle(email?: string): Promise<void> {
  await fetch('/api/google/disconnect', {
    method: 'POST',
    credentials: 'include',
    headers: email ? { 'Content-Type': 'application/json' } : undefined,
    body: email ? JSON.stringify({ email }) : undefined,
  }).catch(() => undefined);
}

export async function syncGmailInbox(): Promise<{
  emails: RawGmailItem[];
  email: string;
  accounts: GoogleAccountInfo[];
}> {
  const r = await fetch('/api/google/gmail', { credentials: 'include' });
  const data = (await r.json().catch(() => ({}))) as {
    emails?: RawGmailItem[];
    email?: string;
    accounts?: GoogleAccountInfo[];
    error?: string;
  };
  if (!r.ok) throw new Error(data.error || `Gmail sync failed (HTTP ${r.status}).`);
  return {
    emails: data.emails ?? [],
    email: data.email ?? '',
    accounts: data.accounts ?? (data.email ? [{ slot: 'almanac_g_session', email: data.email }] : []),
  };
}

export async function sendGmailReply(payload: {
  accountEmail?: string;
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
  gmailMessageId: string,
  accountEmail?: string
): Promise<void> {
  const r = await fetch('/api/google/gmail', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, gmailMessageId, accountEmail }),
  });
  if (!r.ok) {
    const data = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Gmail update failed (HTTP ${r.status}).`);
  }
}

export async function syncGoogleCalendar(): Promise<{
  events: RawGoogleEventItem[];
  calendars: DiscoveredGoogleCalendar[];
  email: string;
  accounts: GoogleAccountInfo[];
  calendarsSynced?: number;
  sharedCalendarsUnavailable?: boolean;
}> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const query = tz ? `?timeZone=${encodeURIComponent(tz)}` : '';
  const r = await fetch(`/api/google/calendar${query}`, { credentials: 'include' });
  const data = (await r.json().catch(() => ({}))) as {
    events?: RawGoogleEventItem[];
    calendars?: DiscoveredGoogleCalendar[];
    email?: string;
    accounts?: GoogleAccountInfo[];
    calendarsSynced?: number;
    sharedCalendarsUnavailable?: boolean;
    error?: string;
  };
  if (!r.ok) throw new Error(data.error || `Google Calendar sync failed (HTTP ${r.status}).`);
  return {
    events: data.events ?? [],
    calendars: data.calendars ?? [],
    email: data.email ?? '',
    accounts: data.accounts ?? (data.email ? [{ slot: 'almanac_g_session', email: data.email }] : []),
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
  googleCalendarId?: string,
  accountEmail?: string
): Promise<{ googleEventId?: string; googleCalendarId?: string; accountEmail?: string }> {
  const r = await fetch('/api/google/calendar', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      googleEventId,
      googleCalendarId,
      accountEmail,
      timeZone: browserTimeZone(),
      event,
    }),
  });
  const data = (await r.json().catch(() => ({}))) as {
    googleEventId?: string;
    googleCalendarId?: string;
    accountEmail?: string;
    error?: string;
  };
  if (!r.ok) throw new Error(data.error || `Google Calendar update failed (HTTP ${r.status}).`);
  return {
    googleEventId: data.googleEventId,
    googleCalendarId: data.googleCalendarId,
    accountEmail: data.accountEmail,
  };
}

export async function deleteGoogleEvent(
  googleEventId: string,
  googleCalendarId?: string,
  accountEmail?: string
): Promise<void> {
  const r = await fetch('/api/google/calendar', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete', googleEventId, googleCalendarId, accountEmail }),
  });
  if (!r.ok) {
    const data = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Google Calendar delete failed (HTTP ${r.status}).`);
  }
}
