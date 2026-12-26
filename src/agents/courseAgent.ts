import { Course, NoteItem, TaskItem, TaskPriority } from '../types';
import { extractDateFromText } from './inboxAgent';
import { todayKey, uid } from '../lib/date';
import { escapeRegExp, stripLatexForPreview } from '../lib/utils';
import { extractFrontmatter } from '../lib/vaultTree';

export function parseNaturalTask(
  input: string,
  courses: Course[]
): {
  title: string;
  courseId?: string;
  dueDate: string | null;
  estMinutes: number;
  priority: TaskPriority;
} {
  let text = input.trim();

  // Priority marker
  let priority: TaskPriority = 'normal';
  if (/!high|!urgent|!1|\bhigh priority\b|\burgent\b/i.test(text)) {
    priority = 'high';
  } else if (/!low|!3|\blow priority\b/i.test(text)) {
    priority = 'low';
  }
  text = text.replace(/!(high|urgent|low|1|2|3)\b/gi, '').trim();

  // Duration: "60m", "90min", "1.5h", "2 hrs"
  let estMinutes = 45;
  const durMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins)\b/i);
  if (durMatch) {
    const val = parseFloat(durMatch[1]);
    estMinutes = /^h/i.test(durMatch[2]) ? Math.round(val * 60) : Math.round(val);
    estMinutes = Math.max(15, Math.min(240, estMinutes));
    text = text.replace(durMatch[0], '').trim();
  }

  // Course detection ("#bio" or course code or dept word) — only strip #token if it matched a course
  let matchedCourse: Course | undefined;
  const bangCourse = text.match(/#([a-z0-9]+)/i);
  if (bangCourse) {
    const q = bangCourse[1].toLowerCase();
    matchedCourse = courses.find(
      (c) => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)
    );
    if (matchedCourse) {
      text = text.replace(bangCourse[0], '').trim();
    }
  }
  if (!matchedCourse) {
    matchedCourse = courses.find((c) => {
      const code = c.code.toLowerCase();
      const dept = code.split(' ')[0];
      return text.toLowerCase().includes(code) || (dept.length >= 2 && new RegExp(`(^|[^a-z0-9])${escapeRegExp(dept)}([^a-z0-9]|$)`, 'i').test(text));
    });
  }

  // Due date
  const dueDate = extractDateFromText(text, todayKey());

  // Clean trailing "by tomorrow" / "due fri"
  const title = text
    .replace(/\b(by|due|on|before)\s+(today|tonight|tomorrow|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d{1,2}\/\d{1,2}|[a-z]{3,9}\s+\d{1,2})\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: title || input.trim(),
    courseId: matchedCourse?.id,
    dueDate,
    estMinutes,
    priority,
  };
}

export function extractTasksFromText(
  rawText: string,
  courses: Course[],
  defaultCourseId?: string
): Array<{
  title: string;
  courseId?: string;
  dueDate: string | null;
  estMinutes: number;
  priority: TaskPriority;
}> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[-*]\s*\[[xX]\]\s*/.test(l) && !/^#+\s+/.test(l))
    .map((l) => l.replace(/^[-•*]\s*\[\s\]\s*/, '').replace(/^[-•*\d.)]+\s*/, '').replace(/^TODO:?\s*/i, '').trim())
    .filter((l) => l.length >= 6);

  return lines.map((line) => {
    const parsed = parseNaturalTask(line, courses);
    return {
      ...parsed,
      courseId: parsed.courseId ?? defaultCourseId,
    };
  });
}

export function extractTasksFromNote(
  note: NoteItem,
  courses: Course[]
): Array<Omit<TaskItem, 'id' | 'createdAt'>> {
  const body = extractFrontmatter(note.content).body.replace(/```[\s\S]*?```/g, '');
  const lines = body.split(/\r?\n/);
  const hits: string[] = [];

  for (const line of lines) {
    const t = line.trim();
    if (/^[-*]\s*\[[xX]\]\s+/.test(t)) continue;
    if (/^[-*]\s*\[\s\]\s+/.test(t)) {
      hits.push(t.replace(/^[-*]\s*\[\s\]\s+/, ''));
    } else if (/^(todo|action|task):/i.test(t)) {
      hits.push(t.replace(/^(todo|action|task):\s*/i, ''));
    } else if (/\b(need to|submit|turn in|due\s+(mon|tue|wed|thu|fri|sat|sun|today|tomorrow|\d)|email\s+[A-Z]|finish\s+draft)\b/i.test(t) && t.length < 140) {
      hits.push(t.replace(/^[-•*]\s*/, ''));
    }
  }

  return [...new Set(hits)].slice(0, 8).map((h) => {
    const parsed = parseNaturalTask(h, courses);
    return {
      title: parsed.title,
      courseId: parsed.courseId ?? note.courseId,
      dueDate: parsed.dueDate,
      estMinutes: parsed.estMinutes,
      priority: parsed.priority,
      status: 'todo',
      subtasks: [],
      notes: `From note: ${note.title}`,
    };
  });
}

export function summarizeNote(note: NoteItem): string[] {
  const body = extractFrontmatter(note.content).body.replace(/```[\s\S]*?```/g, '');
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('$$') && !l.startsWith('\\[') && !l.startsWith('\\]'));

  const headings = lines
    .filter((l) => /^#{1,3}\s+/.test(l))
    .map((l) => stripLatexForPreview(l.replace(/^#+\s+/, '')));
  const bullets = lines
    .filter((l) => /^[-*]\s+/.test(l) && !/^[-*]\s*\[x\]/i.test(l))
    .map((l) => stripLatexForPreview(l.replace(/^[-*]\s*(\[\s\]\s*)?/, '').replace(/\*\*/g, '')));

  const keySentences = lines
    .filter((l) => !/^#|^[-*]/.test(l) && l.length > 24)
    .map((l) => stripLatexForPreview(l.replace(/\*\*/g, '')));

  const picks: string[] = [];
  if (headings.length > 0) {
    picks.push(`Covers: ${headings.slice(0, 3).join(' · ')}`);
  }
  for (const item of [...bullets.filter((b) => /exam|due|key|theorem|rule|formula|remember|cause|result/i.test(b)), ...keySentences, ...bullets]) {
    if (picks.length >= 3) break;
    const clean = item.trim();
    if (!clean) continue;
    const clipped = clean.length > 110 ? clean.slice(0, 107).trimEnd() + '…' : clean;
    if (!picks.includes(clipped)) picks.push(clipped);
  }

  return picks.length > 0 ? picks : [`Draft note in progress (${note.content.length} chars).`];
}

export function createTaskFromSuggestion(s: {
  title: string;
  courseId?: string;
  dueDate: string | null;
  estMinutes: number;
  priority: TaskPriority;
}): TaskItem {
  return {
    id: uid('task'),
    title: s.title,
    courseId: s.courseId,
    dueDate: s.dueDate,
    estMinutes: s.estMinutes,
    priority: s.priority,
    status: 'todo',
    subtasks: [],
    createdAt: new Date().toISOString(),
  };
}
