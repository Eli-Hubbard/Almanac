// Deterministic local-first study suite engine:
// 1. Non-destructive Markdown -> Index Card sync (preserves FSRS history on note edits)
// 2. Exam-date Countdown & Cram Box scheduler
// 3. Blurt Blotter red-pen recall diff
// 4. Weighted Grade Ledger & "What do I need on the final?" solver
// 5. 91-day Ink Heatmap & streak calculator
import {
  Course,
  ExamTarget,
  GradeCourseData,
  NoteItem,
  StudyCard,
  StudyLogEntry,
  StudyState,
} from '../types';
import { addDays, diffDays, todayKey, uid } from './date';
import { createNewFsrs, getRetrievability, isCardDue } from './fsrs';

export function defaultStudyState(): StudyState {
  return {
    desiredRetention: 0.9,
    cards: [],
    exams: [],
    plates: [],
    grades: [],
    logs: [],
  };
}

function hashKey(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function cleanLatexSnippet(raw: string): string {
  return raw
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\\mathbf\{([^}]+)\}/g, '$1')
    .replace(/\\mathrm\{([^}]+)\}/g, '$1')
    .replace(/\\text\{([^}]+)\}/g, '$1')
    .replace(/\\oint/g, '∮')
    .replace(/\\iint/g, '∬')
    .replace(/\\iiint/g, '∭')
    .replace(/\\int/g, '∫')
    .replace(/\\nabla/g, '∇')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\partial/g, '∂')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
    .replace(/\\theta/g, 'θ')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\mu/g, 'μ')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\pi/g, 'π')
    .replace(/\\phi/g, 'φ')
    .replace(/\\infty/g, '∞')
    .replace(/\\neq/g, '≠')
    .replace(/\\leq?/g, '≤')
    .replace(/\\geq?/g, '≥')
    .replace(/\\,/g, ' ');
}

function stripMarkdown(s: string): string {
  return cleanLatexSnippet(
    s
      .replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_, a, b) => (b || a).trim())
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\*(.+?)\*/g, '$1')
      .replace(/==(.+?)==/g, '$1')
      .replace(/`(.+?)`/g, '$1')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

const SKIP_HEADING_RE = /^(contents|overview|references|links|todo|tasks|complete|follow-?ups?|action items|next steps|homework|assignments|checklist|summary|resources)$/i;

export interface ExtractedCardDraft {
  sourceAnchor: string;
  front: string;
  back: string;
  kind: 'term' | 'heading' | 'cloze';
  orderIndex: number;
}

export function extractCardsFromMarkdown(note: NoteItem): ExtractedCardDraft[] {
  const lines = (note.content ?? '').split('\n');
  const drafts: ExtractedCardDraft[] = [];
  const seenAnchors = new Set<string>();
  let order = 0;

  const pushUnique = (rawAnchor: string, front: string, back: string, kind: 'term' | 'heading' | 'cloze') => {
    const f = stripMarkdown(front);
    const b = stripMarkdown(back);
    if (f.length < 2 || b.length < 2 || f.length > 220 || b.length > 600) return;
    const anchor = `${note.id}:${kind}:${hashKey(rawAnchor.toLowerCase().slice(0, 80))}`;
    if (seenAnchors.has(anchor)) return;
    seenAnchors.add(anchor);
    drafts.push({ sourceAnchor: anchor, front: f, back: b, kind, orderIndex: order++ });
  };

  let inFrontmatter = false;
  let inCode = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (i === 0 && trimmed === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === '---') inFrontmatter = false;
      continue;
    }
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !trimmed) continue;

    // 1. **Term:** Definition or **Term**: Definition (with optional leading bullet)
    const boldDef =
      trimmed.match(/^(?:[-*]\s+)?\*\*([^*:]{2,90}):\*\*\s+(.{4,})$/) ??
      trimmed.match(/^(?:[-*]\s+)?\*\*([^*]{2,90})\*\*\s*[:—–-]\s*(.{4,})$/);
    if (boldDef) {
      pushUnique(`bold:${boldDef[1]}`, boldDef[1], boldDef[2], 'term');
      continue;
    }

    // 2. Term :: Definition
    const doubleColon = trimmed.match(/^(?:[-*]\s+)?([^:]{2,90})\s*::\s*(.{4,})$/);
    if (doubleColon && !trimmed.includes('http')) {
      pushUnique(`dc:${doubleColon[1]}`, doubleColon[1], doubleColon[2], 'term');
      continue;
    }

    // 3. Inline ==cloze highlight== (create fill-in-the-blank card)
    const clozeRe = /==([^=]{2,60})==/g;
    let m: RegExpExecArray | null;
    while ((m = clozeRe.exec(trimmed)) !== null) {
      const answer = m[1].trim();
      const plainLine = stripMarkdown(trimmed.replace(m[0], '________')).replace(/^[-*]\s+/, '');
      if (plainLine.length >= 12 && answer.length >= 2) {
        pushUnique(`cloze:${answer}:${plainLine.slice(0, 32)}`, plainLine, answer, 'cloze');
      }
    }

    // 4. ## Heading ending with ? OR followed by a concise bullet/sentence
    const headingMatch = trimmed.match(/^#{2,3}\s+(.{4,120})$/);
    if (headingMatch) {
      const heading = headingMatch[1].trim();
      if (SKIP_HEADING_RE.test(heading)) continue;
      // Collect next 1–3 non-empty lines until next heading/hr/table
      const bodyLines: string[] = [];
      for (let j = i + 1; j < lines.length && bodyLines.length < 3; j++) {
        const next = lines[j].trim();
        if (!next) {
          if (bodyLines.length > 0) break;
          continue;
        }
        if (/^(#{1,4}\s|---|```|\|)/.test(next)) break;
        if (/^-\s*\[\s*[xX ]?\s*\]/.test(next)) continue; // skip checkboxes
        bodyLines.push(next.replace(/^[-*]\s+/, ''));
      }
      if (bodyLines.length > 0 && (heading.endsWith('?') || bodyLines[0].length >= 18)) {
        const front = heading.endsWith('?') ? heading : `${heading} — explain key point`;
        pushUnique(`h:${heading}`, front, bodyLines.join(' · '), 'heading');
      }
    }
  }

  return drafts;
}

/**
 * Synchronizes cards extracted from Markdown notes without mutating notes
 * and while preserving existing FSRS review history & stars by `sourceAnchor`.
 */
export function syncCardsWithNotes(
  existingCards: StudyCard[],
  notes: NoteItem[]
): { cards: StudyCard[]; added: number; updated: number } {
  const byAnchor = new Map<string, StudyCard>();
  const keptManual: StudyCard[] = [];

  for (const c of existingCards) {
    if (c.sourceAnchor) {
      byAnchor.set(c.sourceAnchor, c);
    } else {
      keptManual.push(c);
    }
  }

  const nextDerived: StudyCard[] = [];
  let added = 0;
  let updated = 0;
  const seen = new Set<string>();

  for (const note of notes) {
    const drafts = extractCardsFromMarkdown(note);
    for (const d of drafts) {
      if (seen.has(d.sourceAnchor)) continue;
      seen.add(d.sourceAnchor);
      const prev = byAnchor.get(d.sourceAnchor);
      if (prev) {
        if (
          prev.front !== d.front ||
          prev.back !== d.back ||
          prev.sourceNoteTitle !== note.title ||
          prev.courseId !== note.courseId ||
          prev.folderPath !== note.folderPath
        ) {
          updated += 1;
        }
        nextDerived.push({
          ...prev,
          front: d.front,
          back: d.back,
          sourceNoteId: note.id,
          sourceNoteTitle: note.title,
          courseId: note.courseId,
          folderPath: note.folderPath ?? '',
          tags: note.tags,
          orderIndex: d.orderIndex,
        });
      } else {
        added += 1;
        nextDerived.push({
          id: uid('sc'),
          front: d.front,
          back: d.back,
          sourceNoteId: note.id,
          sourceNoteTitle: note.title,
          sourceAnchor: d.sourceAnchor,
          courseId: note.courseId,
          folderPath: note.folderPath ?? '',
          tags: note.tags,
          kind: d.kind,
          fsrs: createNewFsrs(),
          starred: false,
          orderIndex: d.orderIndex,
        });
      }
    }
  }

  // Keep any previously reviewed derived cards even if their source line changed,
  // so students never silently lose hard-earned FSRS history.
  for (const [anchor, prev] of byAnchor.entries()) {
    if (!seen.has(anchor) && prev.fsrs.reps > 0) {
      nextDerived.push(prev);
    }
  }

  return { cards: [...keptManual, ...nextDerived], added, updated };
}

export interface ExamPlanSummary {
  exam: ExamTarget;
  daysLeft: number;
  totalCards: number;
  dueNow: number;
  newCards: number;
  weakCards: number;
  dailyBudget: number;
  avgRetrievability: number;
}

export function cardsMatchingExam(cards: StudyCard[], exam: ExamTarget): StudyCard[] {
  return cards.filter((c) => {
    if (exam.courseId && c.courseId === exam.courseId) return true;
    if (exam.folderPath) {
      const fp = (c.folderPath ?? '').toLowerCase();
      const target = exam.folderPath.toLowerCase();
      if (fp === target || fp.startsWith(`${target}/`)) return true;
    }
    return !exam.courseId && !exam.folderPath;
  });
}

export function computeExamPlan(exam: ExamTarget, cards: StudyCard[], now: Date = new Date()): ExamPlanSummary {
  const scope = cardsMatchingExam(cards, exam);
  const daysLeft = Math.max(0, diffDays(todayKey(), exam.date));
  const dueNow = scope.filter((c) => c.fsrs.state !== 'new' && isCardDue(c.fsrs, now)).length;
  const newCards = scope.filter((c) => c.fsrs.state === 'new').length;
  const weakCards = scope.filter((c) => {
    if (c.fsrs.state === 'new') return false;
    return getRetrievability(c.fsrs, now) < 0.85 || c.fsrs.lapses > 0;
  }).length;

  const rSum = scope.reduce(
    (sum, c) => sum + (c.fsrs.state === 'new' ? 0 : getRetrievability(c.fsrs, now)),
    0
  );
  const avgRetrievability = scope.length > 0 ? Math.round((rSum / scope.length) * 100) : 0;
  const activePool = exam.pauseNew ? dueNow + weakCards : dueNow + newCards;
  const cap = exam.dailyCap ?? 50;
  const divisor = Math.max(1, daysLeft);
  const dailyBudget = Math.min(cap, Math.max(activePool > 0 ? 1 : 0, Math.ceil(activePool / divisor)));

  return {
    exam,
    daysLeft,
    totalCards: scope.length,
    dueNow,
    newCards,
    weakCards,
    dailyBudget,
    avgRetrievability,
  };
}

export function buildCramQueue(
  cards: StudyCard[],
  opts: { exam?: ExamTarget; limit?: number; includeNew?: boolean; starredOnly?: boolean; now?: Date } = {}
): StudyCard[] {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 50;
  let pool = opts.exam ? cardsMatchingExam(cards, opts.exam) : [...cards];
  if (opts.starredOnly) pool = pool.filter((c) => c.starred);
  if (opts.includeNew === false) pool = pool.filter((c) => c.fsrs.state !== 'new');

  // Sort weakest retrievability first, then starred, then due soonest
  pool.sort((a, b) => {
    const aR = a.fsrs.state === 'new' ? 0.5 : getRetrievability(a.fsrs, now);
    const bR = b.fsrs.state === 'new' ? 0.5 : getRetrievability(b.fsrs, now);
    if (Math.abs(aR - bR) > 0.04) return aR - bR;
    if (Boolean(b.starred) !== Boolean(a.starred)) return b.starred ? 1 : -1;
    return new Date(a.fsrs.due).getTime() - new Date(b.fsrs.due).getTime();
  });

  return pool.slice(0, limit);
}

// --- Blurt Blotter (Deterministic Red-Pen Diff) ---

export interface BlurtConcept {
  label: string;
  snippet: string;
  kind: 'heading' | 'term' | 'highlight';
  matched: boolean;
}

export interface BlurtResult {
  scorePct: number;
  matchedCount: number;
  totalCount: number;
  concepts: BlurtConcept[];
  missedTerms: BlurtConcept[];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'into', 'your', 'about', 'what', 'when',
  'where', 'which', 'their', 'there', 'have', 'been', 'were', 'will', 'would', 'could', 'should',
  'also', 'more', 'most', 'some', 'such', 'than', 'then', 'them', 'they', 'only', 'very', 'just',
  'over', 'each', 'many', 'make', 'like', 'note', 'notes', 'page', 'key', 'part',
]);

function significantTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

export function extractNoteConcepts(note: NoteItem): Omit<BlurtConcept, 'matched'>[] {
  const concepts: Omit<BlurtConcept, 'matched'>[] = [];
  const seen = new Set<string>();
  const lines = (note.content ?? '').split('\n');

  const add = (label: string, snippet: string, kind: 'heading' | 'term' | 'highlight') => {
    const clean = stripMarkdown(label);
    const key = clean.toLowerCase();
    if (clean.length < 3 || seen.has(key)) return;
    if (SKIP_HEADING_RE.test(clean)) return;
    seen.add(key);
    concepts.push({ label: clean, snippet: stripMarkdown(snippet || clean).slice(0, 180), kind });
  };

  let inFm = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (i === 0 && t === '---') {
      inFm = true;
      continue;
    }
    if (inFm) {
      if (t === '---') inFm = false;
      continue;
    }
    const h = t.match(/^#{2,3}\s+(.+)/);
    if (h) {
      const next = lines.slice(i + 1, i + 4).find((l) => l.trim() && !l.trim().startsWith('#')) ?? '';
      add(h[1], next, 'heading');
      continue;
    }
    const boldDef =
      t.match(/\*\*([^*:]{2,70}):\*\*\s+(.+)/) ??
      t.match(/\*\*([^*]{2,70})\*\*\s*[:—–-]\s*(.+)/);
    if (boldDef) {
      add(boldDef[1], boldDef[2], 'term');
      continue;
    }
    const boldRe = /\*\*([^*]{3,45})\*\*/g;
    let m: RegExpExecArray | null;
    while ((m = boldRe.exec(t)) !== null) {
      add(m[1], t, 'term');
    }
    const hiRe = /==([^=]{3,50})==/g;
    while ((m = hiRe.exec(t)) !== null) {
      add(m[1], t, 'highlight');
    }
  }

  // Fallback for plain notes with no headings/bolds: take leading non-empty bullets/sentences
  if (concepts.length === 0) {
    for (const raw of lines) {
      const t = raw.trim().replace(/^[-*]\s+/, '');
      if (t.length >= 14 && !t.startsWith('#')) {
        const short = t.split(/[:.;]/)[0].slice(0, 48);
        add(short, t, 'term');
        if (concepts.length >= 8) break;
      }
    }
  }

  return concepts.slice(0, 24);
}

export function evaluateBlurt(note: NoteItem, userRecall: string): BlurtResult {
  const concepts = extractNoteConcepts(note);
  const recallLower = userRecall.toLowerCase();
  const recallTokens = new Set(significantTokens(userRecall));

  const graded: BlurtConcept[] = concepts.map((c) => {
    const labelLower = c.label.toLowerCase();
    // Match exact label OR any parenthetical alias (e.g. "France (Clemenceau)" matches "Clemenceau")
    const aliasMatch = c.label.match(/\(([^)]{3,})\)/);
    const baseLabel = c.label.replace(/\([^)]*\)/g, '').trim().toLowerCase();
    let matched =
      (labelLower.length >= 3 && recallLower.includes(labelLower)) ||
      (baseLabel.length >= 4 && recallLower.includes(baseLabel)) ||
      Boolean(aliasMatch && recallLower.includes(aliasMatch[1].trim().toLowerCase()));
    if (!matched) {
      const tokens = significantTokens(c.label);
      if (tokens.length > 0) {
        const hitCount = tokens.filter((tk) => {
          if (recallTokens.has(tk)) return true;
          // Simple prefix stem match (e.g. "gradient" vs "gradients")
          for (const rt of recallTokens) {
            if (rt.length >= 4 && tk.length >= 4 && (rt.startsWith(tk.slice(0, 4)) || tk.startsWith(rt.slice(0, 4)))) {
              return true;
            }
          }
          return false;
        }).length;
        matched = hitCount / tokens.length >= 0.5;
      }
    }
    return { ...c, matched };
  });

  const matchedCount = graded.filter((c) => c.matched).length;
  const totalCount = graded.length;
  const scorePct = totalCount > 0 ? Math.round((matchedCount / totalCount) * 100) : 0;

  return {
    scorePct,
    matchedCount,
    totalCount,
    concepts: graded,
    missedTerms: graded.filter((c) => !c.matched),
  };
}

// --- Weighted Grade Ledger & Final Exam Solver ---

export interface GradeResult {
  currentPct: number | null;
  gradedWeight: number;
  totalWeight: number;
  neededOnFinal: number | null;
  letter: string;
  achievable: boolean;
}

export function letterForPercent(pct: number): string {
  if (pct >= 93) return 'A';
  if (pct >= 90) return 'A-';
  if (pct >= 87) return 'B+';
  if (pct >= 83) return 'B';
  if (pct >= 80) return 'B-';
  if (pct >= 77) return 'C+';
  if (pct >= 73) return 'C';
  if (pct >= 70) return 'C-';
  if (pct >= 67) return 'D+';
  if (pct >= 60) return 'D';
  return 'F';
}

export function computeCourseGrade(data: GradeCourseData): GradeResult {
  let weightedSum = 0;
  let gradedWeight = 0;
  let totalWeight = 0;

  for (const cat of data.categories) {
    const w = Math.max(0, cat.weight || 0);
    totalWeight += w;
    if (cat.earned !== null && cat.earned !== undefined && !Number.isNaN(cat.earned)) {
      const pct =
        cat.possible && cat.possible > 0 ? (cat.earned / cat.possible) * 100 : cat.earned;
      weightedSum += (pct / 100) * w;
      gradedWeight += w;
    }
  }

  const currentPct = gradedWeight > 0 ? Math.round((weightedSum / gradedWeight) * 1000) / 10 : null;
  const fw = Math.max(0, data.finalWeight || 0);

  let neededOnFinal: number | null = null;
  let achievable = true;
  if (fw > 0 && gradedWeight > 0) {
    // Compare against the graded coursework + final exam weight only (never count blank categories as 0%)
    const effectiveTotal = gradedWeight + fw;
    const targetPoints = (data.targetGrade / 100) * effectiveTotal;
    const rawNeeded = ((targetPoints - weightedSum) / fw) * 100;
    neededOnFinal = Math.round(rawNeeded * 10) / 10;
    achievable = rawNeeded <= 100;
  }

  return {
    currentPct,
    gradedWeight,
    totalWeight,
    neededOnFinal,
    letter: currentPct !== null ? letterForPercent(currentPct) : '—',
    achievable,
  };
}

export function ensureGradeTemplate(course: Course): GradeCourseData {
  return {
    courseId: course.id,
    targetGrade: 90,
    finalWeight: 25,
    categories: [
      { id: uid('gc'), name: 'Homework & Quizzes', weight: 30, earned: null, possible: 100 },
      { id: uid('gc'), name: 'Midterms', weight: 35, earned: null, possible: 100 },
      { id: uid('gc'), name: 'Labs / Participation', weight: 10, earned: null, possible: 100 },
    ],
  };
}

// --- 91-Day Ink Heatmap & Subject Breakdown ---

export interface HeatmapDay {
  date: string;
  minutes: number;
  cards: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export function buildHeatmapData(
  logs: StudyLogEntry[],
  days = 91
): {
  grid: HeatmapDay[];
  streak: number;
  totalMinutes: number;
  totalCards: number;
  byCourse: Array<{ courseId: string; minutes: number; cards: number }>;
} {
  const today = todayKey();
  const byDate = new Map<string, { minutes: number; cards: number }>();
  const byCourseMap = new Map<string, { minutes: number; cards: number }>();

  let totalMinutes = 0;
  let totalCards = 0;

  for (const entry of logs) {
    totalMinutes += entry.minutes;
    totalCards += entry.cardsReviewed;
    const d = byDate.get(entry.date) ?? { minutes: 0, cards: 0 };
    d.minutes += entry.minutes;
    d.cards += entry.cardsReviewed;
    byDate.set(entry.date, d);

    const cid = entry.courseId ?? '__general';
    const c = byCourseMap.get(cid) ?? { minutes: 0, cards: 0 };
    c.minutes += entry.minutes;
    c.cards += entry.cardsReviewed;
    byCourseMap.set(cid, c);
  }

  const grid: HeatmapDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const dk = addDays(today, -i);
    const val = byDate.get(dk) ?? { minutes: 0, cards: 0 };
    const score = val.minutes + val.cards * 0.7;
    const level: 0 | 1 | 2 | 3 | 4 =
      score <= 0 ? 0 : score < 15 ? 1 : score < 35 ? 2 : score < 65 ? 3 : 4;
    grid.push({ date: dk, minutes: val.minutes, cards: val.cards, level });
  }

  // Current gentle streak (counts backwards from today, allowing today to still be empty if yesterday had activity)
  let streak = 0;
  let cursor = today;
  const todayVal = byDate.get(today);
  if (!todayVal || (todayVal.minutes <= 0 && todayVal.cards <= 0)) {
    cursor = addDays(today, -1);
  }
  while (true) {
    const v = byDate.get(cursor);
    if (v && (v.minutes > 0 || v.cards > 0)) {
      streak += 1;
      cursor = addDays(cursor, -1);
    } else {
      break;
    }
  }

  const byCourse = Array.from(byCourseMap.entries())
    .map(([courseId, v]) => ({ courseId, ...v }))
    .sort((a, b) => b.minutes + b.cards - (a.minutes + a.cards));

  return { grid, streak, totalMinutes, totalCards, byCourse };
}
