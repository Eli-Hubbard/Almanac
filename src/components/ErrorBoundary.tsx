import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error): void {
    console.error('[Almanac] Uncaught render error:', error);
  }

  private exportRawState = () => {
    try {
      const raw = localStorage.getItem('almanac_state_v1') || '{}';
      const blob = new Blob([raw], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `almanac-recovery-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      // ignore
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 28,
          background: 'var(--paper, #f6f4ef)',
          color: 'var(--ink, #181614)',
          fontFamily: 'var(--font-sans, sans-serif)',
        }}
      >
        <div style={{ maxWidth: 460, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h1 style={{ fontFamily: 'var(--font-display, Georgia, serif)', fontSize: 30, fontWeight: 400 }}>
            Something tripped up Almanac.
          </h1>
          <p style={{ fontSize: 14, color: 'var(--ink-muted, #5c564e)', lineHeight: 1.55 }}>
            Your local data is still safe in browser storage. Reload to recover, or save a backup copy first.
          </p>
          <code style={{ fontSize: 12, padding: '8px 12px', borderRadius: 8, background: 'var(--paper-tint, #efece4)' }}>
            {this.state.message}
          </code>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 6 }}>
            <button type="button" className="btn btn-sm btn-soft" onClick={this.exportRawState}>
              Export backup
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => window.location.reload()}>
              Reload app
            </button>
          </div>
        </div>
      </div>
    );
  }
}
