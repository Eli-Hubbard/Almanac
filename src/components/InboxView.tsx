import React, { useEffect, useState } from 'react';
import { CalendarEvent, Course, EmailBucket, EmailMessage } from '../types';
import { buildDraftReply, ReplyTone } from '../agents/inboxAgent';
import { formatDateShort, formatMin, formatTimestamp } from '../lib/date';
import { IconArrowLeft, IconCheck, IconPlus, IconRefresh, IconSend, IconX } from './Icons';
import type { GoogleConnectionStatus } from '../lib/google';

interface InboxViewProps {
  studentName: string;
  courses: Course[];
  emails: EmailMessage[];
  selectedEmailId: string | null;
  autoOpenComposer?: boolean;
  onClearAutoComposer?: () => void;
  showAssistants: boolean;
  modalsOpen?: boolean;
  googleStatus?: GoogleConnectionStatus;
  gmailSyncing?: boolean;
  replySending?: boolean;
  onSyncGmail?: () => void;
  onOpenGoogleSettings?: () => void;
  onSelectEmail: (id: string | null) => void;
  onMarkDone: (id: string) => void;
  onSnooze: (id: string) => void;
  onNotReply?: (id: string) => void;
  onSendReply: (id: string, body: string) => void;
  onCreateTaskFromEmail: (email: EmailMessage) => void;
  onCreateEventFromEmail: (preset: Partial<CalendarEvent>) => void;
  onImportEmail: (raw: { from: string; fromEmail: string; subject: string; body: string }) => void;
  onRescanInbox: () => void;
  onOpenInboxAgent: (prompt?: string) => void;
}

const BUCKETS: Array<{ id: EmailBucket; label: string }> = [
  { id: 'reply', label: 'Reply' },
  { id: 'classes', label: 'Classes' },
  { id: 'campus', label: 'Campus' },
  { id: 'fyi', label: 'FYI' },
  { id: 'done', label: 'Done' },
];

export const InboxView: React.FC<InboxViewProps> = ({
  studentName,
  courses,
  emails,
  selectedEmailId,
  autoOpenComposer = false,
  onClearAutoComposer,
  showAssistants,
  modalsOpen = false,
  googleStatus,
  gmailSyncing = false,
  replySending = false,
  onSyncGmail,
  onOpenGoogleSettings,
  onSelectEmail,
  onMarkDone,
  onSnooze,
  onNotReply,
  onSendReply,
  onCreateTaskFromEmail,
  onCreateEventFromEmail,
  onImportEmail,
  onRescanInbox,
  onOpenInboxAgent,
}) => {
  const [bucket, setBucket] = useState<EmailBucket>('reply');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [tone, setTone] = useState<ReplyTone>('brief');
  const [draft, setDraft] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [impFrom, setImpFrom] = useState('');
  const [impAddr, setImpAddr] = useState('');
  const [impSubj, setImpSubj] = useState('');
  const [impBody, setImpBody] = useState('');
  const [copied, setCopied] = useState(false);

  const connectedAccounts = googleStatus?.accounts ?? [];
  const multiAccountEmails = Array.from(
    new Set([
      ...connectedAccounts.map((a) => a.email),
      ...emails.map((e) => e.accountEmail).filter((x): x is string => Boolean(x)),
    ])
  );
  const showAccountFilter = multiAccountEmails.length > 1;
  const scopedEmails =
    accountFilter === 'all'
      ? emails
      : emails.filter((e) => (e.accountEmail ?? '').toLowerCase() === accountFilter.toLowerCase());

  const countBucket = (b: EmailBucket) =>
    scopedEmails.filter((e) => (b === 'done' ? e.done : !e.done && e.bucket === b)).length;

  const list = scopedEmails
    .filter((e) => (bucket === 'done' ? e.done : !e.done && e.bucket === bucket))
    .sort((a, b) => (b.urgencyScore ?? 0) - (a.urgencyScore ?? 0));

  const selected = emails.find((e) => e.id === selectedEmailId) ?? null;

  // Auto-switch bucket if selected email lives in a different bucket
  useEffect(() => {
    if (selected) {
      const targetBucket = selected.done ? 'done' : selected.bucket ?? 'fyi';
      if (targetBucket !== bucket) setBucket(targetBucket);
    }
  }, [selected?.id]);

  // Reset draft when switching emails (unless navigated directly via Reply button)
  useEffect(() => {
    setCopied(false);
    if (selected) {
      setDraft(buildDraftReply(selected, tone, studentName));
      if (autoOpenComposer) {
        setComposerOpen(true);
        onClearAutoComposer?.();
      } else {
        setComposerOpen(false);
      }
    } else {
      setComposerOpen(false);
      setDraft('');
    }
  }, [selected?.id, autoOpenComposer]);

  // Close import modal on Escape
  useEffect(() => {
    if (!importOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setImportOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [importOpen]);

  // Keyboard triage shortcuts (Superhuman style) — disabled while any modal/drawer is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (importOpen || modalsOpen) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) return;
      if (list.length === 0) return;

      const idx = selected ? list.findIndex((x) => x.id === selected.id) : -1;
      if (e.key === 'j') {
        e.preventDefault();
        const next = list[Math.min(list.length - 1, idx + 1)];
        if (next) onSelectEmail(next.id);
      } else if (e.key === 'k') {
        e.preventDefault();
        const prev = list[Math.max(0, idx - 1)];
        if (prev) onSelectEmail(prev.id);
      } else if (e.key === 'e' && selected && !selected.done) {
        e.preventDefault();
        onMarkDone(selected.id);
      } else if (e.key === 'r' && selected) {
        e.preventDefault();
        setComposerOpen(true);
      } else if (e.key === 't' && selected) {
        e.preventDefault();
        onCreateTaskFromEmail(selected);
      } else if (e.key === 's' && selected && !selected.done) {
        e.preventDefault();
        onSnooze(selected.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [list, selected, importOpen, modalsOpen, onSelectEmail, onMarkDone, onCreateTaskFromEmail, onSnooze]);

  const applyTone = (nextTone: ReplyTone) => {
    setTone(nextTone);
    if (selected) setDraft(buildDraftReply(selected, nextTone, studentName));
  };

  const handleImportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!impSubj.trim() && !impBody.trim()) return;
    onImportEmail({
      from: impFrom.trim() || 'Sender',
      fromEmail: impAddr.trim() || 'sender@university.edu',
      subject: impSubj.trim() || 'New message',
      body: impBody.trim(),
    });
    setImpFrom('');
    setImpAddr('');
    setImpSubj('');
    setImpBody('');
    setImportOpen(false);
  };

  const courseLabel = (id?: string) => courses.find((c) => c.id === id)?.code;

  return (
    <div className="view-enter">
      {/* Header */}
      <div
        style={{
          padding: '20px clamp(16px, 3vw, 36px) 12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <h1 className="display-md">Inbox</h1>
          <div className="eyebrow" style={{ marginTop: 4 }}>
            Split triage · Auto-summarized by Postmaster
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {googleStatus?.connected ? (
            <>
              <button
                type="button"
                className="btn btn-sm btn-soft"
                disabled={gmailSyncing}
                onClick={onSyncGmail}
                title={`Connected: ${multiAccountEmails.join(', ') || googleStatus.email || 'Gmail'}`}
              >
                <IconRefresh size={13} />
                {gmailSyncing ? 'Syncing…' : 'Sync Gmail'}
              </button>
              {(connectedAccounts.length || 1) < 3 && (
                <a href="/api/google/auth?mode=add" className="btn btn-sm btn-soft" title="Connect a second Gmail or Google Workspace inbox">
                  + Inbox
                </a>
              )}
            </>
          ) : googleStatus?.configured ? (
            <a href="/api/google/auth" className="btn btn-sm btn-accent">
              Connect Gmail
            </a>
          ) : onOpenGoogleSettings ? (
            <button type="button" className="btn btn-sm btn-soft" onClick={onOpenGoogleSettings}>
              Link Gmail
            </button>
          ) : null}
          <button type="button" className="btn btn-sm btn-soft" onClick={onRescanInbox}>
            Run triage scan
          </button>
          {showAssistants && (
            <button type="button" className="btn btn-sm btn-soft" onClick={() => onOpenInboxAgent()}>
              Ask Postmaster
            </button>
          )}
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setImportOpen(true)}>
            <IconPlus size={13} />
            Paste email
          </button>
        </div>
      </div>

      {/* Account filter chips when 2+ Gmail inboxes are connected */}
      {showAccountFilter && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 clamp(16px, 3vw, 36px) 10px' }}>
          <button
            type="button"
            className={`chip-btn ${accountFilter === 'all' ? 'active' : ''}`}
            onClick={() => setAccountFilter('all')}
          >
            All inboxes ({emails.length})
          </button>
          {multiAccountEmails.map((addr) => (
            <button
              key={addr}
              type="button"
              className={`chip-btn ${accountFilter === addr ? 'active' : ''}`}
              onClick={() => setAccountFilter(addr)}
            >
              {addr}
            </button>
          ))}
        </div>
      )}

      {/* Split Inbox Tabs */}
      <div className="tab-strip" style={{ paddingLeft: 'clamp(8px, 2vw, 24px)' }}>
        {BUCKETS.map((b) => {
          const cnt = countBucket(b.id);
          return (
            <button
              key={b.id}
              type="button"
              className={`tab-btn ${bucket === b.id ? 'active' : ''}`}
              onClick={() => {
                setBucket(b.id);
                const nextList = emails
                  .filter((e) => (b.id === 'done' ? e.done : !e.done && e.bucket === b.id))
                  .sort((a, b2) => (b2.urgencyScore ?? 0) - (a.urgencyScore ?? 0));
                if (typeof window !== 'undefined' && window.innerWidth > 860 && nextList[0]) {
                  onSelectEmail(nextList[0].id);
                } else {
                  onSelectEmail(null);
                }
              }}
            >
              {b.id === 'reply' && cnt > 0 && <span className="dot-accent" style={{ width: 6, height: 6 }} />}
              <span>{b.label}</span>
              <span className="tabular" style={{ opacity: 0.65 }}>
                {cnt}
              </span>
            </button>
          );
        })}
      </div>

      {/* Split Panes */}
      <div className={`inbox-layout ${selected ? 'has-selected' : ''}`}>
        {/* List */}
        <div className="inbox-list">
          {list.length === 0 ? (
            <div style={{ padding: '40px 24px', color: 'var(--ink-muted)', fontSize: 14 }}>
              Nothing in <strong>{BUCKETS.find((b) => b.id === bucket)?.label}</strong>.
            </div>
          ) : (
            list.map((em) => {
              const isSel = selected?.id === em.id;
              return (
                <button
                  key={em.id}
                  type="button"
                  className={`inbox-item ${isSel ? 'selected' : ''} ${em.needsReply && !em.done ? 'needs-reply' : ''}`}
                  onClick={() => onSelectEmail(em.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontWeight: em.unread ? 600 : 500, fontSize: 14, color: 'var(--ink)' }}>
                      {em.from}
                    </span>
                    <span className="font-mono tabular" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                      {formatTimestamp(em.receivedAt)}
                    </span>
                  </div>

                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 16.5, marginTop: 3, lineHeight: 1.25 }}>
                    {em.subject}
                  </div>

                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--ink-muted)',
                      marginTop: 4,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      lineHeight: 1.4,
                    }}
                  >
                    {em.summary}
                  </div>

                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                    {em.needsReply && !em.done && <span className="tag tag-accent">Reply needed</span>}
                    {courseLabel(em.courseId) && <span className="tag">{courseLabel(em.courseId)}</span>}
                    {em.replied && <span className="tag">Replied</span>}
                  </div>
                </button>
              );
            })
          )}

          {/* Subtle keyboard legend */}
          <div
            className="hide-mobile"
            style={{
              padding: '12px 18px',
              borderTop: '1px solid var(--rule-soft)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: 10.5,
              color: 'var(--ink-faint)',
            }}
          >
            <span><span className="kbd">J</span>/<span className="kbd">K</span> move</span>
            <span><span className="kbd">R</span> reply</span>
            <span><span className="kbd">T</span> task</span>
            <span><span className="kbd">E</span> done</span>
            <span><span className="kbd">S</span> snooze</span>
          </div>
        </div>

        {/* Reader + Postmaster Brief */}
        <div className="inbox-reader">
          {!selected ? (
            <div style={{ paddingTop: 48, color: 'var(--ink-muted)' }}>
              <div className="font-display" style={{ fontSize: 24, color: 'var(--ink)', marginBottom: 6 }}>
                Select a message to read.
              </div>
              <p style={{ fontSize: 14, maxWidth: '44ch' }}>
                Postmaster summarizes each thread, flags anything expecting an answer, and pulls out dates or tasks before you open it.
              </p>
            </div>
          ) : (
            <div key={selected.id} className="pane-enter">
              <button
                type="button"
                className="btn btn-ghost btn-xs show-mobile"
                style={{ marginBottom: 12, paddingLeft: 0 }}
                onClick={() => onSelectEmail(null)}
              >
                <IconArrowLeft size={13} /> Back to list
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    {selected.needsReply && !selected.done && <span className="tag tag-solid-accent">Reply needed</span>}
                    {courseLabel(selected.courseId) && <span className="tag">{courseLabel(selected.courseId)}</span>}
                    {selected.accountEmail && <span className="tag font-mono">{selected.accountEmail}</span>}
                    <span className="tag">Priority {selected.urgencyScore ?? 20}/100</span>
                  </div>
                  <h2 className="display-md" style={{ maxWidth: '28ch', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                    {selected.subject}
                  </h2>
                  <div className="font-mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 8, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                    {selected.from} &lt;{selected.fromEmail}&gt; · {formatTimestamp(selected.receivedAt)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {!selected.done && (
                    <>
                      <button type="button" className="btn btn-xs btn-primary" onClick={() => setComposerOpen(true)}>
                        Reply
                      </button>
                      {selected.needsReply && onNotReply && (
                        <button
                          type="button"
                          className="btn btn-xs btn-soft"
                          onClick={() => onNotReply(selected.id)}
                          title="Move to FYI and stop flagging this sender as needing a reply"
                        >
                          Not a reply
                        </button>
                      )}
                      <button type="button" className="btn btn-xs btn-soft" onClick={() => onSnooze(selected.id)}>
                        Snooze 1d
                      </button>
                      <button type="button" className="btn btn-xs btn-soft" onClick={() => onMarkDone(selected.id)}>
                        <IconCheck size={12} /> Done
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Postmaster Summary Box */}
              <div
                style={{
                  borderRadius: 'var(--radius)',
                  background: selected.needsReply ? 'var(--accent-wash)' : 'var(--paper-tint)',
                  padding: '18px 20px',
                  marginBottom: 26,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 }}>
                  <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                    Postmaster · Summary
                  </span>
                  <span className="font-mono" style={{ fontSize: 11, color: selected.needsReply ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
                    {selected.reason}
                  </span>
                </div>

                <p style={{ fontSize: 14.5, fontWeight: 500, lineHeight: 1.5, maxWidth: '64ch' }}>
                  {selected.summary}
                </p>

                {selected.bullets && selected.bullets.length > 0 && (
                  <ul style={{ margin: '10px 0 0 18px', padding: 0, fontSize: 13.5, color: 'var(--ink-muted)' }}>
                    {selected.bullets.map((b, i) => (
                      <li key={i} style={{ marginBottom: 4 }}>
                        {b}
                      </li>
                    ))}
                  </ul>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => onCreateTaskFromEmail(selected)}
                  >
                    + Add to tasks
                  </button>
                  {selected.detectedEvent && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() =>
                        onCreateEventFromEmail({
                          title: selected.detectedEvent!.title,
                          date: selected.detectedEvent!.date,
                          startMin: selected.detectedEvent!.startMin,
                          endMin: selected.detectedEvent!.endMin,
                          location: selected.detectedEvent!.location,
                          courseId: selected.courseId,
                          category: 'personal',
                        })
                      }
                    >
                      + Calendar: {formatDateShort(selected.detectedEvent.date)} {formatMin(selected.detectedEvent.startMin, true)}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => setComposerOpen((v) => !v)}
                  >
                    {composerOpen ? 'Hide draft' : 'Draft reply'}
                  </button>
                </div>
              </div>

              {/* Original Body */}
              <div
                style={{
                  fontSize: 15,
                  lineHeight: 1.7,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  wordBreak: 'break-word',
                  maxWidth: '66ch',
                  width: '100%',
                  paddingBottom: 24,
                  borderBottom: '1px solid var(--rule-soft)',
                }}
              >
                {selected.body}
              </div>

              {/* Sent Replies */}
              {selected.sentReplies && selected.sentReplies.length > 0 && (
                <div style={{ marginTop: 20 }}>
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    Your replies
                  </div>
                  {selected.sentReplies.map((r, idx) => (
                    <div
                      key={idx}
                      style={{
                        borderLeft: '2px solid var(--ink)',
                        padding: '10px 14px',
                        marginBottom: 10,
                        background: 'var(--paper-tint)',
                        fontSize: 14,
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginBottom: 4 }}>
                        Sent · {formatTimestamp(r.sentAt)}
                      </div>
                      {r.body}
                    </div>
                  ))}
                </div>
              )}

              {/* Draft Reply Composer */}
              {composerOpen && (
                <div
                  style={{
                    marginTop: 24,
                    borderRadius: 'var(--radius)',
                    padding: '18px 20px',
                    background: 'var(--paper-card)',
                    boxShadow: 'var(--shadow-soft)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
                    <span className="eyebrow" style={{ color: 'var(--ink)' }}>
                      Reply to {selected.from}
                    </span>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      {(['brief', 'warm', 'extension'] as ReplyTone[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => applyTone(t)}
                          className={`btn btn-xs ${tone === t ? 'btn-primary' : 'btn-soft'}`}
                        >
                          {t === 'extension' ? 'Ask extension' : t.charAt(0).toUpperCase() + t.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <textarea
                    className="field-textarea"
                    rows={7}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, gap: 10, flexWrap: 'wrap' }}>
                    <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                      {selected.gmailMessageId && googleStatus?.connected
                        ? `Sends live via Gmail (${selected.accountEmail ?? googleStatus.email ?? 'connected'}) & archives thread.`
                        : 'Logs locally & archives thread. Connect Gmail to send live.'}
                    </span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-xs btn-soft"
                        onClick={() => {
                          navigator.clipboard?.writeText(draft).then(() => setCopied(true)).catch(() => setCopied(false));
                        }}
                      >
                        {copied ? 'Copied' : 'Copy text'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-accent"
                        disabled={replySending}
                        onClick={() => {
                          if (!draft.trim() || replySending) return;
                          onSendReply(selected.id, draft.trim());
                          setComposerOpen(false);
                        }}
                      >
                        <IconSend size={12} />
                        {selected.gmailMessageId && googleStatus?.connected
                          ? replySending
                            ? 'Sending…'
                            : 'Send via Gmail'
                          : 'Mark sent & done'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Paste / Import Real Email Modal */}
      {importOpen && (
        <div className="backdrop" onClick={() => setImportOpen(false)}>
          <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Paste an email for triage" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <h2 className="display-sm">Paste an email for triage</h2>
              <button type="button" onClick={() => setImportOpen(false)} aria-label="Close">
                <IconX size={18} />
              </button>
            </div>
            <form onSubmit={handleImportSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <div>
                  <label className="field-label">From name</label>
                  <input
                    className="field-input"
                    placeholder="Prof. Martin"
                    value={impFrom}
                    onChange={(e) => setImpFrom(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label">Email</label>
                  <input
                    className="field-input"
                    placeholder="martin@school.edu"
                    value={impAddr}
                    onChange={(e) => setImpAddr(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="field-label">Subject</label>
                <input
                  className="field-input"
                  placeholder="Can you send your group outline before Friday?"
                  value={impSubj}
                  onChange={(e) => setImpSubj(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="field-label">Message body</label>
                <textarea
                  className="field-textarea"
                  rows={6}
                  placeholder="Paste email text — Postmaster summarizes it and checks for dates."
                  value={impBody}
                  onChange={(e) => setImpBody(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => setImportOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Analyze & add
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
