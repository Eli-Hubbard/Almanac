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

export interface FlashcardDraft {
  front: string;
  back: string;
  courseId?: string;
  tags: string[];
}

function detectCourseInText(text: string, courses: Course[], fallbackCourseId?: string): Course | undefined {
  const lower = text.toLowerCase();
  const hit = courses.find((c) => {
    const code = c.code.toLowerCase();
    const dept = code.split(' ')[0];
    return (
      lower.includes(code) ||
      (dept.length >= 2 && new RegExp(`(^|[^a-z0-9])${escapeRegExp(dept)}([^a-z0-9]|$)`, 'i').test(text)) ||
      lower.includes(c.name.toLowerCase().split(' ')[0])
    );
  });
  return hit ?? (fallbackCourseId ? courses.find((c) => c.id === fallbackCourseId) : undefined);
}

/**
 * Deterministic natural-language -> Markdown flashcard builder (works 100% offline).
 * Handles: "front / back", "Term: definition", "X is/means/produces Y", multi-line lists,
 * and concept prompts like "Explain Stokes' theorem for CALC 240".
 */
export function buildFlashcardsFromPrompt(
  rawPrompt: string,
  courses: Course[],
  defaultCourseId?: string
): FlashcardDraft[] {
  const text = rawPrompt.trim();
  if (!text) return [];
  const matchedCourse = detectCourseInText(text, courses, defaultCourseId);
  const tagSet = new Set<string>(['archivist']);
  if (matchedCourse) tagSet.add(matchedCourse.code.split(' ')[0].toLowerCase());
  const tags = Array.from(tagSet);

  // Strip conversational lead-in ("make me a flashcard about ...", "create card:")
  const stripped = text
    .replace(/^(?:please\s+)?(?:can you\s+)?(?:make|create|draft|add|build|generate)\s+(?:me\s+)?(?:a\s+|an\s+|some\s+|\d+\s+)?(?:markdown\s+)?(?:flash\s*cards?|index\s*cards?|cards?)\s*(?:for|about|on|explaining|that\s+says|of|:)?\s*/i, '')
    .trim();

  // Case 1: Multi-line pairs or list items ("Term: Def" or "Q -> A")
  const lines = stripped.split(/\r?\n/).map((l) => l.replace(/^[-*•\d.)]+\s*/, '').trim()).filter(Boolean);
  if (lines.length > 1) {
    const out: FlashcardDraft[] = [];
    for (const ln of lines) {
      const pair = ln.match(/^(.{2,100}?)\s*(?::|::|\||=>|->|\s+-\s+|\s+—\s+)\s*(.{3,})$/);
      if (pair) {
        out.push({
          front: `**${pair[1].replace(/\*\*/g, '').trim()}**`,
          back: pair[2].trim(),
          courseId: matchedCourse?.id,
          tags,
        });
      }
    }
    if (out.length > 0) return out.slice(0, 8);
  }

  // Case 2: Single explicit delimiter ("Q / A", "Term: definition", "Front -> Back")
  const explicit = stripped.match(/^(.{2,120}?)\s*(?::|::|=>|->|\s+\/\s+|\s+—\s+)\s*(.{3,})$/);
  if (explicit) {
    const f = explicit[1].trim();
    const b = explicit[2].trim();
    const parts = b.split(/\s*;\s*|\s*,\s*(?=[A-Z])/).filter(Boolean);
    const formattedBack = parts.length > 1 ? parts.map((p) => `- ${p}`).join('\n') : b;
    return [
      {
        front: f.endsWith('?') ? f : `**${f.replace(/\*\*/g, '')}**`,
        back: formattedBack,
        courseId: matchedCourse?.id,
        tags,
      },
    ];
  }

  // Case 3: Natural sentence definition ("X is/means/states/occurs/produces/measures Y")
  const defMatch = stripped.match(/^([A-Za-z0-9'’\s()-]{2,72}?)\s+(is|are|means|states|occurs|happens|takes place|produces|measures|equals|describes|connects|defines)\s+(.{6,})$/i);
  if (defMatch) {
    const topic = defMatch[1].trim();
    const verb = defMatch[2].trim();
    const rest = defMatch[3].trim().replace(/\.$/, '');
    const bullets = rest.split(/\s+and\s+/i).map((p) => p.trim()).filter((p) => p.length >= 6);
    const back =
      bullets.length >= 2 && bullets.length <= 4
        ? `**${topic}** ${verb}:\n${bullets.map((p) => `- ${p}`).join('\n')}`
        : `**${topic}** ${verb} ${rest}.`;
    return [
      {
        front: `What ${/^are$/i.test(verb) ? 'are' : 'is'} **${topic}**?`,
        back,
        courseId: matchedCourse?.id,
        tags,
      },
    ];
  }

  // Case 4: Open-ended topic prompt ("explain Bayes theorem with formula and example")
  const cleanedTopic = stripped
    .replace(/\bfor\s+[A-Z]{2,5}\s*\d{2,4}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const front = cleanedTopic.endsWith('?')
    ? cleanedTopic
    : `Explain **${cleanedTopic.replace(/\.$/, '')}**`;

  const wantsFormula = /\b(formula|equation|identity|law|theorem)\b/i.test(text);
  const wantsExample = /\bexample\b/i.test(text);
  const bullets: string[] = [
    `- **Core idea:** Add the key takeaway in your own words.`,
    ...(wantsFormula ? ['- **Formula:** `write formula here`'] : []),
    ...(wantsExample ? ['- **Example:** Add one quick worked case.'] : []),
    `- **Source cue:** Linked via Archivist prompt.`,
  ];

  return [
    {
      front,
      back: bullets.join('\n'),
      courseId: matchedCourse?.id,
      tags,
    },
  ];
}

/**
 * Optional Gemini upgrade for natural-language Markdown flashcard drafting.
 * Falls back silently to null if no key or request fails.
 */
export async function optionalGeminiFlashcards(
  apiKey: string,
  model: string,
  prompt: string,
  courses: Course[],
  defaultCourseId?: string
): Promise<FlashcardDraft[] | null> {
  const key = apiKey.trim();
  if (!key) return null;
  const courseList = courses.map((c) => `${c.id}: ${c.code} (${c.name})`).join('\n');
  const systemText =
    'You are Archivist, a concise scholarly flashcard maker. Return ONLY valid JSON array of 1 to 4 flashcards: [{"front":"string with clean markdown","back":"string with concise markdown bullets/bold/inline code","courseCode":"optional matching code","tags":["short"]}]. No prose outside JSON.';

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.0-flash')}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents: [
            {
              role: 'user',
              parts: [{ text: `Courses:\n${courseList}\n\nRequest: ${prompt}` }],
            },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 600 },
        }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    const jsonMatch = raw.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as Array<{
      front?: string;
      back?: string;
      courseCode?: string;
      tags?: string[];
    }>;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed
      .filter((c) => typeof c.front === 'string' && c.front.trim() && typeof c.back === 'string' && c.back.trim())
      .slice(0, 5)
      .map((c) => {
        const found = c.courseCode
          ? courses.find((x) => x.code.toLowerCase().includes(c.courseCode!.toLowerCase()))
          : undefined;
        return {
          front: c.front!.trim(),
          back: c.back!.trim(),
          courseId: found?.id ?? defaultCourseId,
          tags: Array.isArray(c.tags) && c.tags.length > 0 ? c.tags.slice(0, 4).map(String) : ['archivist'],
        };
      });
  } catch {
    return null;
  }
}
