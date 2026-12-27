import React, { useEffect, useState } from 'react';
import {
  isIosSafari,
  isStandaloneInstalled,
  subscribePwaInstall,
  triggerPwaInstall,
} from '../lib/pwa';
import { IconBook, IconCheck, IconCopy, IconX } from './Icons';

interface LandingOverlayProps {
  open: boolean;
  onEnterDesk: () => void;
  onEnterLibrary: () => void;
  onShowToast: (text: string) => void;
}

export const LandingOverlay: React.FC<LandingOverlayProps> = ({
  open,
  onEnterDesk,
  onEnterLibrary,
  onShowToast,
}) => {
  const [installReady, setInstallReady] = useState(false);
  const [installed, setInstalled] = useState(() => isStandaloneInstalled());

  useEffect(() => {
    const unsub = subscribePwaInstall(setInstallReady);
    return unsub;
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEnterDesk();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onEnterDesk]);

  if (!open) return null;

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?home=1`
      : 'https://almanac-vin-f84d.vercel.app/?home=1';

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      onShowToast('Share link copied — send it to a classmate.');
    } catch {
      onShowToast(`Share: ${shareUrl}`);
    }
  };

  const handleInstall = async () => {
    const outcome = await triggerPwaInstall();
    if (outcome === 'accepted') {
      setInstalled(true);
      onShowToast('Almanac installed to your device.');
    }
  };

  return (
    <div className="landing-backdrop" role="dialog" aria-modal="true" aria-label="About Almanac">
      <div className="landing-sheet">
        {/* Top bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6 }}>
            <span className="font-display" style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.025em' }}>
              Almanac
            </span>
            <span className="rail-brand-mark" style={{ width: 6, height: 6 }} />
          </div>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={onEnterDesk}
            aria-label="Close overview"
          >
            <IconX size={16} />
          </button>
        </div>

        {/* Hero */}
        <section className="landing-hero">
          <div className="eyebrow" style={{ color: 'var(--accent-ink)', marginBottom: 10 }}>
            Local-first student workspace
          </div>
          <h1 className="landing-headline font-display">
            Your college semester is a walkable 3D library.
          </h1>
          <p className="landing-sub">
            Markdown notes, nested folders, Kanban boards, live Canvas &amp; Google <code>.ics</code> feeds, and a cozy lamp-lit study desk — all in one quiet app. Zero signup required to try.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 22 }}>
            <button type="button" className="btn btn-primary" onClick={onEnterDesk}>
              Open live workspace
            </button>
            <button type="button" className="btn btn-soft" onClick={onEnterLibrary}>
              <IconBook size={14} /> Walk the 3D Library
            </button>
          </div>
        </section>

        {/* Three Pillars */}
        <section className="landing-pillars">
          <div className="landing-pillar">
            <div className="eyebrow" style={{ marginBottom: 6 }}>01 · Library</div>
            <h3 className="font-display" style={{ fontSize: 18, marginBottom: 4 }}>Walkable study room</h3>
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
              Notes appear as cloth hardcovers, files as cream archive boxes. Click a desk to sit down for a Pomodoro timer, or click the PC to return to Desk.
            </p>
          </div>
          <div className="landing-pillar">
            <div className="eyebrow" style={{ marginBottom: 6 }}>02 · Vault</div>
            <h3 className="font-display" style={{ fontSize: 18, marginBottom: 4 }}>Yours, stored locally</h3>
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
              Link a real folder on your computer (Obsidian-compatible <code>.md</code> files), nest folders, use <code>[[wikilinks]]</code>, LaTeX math, tags, and attachments with zero lock-in.
            </p>
          </div>
          <div className="landing-pillar">
            <div className="eyebrow" style={{ marginBottom: 6 }}>03 · Calm Day</div>
            <h3 className="font-display" style={{ fontSize: 18, marginBottom: 4 }}>Realistic planning</h3>
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
              Live Canvas, Google &amp; Apple <code>.ics</code> sync, 1-click Quick Plan for finals week, opt-in <strong>Shift +15m</strong> when running late, and keyboard-first inbox triage.
            </p>
          </div>
        </section>

        {/* Transparent Pricing Roadmap */}
        <section style={{ marginTop: 32 }}>
          <div className="eyebrow" style={{ marginBottom: 10 }}>Plans &amp; roadmap</div>
          <div className="landing-pricing-grid">
            <div className="landing-plan-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <strong className="font-display" style={{ fontSize: 21 }}>Free Forever</strong>
                <span className="font-mono" style={{ fontSize: 18, fontWeight: 600 }}>$0</span>
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 4 }}>
                Everything local — no note limits, no blocked reminders, no forced signup.
              </p>
              <ul className="landing-list">
                <li><IconCheck size={12} /> Full local Vault, folders, LaTeX &amp; Kanban</li>
                <li><IconCheck size={12} /> Walkable 3D Library, desk timer &amp; SFX</li>
                <li><IconCheck size={12} /> Live read-only Canvas / Google / Apple <code>.ics</code></li>
                <li><IconCheck size={12} /> Theme packs &amp; full <code>.md</code> / <code>.ics</code> / JSON export</li>
              </ul>
            </div>

            <div className="landing-plan-card is-pro">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <strong className="font-display" style={{ fontSize: 21 }}>Almanac Pro</strong>
                <span className="tag tag-accent font-mono" style={{ fontSize: 10 }}>Coming soon</span>
              </div>
              <div className="font-mono" style={{ fontSize: 13, marginTop: 4, color: 'var(--ink)' }}>
                $4/mo · <strong>$2.99/mo .edu</strong> · $12–$15/semester · $29–$39/yr
              </div>
              <ul className="landing-list">
                <li><IconCheck size={12} /> Encrypted cloud sync across laptop &amp; phone</li>
                <li><IconCheck size={12} /> Cloud-synced Google Calendar &amp; email across devices</li>
                <li><IconCheck size={12} /> 5–10 GB cloud storage for PDFs &amp; slides</li>
                <li><IconCheck size={12} /> Hosted AI parsing &amp; drafting (no API key needed)</li>
                <li><IconCheck size={12} /> Flashcards &amp; spaced repetition (from Vault notes)</li>
                <li><IconCheck size={12} /> Exam Cram Mode &amp; semester grade tracker</li>
              </ul>
              <button
                type="button"
                className="btn btn-xs btn-soft"
                style={{ marginTop: 12 }}
                onClick={copyShareLink}
              >
                <IconCopy size={12} /> Share beta &amp; follow launch
              </button>
            </div>
          </div>
        </section>

        {/* Share + PWA Install */}
        <section className="landing-bottom-grid">
          <div className="landing-mini-box">
            <div className="eyebrow" style={{ marginBottom: 4 }}>Invite classmates</div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.45, marginBottom: 10 }}>
              Invite 2 classmates to unlock 1 free month of Pro when cloud sync launches.
            </p>
            <button type="button" className="btn btn-xs btn-primary" onClick={copyShareLink}>
              <IconCopy size={12} /> Copy share link
            </button>
          </div>

          <div className="landing-mini-box">
            <div className="eyebrow" style={{ marginBottom: 4 }}>Install as app</div>
            {installed ? (
              <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                Already installed on this device — launch Almanac anytime from your home screen or dock.
              </p>
            ) : installReady ? (
              <>
                <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.45, marginBottom: 10 }}>
                  Add Almanac to your dock or home screen for instant launch.
                </p>
                <button type="button" className="btn btn-xs btn-primary" onClick={() => void handleInstall()}>
                  Install Almanac
                </button>
              </>
            ) : isIosSafari() ? (
              <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                On iPhone/iPad Safari: tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.
              </p>
            ) : (
              <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                Use your browser’s <strong>Install app</strong> / <strong>Add to Home Screen</strong> option — no app store needed.
              </p>
            )}
          </div>
        </section>

        {/* Plain-English Privacy & Terms */}
        <footer className="landing-legal">
          <div className="eyebrow" style={{ marginBottom: 4 }}>Privacy &amp; terms summary</div>
          <p>
            Your notes, tasks, and files stay local in your browser or connected disk folder. Optional Gemini API keys are sent via request header only and stripped from JSON backups. Calendar <code>.ics</code> links are fetched read-only to avoid CORS blocks and never stored server-side. No ads, no tracking pixels, export or delete anytime.
          </p>
        </footer>
      </div>
    </div>
  );
};
