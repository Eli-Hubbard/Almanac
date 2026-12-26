import { AlmanacState } from '../types';

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  return `${count} ${count === 1 ? singular : pluralForm ?? `${singular}s`}`;
}

export function stripLatexForPreview(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [equation] ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' [equation] ')
    .replace(/\\oint_?[A-Za-z0-9_{}]*/g, '∮')
    .replace(/\\iint_?[A-Za-z0-9_{}]*/g, '∬')
    .replace(/\\iiint_?[A-Za-z0-9_{}]*/g, '∭')
    .replace(/\\int_?[A-Za-z0-9_{}]*/g, '∫')
    .replace(/\\nabla\s*\\times/g, '∇×')
    .replace(/\\nabla\s*\\cdot/g, '∇·')
    .replace(/\\nabla/g, '∇')
    .replace(/\\cdot/g, '·')
    .replace(/\\mathbf\{([^}]+)\}/g, '$1')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
    .replace(/\$[^$\n]+\$/g, (m) => m.slice(1, -1).replace(/\\[a-zA-Z]+/g, '').replace(/[{}]/g, ''))
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => (alias || target).trim())
    .replace(/@\{\d{4}-\d{2}-\d{2}\}/g, '')
    .replace(/[#>*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateBackupState(raw: unknown): AlmanacState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const reqArrays = ['courses', 'events', 'emails', 'tasks', 'notes', 'files', 'agentMessages', 'dismissedAlerts'];
  for (const key of reqArrays) {
    if (!Array.isArray(obj[key])) return null;
  }
  if (!obj.schedulePrefs || typeof obj.schedulePrefs !== 'object') return null;
  if (!obj.agentSettings || typeof obj.agentSettings !== 'object') return null;
  return raw as AlmanacState;
}
