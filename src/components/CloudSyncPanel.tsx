import React, { useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { formatTimestamp } from '../lib/date';

export type CloudSyncState = 'off' | 'signed_out' | 'syncing' | 'synced' | 'error';

interface CloudSyncPanelProps {
  userEmail: string | null;
  syncState: CloudSyncState;
  lastSyncedAt: string | null;
  syncError: string | null;
  pendingOnboarding: boolean;
  sampleCount: number;
  onSyncNow: () => Promise<void>;
  onUploadCurrentClean: () => Promise<void>;
  onStartBlankCloud: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onShowToast: (text: string) => void;
}

export const CloudSyncPanel: React.FC<CloudSyncPanelProps> = ({
  userEmail,
  syncState,
  lastSyncedAt,
  syncError,
  pendingOnboarding,
  sampleCount,
  onSyncNow,
  onUploadCurrentClean,
  onStartBlankCloud,
  onSignOut,
  onShowToast,
}) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'magic'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!isSupabaseConfigured || !supabase) {
    return (
      <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)', fontSize: 13.5, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
        <strong style={{ color: 'var(--ink)', display: 'block', marginBottom: 4 }}>
          Cloud sync isn’t configured in this environment.
        </strong>
        Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in Vercel Environment Variables or <code>.env.local</code>.
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !email.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    setErr(null);

    try {
      const cleanEmail = email.trim();
      if (authMode === 'magic') {
        const { error } = await supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        setMsg(`Magic sign-in link sent to ${cleanEmail}. Check your inbox.`);
      } else if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        if (data.session) {
          onShowToast('Account created — connected to Almanac Cloud.');
        } else {
          setMsg(`Confirmation email sent to ${cleanEmail}. Click the link, then sign in.`);
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
        onShowToast('Signed in — syncing your workspace.');
      }
      setPassword('');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  if (userEmail) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: 3 }}>
                Supabase Cloud Sync
              </div>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>{userEmail}</div>
            </div>
            <span
              className={`tag ${syncState === 'error' ? 'tag-accent' : ''}`}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}
            >
              {syncState === 'syncing'
                ? 'Syncing…'
                : syncState === 'error'
                ? 'Sync error'
                : 'Synced'}
            </span>
          </div>

          <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 8 }}>
            {lastSyncedAt
              ? `Last synced ${formatTimestamp(lastSyncedAt)} · Tasks, notes, courses, calendar, study cards, and uploaded files sync across all your devices.`
              : 'Connected to your private Almanac database & storage bucket.'}
          </div>

          {syncError && (
            <div style={{ marginTop: 10, fontSize: 12.5, color: 'var(--accent-ink)', background: 'var(--accent-wash)', padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
              {syncError}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              disabled={syncState === 'syncing'}
              onClick={() => void onSyncNow()}
            >
              {syncState === 'syncing' ? 'Syncing…' : 'Sync now'}
            </button>
            <button type="button" className="btn btn-xs btn-soft" onClick={() => void onSignOut()}>
              Sign out
            </button>
          </div>
        </div>

        {pendingOnboarding && (
          <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--accent-wash)' }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--accent-ink)', marginBottom: 4 }}>
              Your cloud account is empty — choose how to initialize it
            </div>
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 12 }}>
              {sampleCount > 0
                ? `We detected ${sampleCount} fake sample item${sampleCount === 1 ? '' : 's'} on this browser. We’ll strip fake items automatically before uploading your real edits.`
                : 'Save what’s currently on this device to the cloud, or begin with a completely blank desk.'}
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-xs btn-primary" onClick={() => void onUploadCurrentClean()}>
                Upload my real data
              </button>
              <button type="button" className="btn btn-xs btn-soft" onClick={() => void onStartBlankCloud()}>
                Start blank in cloud
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ borderRadius: 'var(--radius)', padding: '16px 18px', background: 'var(--paper-tint)' }}>
        <div className="eyebrow" style={{ color: 'var(--ink)', marginBottom: 6 }}>
          Sync across laptop &amp; phone
        </div>
        <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5, marginBottom: 14 }}>
          Sign in once on each device. Your notes, tasks, courses, calendar, and class downloads live privately in your Supabase Postgres database &amp; Storage bucket (protected by Row-Level Security)—so Vercel never resets your progress or reloads fake sample data.
        </p>

        <div className="seg-group" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={`seg-btn ${authMode === 'signin' ? 'active' : ''}`}
            onClick={() => { setAuthMode('signin'); setErr(null); setMsg(null); }}
          >
            Sign in
          </button>
          <button
            type="button"
            className={`seg-btn ${authMode === 'signup' ? 'active' : ''}`}
            onClick={() => { setAuthMode('signup'); setErr(null); setMsg(null); }}
          >
            Create account
          </button>
          <button
            type="button"
            className={`seg-btn ${authMode === 'magic' ? 'active' : ''}`}
            onClick={() => { setAuthMode('magic'); setErr(null); setMsg(null); }}
          >
            Magic link
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <label className="field-label">Email</label>
            <input
              type="email"
              className="field-input"
              placeholder="you@school.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          {authMode !== 'magic' && (
            <div>
              <label className="field-label">Password</label>
              <input
                type="password"
                className="field-input"
                placeholder={authMode === 'signup' ? 'At least 6 characters' : 'Your password'}
                minLength={authMode === 'signup' ? 6 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          )}

          {err && (
            <div style={{ fontSize: 12.5, color: 'var(--accent-ink)', background: 'var(--accent-wash)', padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
              {err}
            </div>
          )}

          {msg && (
            <div style={{ fontSize: 12.5, color: 'var(--ink)', background: 'var(--paper-card)', padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
              {msg}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 4 }}>
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !email.trim()}>
              {busy
                ? 'Working…'
                : authMode === 'magic'
                ? 'Send sign-in link'
                : authMode === 'signup'
                ? 'Create account'
                : 'Sign in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
