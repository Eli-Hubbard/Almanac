export interface TextEditResult {
  next: string;
  selectionStart: number;
  selectionEnd: number;
}

const LIST_ITEM_RE = /^((?:[ \t]*> ?)*)([ \t]*)([-*+]|\d+[.)])([ \t]+)(.*)$/;
const TASK_ITEM_RE = /^((?:[ \t]*> ?)*)([ \t]*)([-*+]|\d+[.)])([ \t]+\[[ xX]\][ \t]+)(.*)$/;
const QUOTE_RE = /^((?:[ \t]*> ?)+)(.*)$/;
const QUOTE_PREFIX_RE = /^((?:[ \t]*> ?)*)(.*)$/;

function lineBounds(text: string, pos: number): [number, number] {
  const start = text.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
  const nl = text.indexOf('\n', pos);
  const end = nl === -1 ? text.length : nl;
  return [start, end];
}

function markerWidth(line: string): number {
  const m = line.match(/^(?:[ \t]*> ?)*[ \t]*([-*+]|\d+[.)])([ \t]+)/);
  if (!m) return 2;
  return Math.max(2, m[1].length + 1);
}

/** Outdent by one tab or up to `step` spaces (2 by default, or up to 4 to match numbered lists). */
function removeOneIndent(line: string, targetStep = 2): { line: string; removed: number } {
  const quoteMatch = line.match(QUOTE_PREFIX_RE);
  const quotePrefix = quoteMatch?.[1] ?? '';
  const rest = quoteMatch?.[2] ?? line;

  if (rest.startsWith('\t')) {
    return { line: quotePrefix + rest.slice(1), removed: 1 };
  }
  const leadingSpaces = rest.match(/^ +/)?.[0].length ?? 0;
  if (leadingSpaces === 0) return { line, removed: 0 };
  const remove = Math.min(leadingSpaces, targetStep);
  return { line: quotePrefix + rest.slice(remove), removed: remove };
}

function addOneIndent(line: string, spaces: string): string {
  const quoteMatch = line.match(QUOTE_PREFIX_RE);
  const quotePrefix = quoteMatch?.[1] ?? '';
  const rest = quoteMatch?.[2] ?? line;
  return quotePrefix + spaces + rest;
}

/**
 * Determine the exact spaces needed to nest under the nearest preceding shallower list item
 * (CommonMark requires 3 spaces under `1. `, 4 under `10. `, 2 under `- `).
 */
function computeIndentForLine(text: string, lineStart: number, currentLine: string): string {
  if (lineStart <= 0) return ' '.repeat(2);
  const prevEnd = lineStart - 1;
  const prevStart = text.lastIndexOf('\n', Math.max(0, prevEnd - 1)) + 1;
  const prevLine = text.slice(prevStart, prevEnd);
  const curIndent = (currentLine.match(/^(?:[ \t]*> ?)*([ \t]*)/)?.[1] ?? '').length;
  const prevMatch = prevLine.match(/^(?:[ \t]*> ?)*([ \t]*)([-*+]|\d+[.)])[ \t]+/);
  if (prevMatch) {
    const prevIndent = prevMatch[1].length;
    if (prevIndent >= curIndent) {
      const needed = prevIndent + markerWidth(prevLine) - curIndent;
      if (needed >= 2 && needed <= 6) {
        return ' '.repeat(needed);
      }
    }
  }
  return '  ';
}

export function applyIndent(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  outdent: boolean
): TextEditResult {
  const [firstStart] = lineBounds(text, selectionStart);
  const lastLinePos = selectionEnd > selectionStart && text[selectionEnd - 1] === '\n'
    ? selectionEnd - 1
    : selectionEnd;
  const [, lastEnd] = lineBounds(text, lastLinePos);
  const isSingleLine = firstStart === lineBounds(text, lastLinePos)[0];
  const curLine = text.slice(firstStart, lastEnd);

  // Inside a single line with no selection:
  // - indent list items/blockquotes/code at line start (Obsidian/VS Code feel)
  // - outdent always acts on line start
  if (selectionStart === selectionEnd && isSingleLine) {
    if (!outdent && !LIST_ITEM_RE.test(curLine) && !TASK_ITEM_RE.test(curLine)) {
      const next = text.slice(0, selectionStart) + '  ' + text.slice(selectionEnd);
      return { next, selectionStart: selectionStart + 2, selectionEnd: selectionEnd + 2 };
    }
    if (outdent) {
      const prevStep = computeOutdentStep(text, firstStart, curLine);
      const res = removeOneIndent(curLine, prevStep);
      if (res.removed === 0) return { next: text, selectionStart, selectionEnd };
      const next = text.slice(0, firstStart) + res.line + text.slice(lastEnd);
      const quoteLen = (curLine.match(/^((?:[ \t]*> ?)*)/)?.[1] ?? '').length;
      const shift = selectionStart > firstStart + quoteLen ? Math.min(res.removed, selectionStart - (firstStart + quoteLen)) : 0;
      return { next, selectionStart: selectionStart - shift, selectionEnd: selectionStart - shift };
    }
    const pad = computeIndentForLine(text, firstStart, curLine);
    const updated = addOneIndent(curLine, pad);
    const next = text.slice(0, firstStart) + updated + text.slice(lastEnd);
    return { next, selectionStart: selectionStart + pad.length, selectionEnd: selectionStart + pad.length };
  }

  // Multi-line selection (or single-line selection)
  const block = text.slice(firstStart, lastEnd);
  const lines = block.split('\n');
  let firstDelta = 0;
  let totalDelta = 0;

  const nextLines = lines.map((line, idx) => {
    if (outdent) {
      const res = removeOneIndent(line, 2);
      if (idx === 0) firstDelta = -res.removed;
      totalDelta -= res.removed;
      return res.line;
    }
    const pad = idx === 0 && LIST_ITEM_RE.test(line)
      ? computeIndentForLine(text, firstStart, line)
      : '  ';
    if (idx === 0) firstDelta = pad.length;
    totalDelta += pad.length;
    return addOneIndent(line, pad);
  });

  const next = text.slice(0, firstStart) + nextLines.join('\n') + text.slice(lastEnd);
  const nextStart = Math.max(firstStart, selectionStart + firstDelta);
  const nextEnd = Math.max(nextStart, selectionEnd + totalDelta);
  return { next, selectionStart: nextStart, selectionEnd: nextEnd };
}

function computeOutdentStep(text: string, lineStart: number, curLine: string): number {
  const curIndent = (curLine.match(/^(?:[ \t]*> ?)*([ \t]*)/)?.[1] ?? '').length;
  if (curIndent === 0) return 2;
  // Walk upward to snap cleanly back to the parent list item's indentation (handles 3-space `1. ` nesting!)
  let scanEnd = lineStart - 1;
  let checked = 0;
  while (scanEnd >= 0 && checked < 25) {
    const scanStart = text.lastIndexOf('\n', Math.max(0, scanEnd - 1)) + 1;
    const prev = text.slice(scanStart, scanEnd);
    const m = prev.match(/^(?:[ \t]*> ?)*([ \t]*)([-*+]|\d+[.)])[ \t]+/);
    if (m && m[1].length < curIndent) {
      const diff = curIndent - m[1].length;
      if (diff <= 4) return diff;
      break;
    }
    scanEnd = scanStart - 1;
    checked++;
  }
  return Math.min(2, curIndent);
}

export function applySmartEnter(
  text: string,
  selectionStart: number,
  selectionEnd: number
): TextEditResult | null {
  const [lineStart, lineEnd] = lineBounds(text, selectionStart);
  const beforeCursor = text.slice(lineStart, selectionStart);
  const afterCursor = text.slice(selectionEnd, lineEnd);
  const restAfter = text.slice(selectionEnd);

  // 1. Task list item (checkbox) — preserves exact indentation & quote prefix
  const task = beforeCursor.match(TASK_ITEM_RE);
  if (task) {
    const [, quote, indent, marker, box, content] = task;
    if (!content.trim() && !afterCursor.trim()) {
      if (indent.length > 0) {
        const step = computeOutdentStep(text, lineStart, beforeCursor);
        const out = removeOneIndent(beforeCursor, step);
        const next = text.slice(0, lineStart) + out.line + restAfter;
        const pos = lineStart + out.line.length;
        return { next, selectionStart: pos, selectionEnd: pos };
      }
      const next = text.slice(0, lineStart) + quote + restAfter;
      const pos = lineStart + quote.length;
      return { next, selectionStart: pos, selectionEnd: pos };
    }
    const nextMarker = /^\d+/.test(marker)
      ? `${parseInt(marker, 10) + 1}${marker.slice(-1)}`
      : marker;
    const insert = `\n${quote}${indent}${nextMarker}${box.replace(/\[[xX]\]/, '[ ]')}`;
    const next = text.slice(0, selectionStart) + insert + restAfter;
    const pos = selectionStart + insert.length;
    return { next, selectionStart: pos, selectionEnd: pos };
  }

  // 2. Bullet or ordered list item
  const item = beforeCursor.match(LIST_ITEM_RE);
  if (item) {
    const [, quote, indent, marker, space, content] = item;
    if (!content.trim() && !afterCursor.trim()) {
      if (indent.length > 0) {
        const step = computeOutdentStep(text, lineStart, beforeCursor);
        const out = removeOneIndent(beforeCursor, step);
        const next = text.slice(0, lineStart) + out.line + restAfter;
        const pos = lineStart + out.line.length;
        return { next, selectionStart: pos, selectionEnd: pos };
      }
      const next = text.slice(0, lineStart) + quote + restAfter;
      const pos = lineStart + quote.length;
      return { next, selectionStart: pos, selectionEnd: pos };
    }
    const numMatch = marker.match(/^(\d+)([.)])$/);
    const nextMarker = numMatch ? `${parseInt(numMatch[1], 10) + 1}${numMatch[2]}` : marker;
    const insert = `\n${quote}${indent}${nextMarker}${space}`;
    const next = text.slice(0, selectionStart) + insert + restAfter;
    const pos = selectionStart + insert.length;
    return { next, selectionStart: pos, selectionEnd: pos };
  }

  // 3. Blockquote (supports nested `> > `)
  const quote = beforeCursor.match(QUOTE_RE);
  if (quote) {
    const [, prefix, content] = quote;
    if (!content.trim() && !afterCursor.trim()) {
      const peeled = prefix.replace(/>\s*$/, '');
      const next = text.slice(0, lineStart) + peeled + restAfter;
      const pos = lineStart + peeled.length;
      return { next, selectionStart: pos, selectionEnd: pos };
    }
    // Never carry `[!NOTE]` callout tag onto the next line
    const insert = `\n${prefix.trimEnd()} `;
    const next = text.slice(0, selectionStart) + insert + restAfter;
    const pos = selectionStart + insert.length;
    return { next, selectionStart: pos, selectionEnd: pos };
  }

  // 4. Plain indented line (preserve leading spaces/tabs like a code editor)
  const plainIndent = beforeCursor.match(/^([ \t]+)/)?.[1] ?? '';
  if (plainIndent) {
    const insert = `\n${plainIndent}`;
    const next = text.slice(0, selectionStart) + insert + restAfter;
    const pos = selectionStart + insert.length;
    return { next, selectionStart: pos, selectionEnd: pos };
  }

  return null;
}

const WRAP_PAIRS: Record<string, [string, string]> = {
  '*': ['*', '*'],
  '_': ['_', '_'],
  '`': ['`', '`'],
  '~': ['~', '~'],
  '$': ['$', '$'],
  '[': ['[', ']'],
  '(': ['(', ')'],
  '{': ['{', '}'],
  '"': ['"', '"'],
  "'": ["'", "'"],
};

export function applySmartWrap(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  key: string
): TextEditResult | null {
  if (selectionStart === selectionEnd) return null;
  const pair = WRAP_PAIRS[key];
  if (!pair) return null;
  const [open, close] = pair;
  const selected = text.slice(selectionStart, selectionEnd);
  const next = text.slice(0, selectionStart) + open + selected + close + text.slice(selectionEnd);
  return {
    next,
    selectionStart: selectionStart + open.length,
    selectionEnd: selectionEnd + open.length,
  };
}

export function applyMoveLines(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  dir: -1 | 1
): TextEditResult | null {
  const [firstStart] = lineBounds(text, selectionStart);
  const lastPos = selectionEnd > selectionStart && text[selectionEnd - 1] === '\n'
    ? selectionEnd - 1
    : selectionEnd;
  const [, lastEnd] = lineBounds(text, lastPos);

  if (dir === -1) {
    if (firstStart === 0) return null;
    const prevEnd = firstStart - 1;
    const [prevStart] = lineBounds(text, prevEnd);
    const prevLine = text.slice(prevStart, prevEnd);
    const block = text.slice(firstStart, lastEnd);
    const next = text.slice(0, prevStart) + block + '\n' + prevLine + text.slice(lastEnd);
    const shift = -(prevLine.length + 1);
    return { next, selectionStart: selectionStart + shift, selectionEnd: selectionEnd + shift };
  }

  if (lastEnd >= text.length) return null;
  const nextLineStart = lastEnd + 1;
  const [, nextLineEnd] = lineBounds(text, nextLineStart);
  const nextLine = text.slice(nextLineStart, nextLineEnd);
  const block = text.slice(firstStart, lastEnd);
  const next = text.slice(0, firstStart) + nextLine + '\n' + block + text.slice(nextLineEnd);
  const shift = nextLine.length + 1;
  return { next, selectionStart: selectionStart + shift, selectionEnd: selectionEnd + shift };
}
