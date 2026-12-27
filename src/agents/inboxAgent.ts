import { Course, EmailBucket, EmailMessage } from '../types';
import { addDays, dayOfWeekFromKey, diffDays, formatDateShort, formatMin, toDateKey, todayKey } from '../lib/date';
import { escapeRegExp } from '../lib/utils';

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const REPLY_PATTERNS = [
  /\bplease\s+(confirm|reply|respond|let me know|send|rsvp|email back|check in)\b/i,
  /\blet me know\b/i,
  /\bcan you\b/i,
  /\bcould you\b/i,
  /\bwould you\b/i,
  /\bare you (free|able|available|coming)\b/i,
  /\bdo you have\b/i,
  /\bget back to me\b/i,
  /\brsvp\b/i,
  /\bneed your (input|slides|draft|confirmation|preference|answer|vote|signature|availability)\b/i,
  /\bwhat (time|day|topic|slot) works\b/i,
  /\bwhich (option|partner|slot|time)\b/i,
];

const URGENT_PATTERNS = [
  /\btoday\b/i,
  /\btonight\b/i,
  /\basap\b/i,
  /\burgent\b/i,
  /\bby (5|6|11:59|noon|eod|end of day)\b/i,
  /\btomorrow\b/i,
  /\bdeadline\b/i,
  /\bextension\b/i,
  /\bmissing\b/i,
  /\broom change\b/i,
  /\bmoved to\b/i,
  /\bcancel+ed\b/i,
];

function matchCourse(email: EmailMessage, courses: Course[]): Course | undefined {
  if (email.courseId) {
    const exact = courses.find((c) => c.id === email.courseId);
    if (exact) return exact;
  }
  const haystack = `${email.subject} ${email.body} ${email.from} ${email.fromEmail}`.toLowerCase();
  for (const c of courses) {
    const code = c.code.toLowerCase();
    const compactCode = code.replace(/\s+/g, '');
    const dept = code.split(' ')[0];
    const lastName = c.instructor.split(' ').slice(-1)[0]?.toLowerCase() ?? '';
    if (
      haystack.includes(code) ||
      haystack.includes(compactCode) ||
      (lastName.length >= 4 && haystack.includes(lastName)) ||
      (dept.length >= 3 && new RegExp(`(^|[^a-z0-9])${escapeRegExp(dept)}([^a-z0-9]|$)`, 'i').test(haystack) && /class|lab|lecture|exam|essay|problem set|quiz|homework|prof|ta/i.test(haystack))
    ) {
      return c;
    }
  }
  return undefined;
}

function nextDateForWeekday(targetDay: number, baseKey: string): string {
  const cur = dayOfWeekFromKey(baseKey);
  let delta = targetDay - cur;
  if (delta <= 0) delta += 7;
  return addDays(baseKey, delta);
}

export function extractDateFromText(text: string, baseKey = todayKey()): string | null {
  const lower = text.toLowerCase();
  if (/\btoday\b|\btonight\b|\beod\b/.test(lower)) return baseKey;
  if (/\btomorrow\b/.test(lower)) return addDays(baseKey, 1);

  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return iso[0];

  const slash = text.match(/\b(1[0-2]|0?[1-9])\/([12]?\d|3[01])\b/);
  if (slash) {
    const yr = parseInt(baseKey.slice(0, 4), 10);
    const moNum = parseInt(slash[1], 10);
    const daNum = parseInt(slash[2], 10);
    const check = new Date(yr, moNum - 1, daNum, 12, 0, 0);
    if (check.getMonth() === moNum - 1 && check.getDate() === daNum) {
      const candidate = `${yr}-${String(moNum).padStart(2, '0')}-${String(daNum).padStart(2, '0')}`;
      return diffDays(baseKey, candidate) < -30
        ? `${yr + 1}-${String(moNum).padStart(2, '0')}-${String(daNum).padStart(2, '0')}`
        : candidate;
    }
  }

  const monthMatch = lower.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  if (monthMatch) {
    const mMap: Record<string, string> = {
      jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03',
      apr: '04', april: '04', may: '05', jun: '06', june: '06', jul: '07', july: '07',
      aug: '08', august: '08', sep: '09', sept: '09', september: '09', oct: '10', october: '10',
      nov: '11', november: '11', dec: '12', december: '12',
    };
    const yr = parseInt(baseKey.slice(0, 4), 10);
    const moStr = mMap[monthMatch[1]];
    const daNum = parseInt(monthMatch[2], 10);
    const moNum = parseInt(moStr, 10);
    const check = new Date(yr, moNum - 1, daNum, 12, 0, 0);
    if (check.getMonth() === moNum - 1 && check.getDate() === daNum) {
      const candidate = `${yr}-${moStr}-${String(daNum).padStart(2, '0')}`;
      return diffDays(baseKey, candidate) < -30
        ? `${yr + 1}-${moStr}-${String(daNum).padStart(2, '0')}`
        : candidate;
    }
  }

  // Require full "saturday" or preposition before 3-letter "sat" to avoid matching past tense of "sit"
  const wdMatch = lower.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|wed|thurs|thur|thu|fri)\b|\b(?:on|by|this|next)\s+(sat)\b/);
  const wdToken = wdMatch?.[1] ?? wdMatch?.[2];
  if (wdToken && WEEKDAY_MAP[wdToken] !== undefined) {
    return nextDateForWeekday(WEEKDAY_MAP[wdToken], baseKey);
  }

  return null;
}

function extractTimeRange(text: string): { startMin: number; endMin: number; sentence: string } | null {
  const chunks = text.split(/(?<=[.!?])\s+|\n+/);
  const scanRange = (s: string) => {
    const rangeMatch = s.match(
      /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i
    );
    if (rangeMatch) {
      const sH = parseInt(rangeMatch[1], 10);
      const sM = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : 0;
      const eH = parseInt(rangeMatch[4], 10);
      const eM = rangeMatch[5] ? parseInt(rangeMatch[5], 10) : 0;
      const eMer = rangeMatch[6].toLowerCase();
      const sMer = (rangeMatch[3] || eMer).toLowerCase();
      const toMin = (h: number, m: number, mer: string) => {
        let hh = h % 12;
        if (mer === 'pm') hh += 12;
        return hh * 60 + m;
      };
      let startMin = toMin(sH, sM, sMer);
      let endMin = toMin(eH, eM, eMer);
      // Handle "11-1pm" -> 11:00 AM to 1:00 PM
      if (endMin <= startMin && !rangeMatch[3] && eMer === 'pm' && sH >= 7 && sH <= 11) {
        startMin = toMin(sH, sM, 'am');
      }
      if (endMin === 0 && eMer === 'am' && startMin >= 720) {
        endMin = 1440;
      }
      if (endMin > startMin) return { startMin, endMin, sentence: s };
    }

    const single = s.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (single) {
      let hh = parseInt(single[1], 10) % 12;
      const mm = single[2] ? parseInt(single[2], 10) : 0;
      if (single[3].toLowerCase() === 'pm') hh += 12;
      const startMin = hh * 60 + mm;
      return { startMin, endMin: Math.min(1440, startMin + 60), sentence: s };
    }
    return null;
  };

  for (const chunk of chunks) {
    const hit = scanRange(chunk);
    if (hit) return hit;
  }
  return null;
}

function cleanSentences(body: string): string[] {
  return body
    .replace(/\r/g, '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .filter((l) => !/^(hi|hello|hey|dear|good (morning|afternoon|evening)|best|thanks|thank you|regards|sincerely|cheers|sent from|unsubscribe)/i.test(l) || l.length > 42)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((s) => s.replace(/^[-•*]\s*/, '').trim())
    .filter((s) => s.length > 18);
}

const BULK_SENDER_RE =
  /noreply|no-reply|no_reply|donotreply|do-not-reply|do\.not\.reply|bounce|mailer-daemon|postmaster@|digest|newsletter|notification|automated|marketing|promo|promotions|deals@|offers@|updates@|update@|info@|hello@|support@|billing@|receipt|receipts|order@|orders@|shipping@|shipment|store@|shop@|sales@|team@|news@|alerts@|alert@|no-response|canvas@|instructure|calendar-notification|linkedin|github|substack|medium\.com|doordash|ubereats|grubhub|amazon|spotify|netflix|paypal|venmo|stripe|coinbase|robinhood|chase\.com|bankofamerica|wellsfargo|fidelity|tiktok|instagram|facebook|discord|slack|notion|figma|vercel/i;

const BULK_BODY_RE =
  /\bunsubscribe\b|\bopt[- ]?out\b|\bmanage (your )?(email )?preferences\b|\bemail preferences\b|\bview (this email )?(in|online|your browser)\b|\bprivacy policy\b|\bterms (of service|and conditions|of use)\b|\ball rights reserved\b|©\s*20\d{2}|\byou('re| are) receiving this\b|\bpromo code\b|\bdiscount code\b|\b\d{1,2}%\s*off\b|\blimited[- ]time\b|\bfree shipping\b|\bshop now\b|\border confirmation\b|\breceipt for\b|\binvoice\s*#|\btracking number\b|\bverification code\b|\bsecurity alert\b|\bone[- ]time (password|code)\b|\bsign[- ]in attempt\b|\breset your password\b|\bthis is an automated\b|\bdo not reply to this\b|\bplease do not reply\b/i;

function isAutomatedSender(email: EmailMessage, mutedSenders: string[] = []): boolean {
  if (email.isBulk || email.role === 'newsletter') return true;
  const addrLower = email.fromEmail.trim().toLowerCase();
  if (mutedSenders.some((m) => m.toLowerCase() === addrLower)) return true;
  const senderStr = `${email.from} ${email.fromEmail}`.toLowerCase();
  if (BULK_SENDER_RE.test(senderStr)) return true;
  const contentStr = `${email.subject}\n${email.body.slice(0, 2800)}`;
  // Count strong promotional/automated signals inside body/subject
  if (BULK_BODY_RE.test(contentStr)) return true;
  return false;
}

export function analyzeEmail(email: EmailMessage, courses: Course[], mutedSenders: string[] = []): EmailMessage {
  const matchedCourse = matchCourse(email, courses);
  const fullText = `${email.subject}\n${email.body}`;
  const sentences = cleanSentences(email.body);
  const automated = isAutomatedSender(email, mutedSenders);

  const hasQuestion = /\?/.test(email.body);
  const matchedReplyPattern = REPLY_PATTERNS.some((p) => p.test(fullText));
  const urgentHits = automated ? 0 : URGENT_PATTERNS.filter((p) => p.test(fullText)).length;

  let urgency = automated ? 12 : 24;
  if (email.role === 'professor' || email.role === 'advisor') urgency += 26;
  else if (email.role === 'ta' || email.role === 'classmate') urgency += 18;
  else if (email.role === 'club' || email.role === 'admin') urgency += 10;

  if (!automated) {
    if (matchedReplyPattern) urgency += 28;
    if (hasQuestion) urgency += 14;
  }
  urgency += Math.min(24, urgentHits * 9);
  if (automated) urgency = Math.min(urgency, 28);
  if (email.replied || email.done) urgency = Math.min(urgency, 10);
  urgency = Math.max(5, Math.min(99, urgency));

  const needsReply =
    !email.done &&
    !email.replied &&
    !automated &&
    (matchedReplyPattern || (hasQuestion && (email.role !== 'admin' || /\byou\b/i.test(email.body))));

  // Bucket assignment
  let bucket: EmailBucket = 'fyi';
  if (email.done) {
    bucket = 'done';
  } else if (needsReply) {
    bucket = 'reply';
  } else if (matchedCourse || email.role === 'professor' || email.role === 'ta') {
    bucket = 'classes';
  } else if (email.role === 'club' || email.role === 'classmate' || /club|practice|meeting|track|robotics|campus|intramural/i.test(fullText)) {
    bucket = 'campus';
  } else {
    bucket = 'fyi';
  }

  // Summary (prioritize sentence asking for action or first substantive sentence)
  const actionSentence = sentences.find((s) => /\?|please|remember|moved|deadline|due|cancel|bring|submit|confirm/i.test(s));
  const rawSummary = actionSentence || sentences[0] || email.subject;
  const summary = rawSummary.length > 138 ? rawSummary.slice(0, 135).trimEnd() + '…' : rawSummary;

  // Bullets: up to 3 distinct concise takeaways
  const bullets: string[] = [];
  for (const s of sentences) {
    if (bullets.length >= 3) break;
    if (s === rawSummary) continue;
    if (/(due|deadline|room|hall|pm|am|submit|bring|draft|read|quiz|exam|lab|confirm|rsvp|attach|cancel|moved|hours|meeting)/i.test(s)) {
      bullets.push(s.length > 110 ? s.slice(0, 107).trimEnd() + '…' : s);
    }
  }
  if (bullets.length === 0 && sentences.length > 1) {
    bullets.push(sentences[1].length > 110 ? sentences[1].slice(0, 107).trimEnd() + '…' : sentences[1]);
  }

  // Date & Event extraction anchored to email.receivedAt (not today)
  const receivedDate = new Date(email.receivedAt);
  const anchorKey = Number.isNaN(receivedDate.getTime()) ? todayKey() : toDateKey(receivedDate);
  const detectedDue = extractDateFromText(fullText, anchorKey);
  const timeRange = extractTimeRange(email.body);
  let detectedEvent: EmailMessage['detectedEvent'] = null;
  if (timeRange) {
    const eventDate = extractDateFromText(timeRange.sentence, anchorKey) ?? detectedDue;
    if (eventDate) {
      const locMatch = timeRange.sentence.match(/\b(?:in|at)\s+([A-Z][A-Za-z]+\s+(?:Hall|Room|Lab|Center|Library|Gym|Commons|Bldg|Sci)\s*[A-Z0-9-]*)/)
        ?? email.body.match(/\b(?:in|at)\s+([A-Z][A-Za-z]+\s+(?:Hall|Room|Lab|Center|Library|Gym|Commons|Bldg|Sci)\s*[A-Z0-9-]*)/);
      detectedEvent = {
        title: email.subject.replace(/^(re|fwd):\s*/i, '').trim().slice(0, 48),
        date: eventDate,
        startMin: timeRange.startMin,
        endMin: timeRange.endMin,
        location: locMatch?.[1],
      };
    }
  }

  // Suggested task extraction
  let suggestedTaskTitle: string | null = null;
  if (needsReply) {
    suggestedTaskTitle = `Reply to ${email.from.split(' ')[0]}: ${email.subject.replace(/^(re|fwd):\s*/i, '').slice(0, 42)}`;
  } else if (/submit|turn in|bring|read|complete|upload|review|finish/i.test(fullText)) {
    suggestedTaskTitle = `${matchedCourse ? matchedCourse.code + ' — ' : ''}${email.subject.replace(/^(re|fwd):\s*/i, '').slice(0, 46)}`;
  }

  // Reason explanation
  let reason = 'No reply expected — informational note.';
  if (email.replied) {
    reason = 'You already replied to this thread.';
  } else if (email.done) {
    reason = 'Marked done.';
  } else if (needsReply) {
    const parts: string[] = [];
    if (matchedReplyPattern) parts.push('direct response requested');
    else if (hasQuestion) parts.push('contains a direct question');
    if (detectedDue) parts.push(`mentions ${formatDateShort(detectedDue)}`);
    if (email.role === 'professor' || email.role === 'advisor') parts.push(`from ${email.role}`);
    reason = `Needs reply — ${parts.join(', ')}.`;
  } else if (bucket === 'classes') {
    reason = matchedCourse ? `Filed under ${matchedCourse.code} updates.` : 'Course announcement.';
  } else if (bucket === 'campus') {
    reason = 'Club or campus update; no direct question for you.';
  }

  return {
    ...email,
    courseId: matchedCourse?.id ?? email.courseId,
    bucket,
    needsReply,
    urgencyScore: urgency,
    summary,
    bullets,
    reason,
    detectedDue,
    detectedEvent,
    suggestedTaskTitle,
  };
}

export function analyzeInbox(emails: EmailMessage[], courses: Course[], mutedSenders: string[] = []): EmailMessage[] {
  return emails.map((e) => analyzeEmail(e, courses, mutedSenders));
}

export type ReplyTone = 'brief' | 'warm' | 'extension';

export function buildDraftReply(
  email: EmailMessage,
  tone: ReplyTone,
  studentName = 'Alex'
): string {
  const firstName = email.from.replace(/^(Dr\.|Prof\.|Professor|Coach)\s+/i, '').split(' ')[0] || 'there';
  const greetingName = /^(Dr\.|Prof\.|Professor|Coach)\s+/i.test(email.from)
    ? email.from.split(' ').slice(0, 2).join(' ')
    : firstName;
  const cleanSubj = email.subject.replace(/^(re|fwd):\s*/i, '').trim();

  if (tone === 'extension') {
    return `Hi ${greetingName},\n\nThanks for the note about ${cleanSubj.toLowerCase()}. I have two deadlines landing on the same day and want to give this solid work. Would it be possible to turn it in 24 hours later?\n\nNo problem if the original deadline is firm—just let me know what works best.\n\nBest,\n${studentName}`;
  }

  if (tone === 'warm') {
    const line = email.detectedEvent
      ? `I have ${formatDateShort(email.detectedEvent.date)} at ${formatMin(email.detectedEvent.startMin)} marked on my calendar and I'll be there.`
      : `I read through the details and will take care of my end right away.`;
    return `Hi ${greetingName},\n\nThanks for reaching out about ${cleanSubj}. ${line}\n\nLet me know if there's anything else I should prep beforehand.\n\nBest,\n${studentName}`;
  }

  // brief
  const questionSentence = email.body
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .find((s) => s.endsWith('?') && s.length > 10);
  const directLine = email.detectedEvent
    ? `Confirmed for ${formatDateShort(email.detectedEvent.date)} at ${formatMin(email.detectedEvent.startMin)}.`
    : questionSentence
    ? `Re: "${questionSentence.length > 72 ? questionSentence.slice(0, 69).trimEnd() + '…' : questionSentence}" — [fill in your answer here].`
    : `Confirmed, thanks for the heads-up. I'll handle it before the deadline.`;

  return `Hi ${greetingName},\n\n${directLine}\n\nThanks,\n${studentName}`;
}

export function answerInboxQuery(
  query: string,
  emails: EmailMessage[],
  courses: Course[]
): { text: string; emailAction?: { emailId: string; label: string } } {
  const q = query.toLowerCase();
  const active = emails.filter((e) => !e.done);
  const replyList = active
    .filter((e) => e.needsReply)
    .sort((a, b) => (b.urgencyScore ?? 0) - (a.urgencyScore ?? 0));

  // Draft request targeting a person/subject
  if (/draft|write a reply|respond to|reply to/i.test(q)) {
    const target = active.find((e) => {
      const fromParts = e.from.toLowerCase().split(/\s+/);
      return fromParts.some((p) => p.length > 2 && q.includes(p)) ||
        e.subject.toLowerCase().split(/\s+/).some((w) => w.length > 4 && q.includes(w));
    }) || replyList[0];

    if (target) {
      const tone: ReplyTone = /extension|delay|extra day|later/i.test(q)
        ? 'extension'
        : /warm|friendly|polite/i.test(q)
        ? 'warm'
        : 'brief';
      const draft = buildDraftReply(target, tone);
      return {
        text: `Draft reply to ${target.from} ("${target.subject}"):\n\n${draft}`,
        emailAction: { emailId: target.id, label: 'Open email to edit & send' },
      };
    }
  }

  // Course-specific query
  const courseHit = courses.find((c) => {
    const code = c.code.toLowerCase();
    const dept = code.split(' ')[0];
    const nameWord = c.name.toLowerCase().split(' ')[0];
    return q.includes(code) || q.includes(dept) || (nameWord.length > 3 && q.includes(nameWord));
  });
  if (courseHit) {
    const hits = active.filter((e) => e.courseId === courseHit.id);
    if (hits.length === 0) {
      return { text: `No active emails found for ${courseHit.code} (${courseHit.name}).` };
    }
    const lines = hits.map(
      (e) => `• ${e.from} — "${e.subject}"${e.needsReply ? ' [NEEDS REPLY]' : ''}\n  ${e.summary}`
    );
    return {
      text: `${hits.length} active email${hits.length === 1 ? '' : 's'} for ${courseHit.code}:\n\n${lines.join('\n\n')}`,
      emailAction: { emailId: hits[0].id, label: `Open "${hits[0].subject.slice(0, 30)}"` },
    };
  }

  // Urgent / need reply
  if (/reply|urgent|answer|respond|waiting|priority|need/i.test(q)) {
    if (replyList.length === 0) {
      return { text: 'Inbox is clear — zero active emails need a reply right now.' };
    }
    const lines = replyList.map(
      (e, i) =>
        `${i + 1}. ${e.from} — "${e.subject}" (${e.urgencyScore}/100)\n   ${e.summary}`
    );
    return {
      text: `${replyList.length} email${replyList.length === 1 ? '' : 's'} waiting on a reply:\n\n${lines.join('\n\n')}`,
      emailAction: { emailId: replyList[0].id, label: `Jump to #1 (${replyList[0].from.split(' ')[0]})` },
    };
  }

  // General summary
  const classesCount = active.filter((e) => e.bucket === 'classes').length;
  const campusCount = active.filter((e) => e.bucket === 'campus').length;
  const fyiCount = active.filter((e) => e.bucket === 'fyi').length;
  const topLines = [...replyList, ...active.filter((e) => !e.needsReply)]
    .slice(0, 4)
    .map((e) => `• [${e.needsReply ? 'REPLY' : (e.bucket ?? 'fyi').toUpperCase()}] ${e.from}: ${e.summary}`);

  return {
    text: `Inbox snapshot (${active.length} active): ${replyList.length} need a reply, ${classesCount} class updates, ${campusCount} campus/clubs, ${fyiCount} FYI.\n\n${topLines.join('\n')}`,
    emailAction: replyList[0] ? { emailId: replyList[0].id, label: 'Start replying' } : undefined,
  };
}

export async function optionalGeminiText(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  if (!apiKey || !apiKey.trim()) return null;
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 15000);
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model || 'gemini-2.0-flash'
    )}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 500 },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const out = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return typeof out === 'string' && out.trim() ? out.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
