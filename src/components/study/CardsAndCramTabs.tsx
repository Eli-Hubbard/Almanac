import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarEvent,
  Course,
  ExamTarget,
  FsrsRating,
  NoteItem,
  StudyCard,
  StudyState,
} from '../../types';
import { diffDays, formatDateShort, todayKey, uid } from '../../lib/date';
import {
  createNewFsrs,
  formatInterval,
  getRetrievability,
  isCardDue,
  previewIntervals,
  reviewFsrs,
} from '../../lib/fsrs';
import {
  buildCramQueue,
  cardsMatchingExam,
  computeExamPlan,
} from '../../lib/studyEngine';
import { playCardFlip } from '../../lib/libraryAudio';
import {
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconEdit,
  IconNote,
  IconPlus,
  IconPrint,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconX,
} from '../Icons';

export interface CardsTabProps {
  study: StudyState;
  courses: Course[];
  notes: NoteItem[];
  onUpdateStudy: (updater: (prev: StudyState) => StudyState) => void;
  onSyncFromNotes: () => void;
  onAskArchivistCard?: (prompt: string, defaultCourseId?: string) => Promise<void> | void;
  onOpenNote?: (noteId: string) => void;
  onLogActivity: (entry: {
    minutes: number;
    cardsReviewed: number;
    courseId?: string;
    kind: 'cards' | 'cram';
  }) => void;
  onShowToast: (text: string) => void;
}

export interface CramTabProps {
  study: StudyState;
  courses: Course[];
  events: CalendarEvent[];
  onUpdateStudy: (updater: (prev: StudyState) => StudyState) => void;
  onLogActivity: (entry: {
    minutes: number;
    cardsReviewed: number;
    courseId?: string;
    kind: 'cram';
  }) => void;
  onOpenNote?: (noteId: string) => void;
  onShowToast: (text: string) => void;
}

type OrderMode = 'sequential' | 'interleaved';

const MS_PER_DAY = 86_400_000;

const RATING_META: Array<{ rating: FsrsRating; label: string; tone: string; hint: string }> = [
  { rating: 1, label: 'Again', tone: 'var(--accent)', hint: '1' },
  { rating: 2, label: 'Hard', tone: 'var(--ink-muted)', hint: '2' },
  { rating: 3, label: 'Good', tone: 'var(--ink)', hint: '3' },
  { rating: 4, label: 'Easy', tone: 'var(--accent-ink)', hint: '4' },
];

function StarGlyph({ filled = false, size = 14 }: { filled?: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.6 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8" />
    </svg>
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function stableHash(str: string, seed: number): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function sortSequential(cards: StudyCard[]): StudyCard[] {
  return [...cards].sort((a, b) => {
    const aNote = (a.sourceNoteTitle ?? a.courseId ?? '').toLowerCase();
    const bNote = (b.sourceNoteTitle ?? b.courseId ?? '').toLowerCase();
    if (aNote !== bNote) return aNote.localeCompare(bNote);
    if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
    return a.id.localeCompare(b.id);
  });
}

function sortInterleaved(cards: StudyCard[], seed: number): StudyCard[] {
  const buckets = new Map<string, StudyCard[]>();
  for (const card of cards) {
    const key = card.courseId || card.sourceNoteId || '__general';
    const arr = buckets.get(key) ?? [];
    arr.push(card);
    buckets.set(key, arr);
  }
  const bucketLists = Array.from(buckets.entries())
    .sort((a, b) => stableHash(a[0], seed) - stableHash(b[0], seed))
    .map(([, arr]) => arr.sort((a, b) => stableHash(a.id, seed) - stableHash(b.id, seed)));

  const out: StudyCard[] = [];
  let cursor = 0;
  while (true) {
    let added = false;
    for (const list of bucketLists) {
      if (cursor < list.length) {
        out.push(list[cursor]);
        added = true;
      }
    }
    if (!added) break;
    cursor += 1;
  }
  return out;
}

function courseCodeFor(courseId: string | undefined, courseMap: Map<string, Course>): string | null {
  if (!courseId) return null;
  return courseMap.get(courseId)?.code ?? null;
}

function formatDueBadge(card: StudyCard, now: Date): { label: string; isDue: boolean } {
  if (card.fsrs.state === 'new') return { label: 'New', isDue: true };
  if (isCardDue(card.fsrs, now)) return { label: 'Due now', isDue: true };
  const dueMs = new Date(card.fsrs.due).getTime();
  const diffMs = dueMs - now.getTime();
  if (diffMs < 60 * 60 * 1000) {
    return { label: `${Math.max(1, Math.round(diffMs / 60_000))}m`, isDue: false };
  }
  if (diffMs < MS_PER_DAY) {
    return { label: `${Math.max(1, Math.round(diffMs / 3_600_000))}h`, isDue: false };
  }
  return { label: `In ${formatInterval(Math.ceil(diffMs / MS_PER_DAY))}`, isDue: false };
}

function formatDaysLeft(daysLeft: number): string {
  if (daysLeft <= 0) return 'Today';
  if (daysLeft === 1) return '1 day left';
  return `${daysLeft} days left`;
}

function isCardWeak(card: StudyCard, now: Date): boolean {
  if (card.fsrs.state === 'new') return false;
  return getRetrievability(card.fsrs, now) < 0.85 || card.fsrs.lapses > 0;
}

const inlineCodePillStyle: React.CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: '0.88em',
  padding: '1px 5px',
  borderRadius: 4,
  border: '1px solid var(--rule-soft)',
  background: 'var(--paper-tint)',
  color: 'var(--ink)',
};

function renderInlineCardMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <strong key={key} style={{ fontWeight: 600 }}>
          {renderInlineCardMarkdown(inner, `${key}-b`)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} style={inlineCodePillStyle}>
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

function renderCardMarkdown(text: string): React.ReactNode {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyIdx: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul
        key={`ul-${keyIdx}`}
        style={{
          margin: 0,
          paddingLeft: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
          listStyleType: 'disc',
        }}
      >
        {listItems.map((item, idx) => (
          <li key={`li-${keyIdx}-${idx}`} style={{ overflowWrap: 'anywhere' }}>
            {renderInlineCardMarkdown(item, `li-${keyIdx}-${idx}`)}
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const bulletMatch = rawLine.match(/^\s*-\s+(.*)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }
    flushList(idx);
    if (rawLine.trim().length === 0) return;
    blocks.push(
      <p key={`p-${idx}`} style={{ margin: 0, overflowWrap: 'anywhere' }}>
        {renderInlineCardMarkdown(rawLine, `p-${idx}`)}
      </p>
    );
  });

  flushList(lines.length);

  if (blocks.length === 0) return null;
  if (blocks.length === 1) return blocks[0];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {blocks}
    </div>
  );
}

const fieldStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 11px',
  border: '1px solid var(--rule)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--paper-card)',
  color: 'var(--ink)',
  fontFamily: 'var(--font-sans)',
  fontSize: 13.5,
  lineHeight: 1.45,
};

const selectStyle: React.CSSProperties = {
  minHeight: 34,
  padding: '0 10px',
  border: '1px solid var(--rule)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--paper-card)',
  color: 'var(--ink)',
  fontFamily: 'var(--font-sans)',
  fontSize: 12.5,
};

const indexCardBaseStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  maxWidth: 680,
  margin: '0 auto',
  minHeight: 270,
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  borderRadius: 'var(--radius)',
  border: '1px solid var(--rule)',
  backgroundColor: 'var(--paper-card)',
  backgroundImage:
    'linear-gradient(to bottom, transparent 0, transparent 51px, color-mix(in srgb, var(--accent) 32%, transparent) 51px, color-mix(in srgb, var(--accent) 32%, transparent) 52px, transparent 52px), repeating-linear-gradient(to bottom, transparent 0, transparent 31px, var(--rule-soft) 31px, var(--rule-soft) 32px)',
  backgroundPosition: '0 0, 0 52px',
  padding: '14px 24px 20px',
  boxShadow: 'var(--shadow-soft)',
  cursor: 'pointer',
  userSelect: 'none',
  transition: 'border-color 220ms var(--ease-lux), transform 220ms var(--ease-lux), box-shadow 220ms var(--ease-lux)',
};

const punchHoleStyle: React.CSSProperties = {
  position: 'absolute',
  top: 16,
  left: 14,
  width: 11,
  height: 11,
  borderRadius: '50%',
  border: '1px solid var(--rule-strong)',
  background: 'var(--paper)',
  boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.14)',
  pointerEvents: 'none',
};

const kindBadgeStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '2px 7px',
  borderRadius: 4,
  border: '1px solid var(--rule)',
  background: 'var(--paper-tint)',
  color: 'var(--ink-muted)',
  fontFamily: 'var(--font-mono)',
  fontSize: 10,
  fontWeight: 500,
  letterSpacing: '0.07em',
  textTransform: 'uppercase',
};

const panelStyle: React.CSSProperties = {
  border: '1px solid var(--rule)',
  borderRadius: 'var(--radius)',
  background: 'var(--paper-card)',
  padding: '18px 20px',
  boxShadow: 'var(--shadow-soft)',
};

export function CardsTab({
  study,
  courses,
  notes,
  onUpdateStudy,
  onSyncFromNotes,
  onAskArchivistCard,
  onOpenNote,
  onLogActivity,
  onShowToast,
}: CardsTabProps) {
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [mode, setMode] = useState<OrderMode>('interleaved');
  const [shuffleSeed] = useState<number>(() => Math.floor(Math.random() * 1_000_000) + 17);
  const [isFlipped, setIsFlipped] = useState(false);
  const [currentCardId, setCurrentCardId] = useState<string | null>(null);
  const [reviewAheadQueue, setReviewAheadQueue] = useState<string[] | null>(null);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const [sessionAgain, setSessionAgain] = useState(0);

  // Ask Archivist card creator
  const [archivistPrompt, setArchivistPrompt] = useState('');
  const [archivistBusy, setArchivistBusy] = useState(false);

  // + New card inline form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newCourseId, setNewCourseId] = useState('');

  // Drawer list
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [drawerStarredOnly, setDrawerStarredOnly] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState('');
  const [editBack, setEditBack] = useState('');
  const [editCourseId, setEditCourseId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const cardMap = useMemo(() => new Map(study.cards.map((c) => [c.id, c])), [study.cards]);

  // Identify cards whose new-card introduction is paused by a Gentle Catch-Up exam target
  const pausedNewIds = useMemo(() => {
    const set = new Set<string>();
    for (const exam of study.exams) {
      if (!exam.pauseNew) continue;
      for (const card of cardsMatchingExam(study.cards, exam)) {
        if (card.fsrs.state === 'new') set.add(card.id);
      }
    }
    return set;
  }, [study.cards, study.exams]);

  const filteredCards = useMemo(() => {
    if (courseFilter === 'all') return study.cards;
    return study.cards.filter((c) => c.courseId === courseFilter);
  }, [study.cards, courseFilter]);

  const stats = useMemo(() => {
    const now = new Date();
    let dueCount = 0;
    let newCount = 0;
    let pausedCount = 0;
    let rSum = 0;
    let reviewedCount = 0;

    for (const card of filteredCards) {
      if (card.fsrs.state === 'new') {
        newCount += 1;
        if (pausedNewIds.has(card.id)) {
          pausedCount += 1;
        } else if (isCardDue(card.fsrs, now)) {
          dueCount += 1;
        }
      } else {
        reviewedCount += 1;
        rSum += getRetrievability(card.fsrs, now);
        if (isCardDue(card.fsrs, now)) dueCount += 1;
      }
    }

    const avgRetrievability =
      reviewedCount > 0 ? Math.round((rSum / reviewedCount) * 100) : null;

    return {
      dueCount,
      newCount,
      pausedCount,
      totalCount: filteredCards.length,
      reviewedCount,
      avgRetrievability,
    };
  }, [filteredCards, pausedNewIds]);

  const dueQueue = useMemo(() => {
    const now = new Date();
    const due = filteredCards.filter((card) => {
      if (card.fsrs.state === 'new' && pausedNewIds.has(card.id)) return false;
      return isCardDue(card.fsrs, now);
    });
    return mode === 'sequential' ? sortSequential(due) : sortInterleaved(due, shuffleSeed);
  }, [filteredCards, pausedNewIds, mode, shuffleSeed]);

  const isReviewAhead = reviewAheadQueue !== null;

  const activeQueue = useMemo(() => {
    if (reviewAheadQueue !== null) {
      return reviewAheadQueue
        .map((id) => cardMap.get(id))
        .filter((c): c is StudyCard => Boolean(c));
    }
    return dueQueue;
  }, [reviewAheadQueue, cardMap, dueQueue]);

  const activeCard = useMemo(() => {
    if (activeQueue.length === 0) return null;
    if (currentCardId) {
      const match = activeQueue.find((c) => c.id === currentCardId);
      if (match) return match;
    }
    return activeQueue[0];
  }, [activeQueue, currentCardId]);

  const nextDueLabel = useMemo(() => {
    const now = new Date();
    const upcoming = filteredCards
      .filter((c) => c.fsrs.state !== 'new' && !isCardDue(c.fsrs, now))
      .sort((a, b) => new Date(a.fsrs.due).getTime() - new Date(b.fsrs.due).getTime());
    if (upcoming.length === 0) return null;
    return formatDueBadge(upcoming[0], now).label;
  }, [filteredCards]);

  const intervalPreviews = useMemo(() => {
    if (!activeCard) return null;
    return previewIntervals(activeCard.fsrs, study.desiredRetention);
  }, [activeCard, study.desiredRetention]);

  const flipCard = useCallback(() => {
    if (!activeCard) return;
    playCardFlip();
    setIsFlipped((prev) => !prev);
  }, [activeCard]);

  const rateCard = useCallback(
    (rating: FsrsRating) => {
      if (!activeCard) return;
      const ratedId = activeCard.id;
      const outcome = reviewFsrs(activeCard.fsrs, rating, study.desiredRetention);

      onUpdateStudy((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === ratedId ? { ...c, fsrs: outcome.next } : c)),
      }));

      onLogActivity({
        minutes: 0,
        cardsReviewed: 1,
        courseId: activeCard.courseId,
        kind: 'cards',
      });

      setSessionReviewed((n) => n + 1);
      if (rating === 1) setSessionAgain((n) => n + 1);

      if (reviewAheadQueue !== null) {
        const rest = reviewAheadQueue.filter((id) => id !== ratedId);
        if (rating === 1) {
          const insertAt = Math.min(rest.length, 3);
          const nextQueue = [...rest];
          nextQueue.splice(insertAt, 0, ratedId);
          setReviewAheadQueue(nextQueue);
          setCurrentCardId(nextQueue[0] ?? null);
          onShowToast('Re-queued in this session · due in 10m');
        } else {
          setReviewAheadQueue(rest);
          setCurrentCardId(rest[0] ?? null);
          if (rest.length === 0) {
            onShowToast('Review ahead complete');
          }
        }
      } else {
        const nextCandidate = dueQueue.find((c) => c.id !== ratedId) ?? null;
        setCurrentCardId(nextCandidate?.id ?? null);
        if (rating === 1) {
          onShowToast('Scheduled again in 10m');
        }
      }

      setIsFlipped(false);
    },
    [activeCard, study.desiredRetention, onUpdateStudy, onLogActivity, reviewAheadQueue, dueQueue, onShowToast]
  );

  // Keyboard navigation: Space flips, 1–4 rates when flipped
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (!activeCard) return;

      if (e.code === 'Space' || e.key === ' ') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON' || tag === 'A') return;
        e.preventDefault();
        flipCard();
        return;
      }

      if (isFlipped && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
        e.preventDefault();
        rateCard(Number(e.key) as FsrsRating);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCard, isFlipped, flipCard, rateCard]);

  const toggleStar = (cardId: string) => {
    onUpdateStudy((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (c.id === cardId ? { ...c, starred: !c.starred } : c)),
    }));
  };

  const handleStartReviewAhead = () => {
    const base = [...filteredCards].sort(
      (a, b) => new Date(a.fsrs.due).getTime() - new Date(b.fsrs.due).getTime()
    );
    const ordered =
      mode === 'sequential' ? sortSequential(base) : sortInterleaved(base, shuffleSeed + 1);
    setReviewAheadQueue(ordered.map((c) => c.id));
    setCurrentCardId(ordered[0]?.id ?? null);
    setIsFlipped(false);
  };

  const handleCreateCard = (e: React.FormEvent) => {
    e.preventDefault();
    const front = newFront.trim();
    const back = newBack.trim();
    if (!front || !back) {
      onShowToast('Add both a front prompt and back answer.');
      return;
    }
    const maxOrder = study.cards.reduce((m, c) => Math.max(m, c.orderIndex), -1);
    const card: StudyCard = {
      id: uid('sc'),
      front,
      back,
      courseId: newCourseId || (courseFilter !== 'all' ? courseFilter : undefined),
      tags: [],
      kind: 'manual',
      fsrs: createNewFsrs(),
      starred: false,
      orderIndex: maxOrder + 1,
    };
    onUpdateStudy((prev) => ({
      ...prev,
      cards: [card, ...prev.cards],
    }));
    setNewFront('');
    setNewBack('');
    setNewCourseId('');
    setShowNewForm(false);
    setCurrentCardId(card.id);
    setIsFlipped(false);
    onShowToast('Added card to Card Stacks');
  };

  const handleAskArchivistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAskArchivistCard || archivistBusy) return;
    const prompt = archivistPrompt.trim();
    if (!prompt) {
      onShowToast('Describe a card for Archivist to draft.');
      return;
    }
    setArchivistBusy(true);
    try {
      await onAskArchivistCard(prompt, courseFilter !== 'all' ? courseFilter : undefined);
      setArchivistPrompt('');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Archivist could not draft that card.');
    } finally {
      setArchivistBusy(false);
    }
  };

  const startEditCard = (card: StudyCard) => {
    setEditingCardId(card.id);
    setEditFront(card.front);
    setEditBack(card.back);
    setEditCourseId(card.courseId ?? '');
    setConfirmDeleteId(null);
  };

  const saveEditCard = (cardId: string) => {
    const front = editFront.trim();
    const back = editBack.trim();
    if (!front || !back) {
      onShowToast('Front and back cannot be empty.');
      return;
    }
    onUpdateStudy((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.id === cardId
          ? { ...c, front, back, courseId: editCourseId || undefined }
          : c
      ),
    }));
    setEditingCardId(null);
    onShowToast('Card updated');
  };

  const deleteCard = (cardId: string) => {
    onUpdateStudy((prev) => ({
      ...prev,
      cards: prev.cards.filter((c) => c.id !== cardId),
    }));
    setConfirmDeleteId(null);
    if (reviewAheadQueue) {
      setReviewAheadQueue(reviewAheadQueue.filter((id) => id !== cardId));
    }
    if (currentCardId === cardId) {
      setCurrentCardId(null);
      setIsFlipped(false);
    }
    onShowToast('Card removed');
  };

  const drawerCards = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return filteredCards.filter((c) => {
      if (drawerStarredOnly && !c.starred) return false;
      if (!q) return true;
      return (
        c.front.toLowerCase().includes(q) ||
        c.back.toLowerCase().includes(q) ||
        (c.sourceNoteTitle ?? '').toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [filteredCards, drawerSearch, drawerStarredOnly]);

  const activeCourseLabel = activeCard ? courseCodeFor(activeCard.courseId, courseMap) : null;
  const retentionPct = Math.round(study.desiredRetention * 100);

  return (
    <div className="study-tab-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 500, margin: 0, color: 'var(--ink)' }}>
            Card Stacks
          </h2>
          <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
            Smart flashcards from your notes
          </span>
        </div>
      </div>

      {/* Compact top control bar */}
      <div
        className="study-toolbar"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingBottom: 12,
          borderBottom: '1px solid var(--rule-soft)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <select
            aria-label="Filter cards by course"
            value={courseFilter}
            onChange={(e) => {
              setCourseFilter(e.target.value);
              setReviewAheadQueue(null);
              setCurrentCardId(null);
              setIsFlipped(false);
            }}
            style={selectStyle}
          >
            <option value="all">All courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>

          <div
            className="seg-group"
            role="group"
            aria-label="Card order mode"
            style={{
              background: 'var(--paper-tint)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--rule-soft)',
            }}
          >
            {(['sequential', 'interleaved'] as OrderMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn btn-xs ${mode === m ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  setMode(m);
                  setIsFlipped(false);
                }}
                style={{ minHeight: 26, textTransform: 'capitalize' }}
              >
                {m === 'sequential' ? 'Sequential' : 'Interleaved'}
              </button>
            ))}
          </div>

          <label
            title="Higher retention schedules cards more frequently"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              color: 'var(--ink-muted)',
              padding: '0 4px',
            }}
          >
            <span>Retention</span>
            <input
              type="range"
              min={0.7}
              max={0.97}
              step={0.01}
              value={study.desiredRetention}
              onChange={(e) => {
                const next = Number(e.target.value);
                onUpdateStudy((prev) => ({ ...prev, desiredRetention: next }));
              }}
              style={{ width: 92, accentColor: 'var(--accent)', cursor: 'pointer' }}
            />
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                color: 'var(--ink)',
                minWidth: 34,
              }}
            >
              {retentionPct}%
            </span>
          </label>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onSyncFromNotes}
            title={`Extract bold terms, :: definitions, headings, and ==cloze== highlights from ${notes.length} note${notes.length === 1 ? '' : 's'}`}
          >
            <IconRefresh size={13} />
            Sync from notes
          </button>

          <button
            type="button"
            className={`btn btn-sm ${showNewForm ? 'btn-accent' : 'btn-primary'}`}
            onClick={() => {
              setShowNewForm((prev) => !prev);
              if (!showNewForm && courseFilter !== 'all') {
                setNewCourseId(courseFilter);
              }
            }}
          >
            {showNewForm ? <IconX size={13} /> : <IconPlus size={13} />}
            {showNewForm ? 'Close form' : 'New card'}
          </button>
        </div>
      </div>

      {/* Compact Ask Archivist card creator */}
      {onAskArchivistCard && (
        <form
          onSubmit={(e) => void handleAskArchivistSubmit(e)}
          className="study-archivist-bar"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: '7px 10px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--rule)',
            background: 'var(--paper-card)',
            boxShadow: 'var(--shadow-soft)',
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 10.5,
              fontWeight: 600,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: 'var(--accent-ink)',
              padding: '2px 7px',
              borderRadius: 4,
              background: 'var(--accent-wash)',
              whiteSpace: 'nowrap',
            }}
          >
            Ask Archivist
          </span>
          <input
            type="text"
            aria-label="Describe a flashcard for Archivist"
            value={archivistPrompt}
            onChange={(e) => setArchivistPrompt(e.target.value)}
            disabled={archivistBusy}
            placeholder='Describe a card for Archivist (e.g. "Mitochondria produces ATP via cellular respiration BIO 180")'
            style={{
              flex: '1 1 260px',
              minWidth: 0,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: 'var(--ink)',
              fontFamily: 'var(--font-sans)',
              fontSize: 13,
              padding: '4px 6px',
            }}
          />
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={archivistBusy || !archivistPrompt.trim()}
            style={{ whiteSpace: 'nowrap', minHeight: 30 }}
          >
            {archivistBusy ? 'Drafting…' : 'Draft card'}
          </button>
        </form>
      )}

      {/* Quiet summary row */}
      <div
        className="study-summary-strip"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          fontSize: 12.5,
          color: 'var(--ink-muted)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
          <span>
            Due{' '}
            <strong style={{ color: stats.dueCount > 0 ? 'var(--accent-ink)' : 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
              {stats.dueCount}
            </strong>
          </span>
          <span>
            New{' '}
            <strong style={{ color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
              {stats.newCount}
            </strong>
          </span>
          <span>
            Total{' '}
            <strong style={{ color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
              {stats.totalCount}
            </strong>
          </span>
          <span
            title={
              stats.reviewedCount > 0
                ? `Average recall probability across ${stats.reviewedCount} reviewed card${stats.reviewedCount === 1 ? '' : 's'}`
                : 'Review a card to measure retrievability'
            }
          >
            Avg retrievability{' '}
            <strong style={{ color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
              {stats.avgRetrievability !== null ? `${stats.avgRetrievability}%` : '—'}
            </strong>
          </span>
          {stats.pausedCount > 0 && (
            <span
              style={{
                padding: '1px 8px',
                borderRadius: 999,
                background: 'var(--paper-tint)',
                border: '1px solid var(--rule-soft)',
                fontSize: 11.5,
              }}
            >
              {stats.pausedCount} new paused (Gentle Catch-Up)
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--ink-faint)' }}>
          {isReviewAhead && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--accent-ink)' }}>
              <span>Reviewing ahead · {activeQueue.length} left</span>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => {
                  setReviewAheadQueue(null);
                  setCurrentCardId(null);
                  setIsFlipped(false);
                }}
              >
                Exit
              </button>
            </span>
          )}
          {!isReviewAhead && sessionReviewed > 0 && (
            <span>
              {sessionReviewed} reviewed this sitting
            </span>
          )}
        </div>
      </div>

      {/* Inline + New card form */}
      {showNewForm && (
        <form
          onSubmit={handleCreateCard}
          style={{
            ...panelStyle,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            maxWidth: 680,
            width: '100%',
            margin: '0 auto',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 500 }}>
              New Card Stacks card
            </span>
            <select
              aria-label="Course for new card"
              value={newCourseId}
              onChange={(e) => setNewCourseId(e.target.value)}
              style={selectStyle}
            >
              <option value="">No course</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}
                </option>
              ))}
            </select>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
            Front (prompt or term)
            <textarea
              rows={2}
              value={newFront}
              onChange={(e) => setNewFront(e.target.value)}
              placeholder="e.g. State the Mean Value Theorem"
              style={{ ...fieldStyle, resize: 'vertical' }}
              autoFocus
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
            Back (answer)
            <textarea
              rows={3}
              value={newBack}
              onChange={(e) => setNewBack(e.target.value)}
              placeholder="Write a clear, concise answer..."
              style={{ ...fieldStyle, resize: 'vertical' }}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowNewForm(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary">
              <IconPlus size={13} />
              Add card
            </button>
          </div>
        </form>
      )}

      {/* Main tactile Index Card stage */}
      {activeCard ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            role="button"
            tabIndex={0}
            aria-label={isFlipped ? 'Card Stacks answer side. Click or press Space to show prompt.' : 'Card Stacks prompt side. Click or press Space to flip.'}
            className={`study-index-card${isFlipped ? ' is-flipped' : ''}`}
            style={indexCardBaseStyle}
            onClick={flipCard}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                flipCard();
              }
            }}
          >
            {/* Subtle corner index hole */}
            <span aria-hidden="true" style={punchHoleStyle} />

            {/* Top card metadata row */}
            <div
              className="study-index-card-head"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                paddingLeft: 18,
                minHeight: 28,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span style={kindBadgeStyle}>{activeCard.kind.toUpperCase()}</span>
                {activeCourseLabel && (
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      color: 'var(--accent-ink)',
                      letterSpacing: '0.03em',
                    }}
                  >
                    {activeCourseLabel}
                  </span>
                )}
                {activeCard.fsrs.state !== 'new' && (
                  <span style={{ fontSize: 11.5, color: 'var(--ink-faint)', fontFamily: 'var(--font-mono)' }}>
                    {Math.round(getRetrievability(activeCard.fsrs) * 100)}% R
                  </span>
                )}
              </div>

              <div
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                onClick={(e) => e.stopPropagation()}
              >
                {activeCard.sourceNoteId && onOpenNote && (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => onOpenNote(activeCard.sourceNoteId!)}
                    title={activeCard.sourceNoteTitle ? `Open "${activeCard.sourceNoteTitle}"` : 'Open source note'}
                  >
                    <IconNote size={12} />
                    Open source note
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  aria-label={activeCard.starred ? 'Remove star' : 'Star card'}
                  aria-pressed={Boolean(activeCard.starred)}
                  onClick={() => toggleStar(activeCard.id)}
                  style={{ color: activeCard.starred ? 'var(--accent)' : 'var(--ink-muted)', padding: '0 7px' }}
                >
                  <StarGlyph filled={Boolean(activeCard.starred)} size={14} />
                </button>
              </div>
            </div>

            {/* Card body */}
            <div
              className="study-index-card-body"
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 14,
                padding: '26px 12px 22px 18px',
              }}
            >
              <div
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: isFlipped ? 18 : 22,
                  lineHeight: 1.45,
                  color: isFlipped ? 'var(--ink-muted)' : 'var(--ink)',
                }}
              >
                {renderCardMarkdown(activeCard.front)}
              </div>

              {isFlipped && (
                <div
                  style={{
                    borderTop: '1px dashed var(--rule-strong)',
                    paddingTop: 14,
                    fontSize: 16,
                    lineHeight: 1.62,
                    color: 'var(--ink)',
                  }}
                >
                  {renderCardMarkdown(activeCard.back)}
                </div>
              )}
            </div>

            {/* Card footer */}
            <div
              className="study-index-card-foot"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                paddingLeft: 18,
                fontSize: 11.5,
                color: 'var(--ink-faint)',
              }}
            >
              <span>
                {activeCard.sourceNoteTitle
                  ? activeCard.sourceNoteTitle
                  : activeCard.kind === 'manual'
                  ? 'Manual card'
                  : 'Study deck'}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                {isFlipped ? 'Keys 1–4 to rate · Space to flip' : 'Click or Space to reveal'}
              </span>
            </div>
          </div>

          {/* Flip / Rating controls */}
          {!isFlipped ? (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={flipCard}
                style={{ minWidth: 196 }}
              >
                Show answer
              </button>
            </div>
          ) : (
            <div
              className="study-rating-bar"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                gap: 10,
                maxWidth: 680,
                width: '100%',
                margin: '0 auto',
              }}
            >
              {RATING_META.map(({ rating, label, tone, hint }) => (
                <button
                  key={rating}
                  type="button"
                  className="btn study-rating-btn"
                  onClick={() => rateCard(rating)}
                  style={{
                    flexDirection: 'column',
                    gap: 2,
                    minHeight: 54,
                    padding: '8px 10px',
                    borderColor: rating === 1 ? 'color-mix(in srgb, var(--accent) 45%, var(--rule))' : 'var(--rule)',
                    background: rating === 3 ? 'var(--paper-tint)' : 'var(--paper-card)',
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 600, color: tone }}>
                    {label}{' '}
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-faint)', fontWeight: 400 }}>
                      [{hint}]
                    </span>
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    {intervalPreviews?.[rating] ?? '—'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : filteredCards.length === 0 ? (
        <div
          style={{
            ...panelStyle,
            maxWidth: 680,
            width: '100%',
            margin: '0 auto',
            textAlign: 'center',
            padding: '44px 28px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, color: 'var(--ink)' }}>
            {courseFilter === 'all' ? 'Your Card Stacks are empty' : 'No cards for this course yet'}
          </div>
          <p style={{ maxWidth: 420, fontSize: 13.5, color: 'var(--ink-muted)' }}>
            Sync automatically from Markdown notes (<code style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>**Term:** definition</code>,{' '}
            <code style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>::</code>, or{' '}
            <code style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>==cloze==</code>) or write a card by hand.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-primary" onClick={onSyncFromNotes}>
              <IconRefresh size={14} />
              Sync from notes
            </button>
            <button type="button" className="btn" onClick={() => setShowNewForm(true)}>
              <IconPlus size={14} />
              New card
            </button>
          </div>
        </div>
      ) : (
        <div
          style={{
            ...panelStyle,
            maxWidth: 680,
            width: '100%',
            margin: '0 auto',
            textAlign: 'center',
            padding: '44px 28px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: '50%',
              background: 'var(--accent-wash)',
              color: 'var(--accent-ink)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IconCheck size={18} />
          </div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 23, color: 'var(--ink)' }}>
            All caught up for today
          </div>
          <p style={{ maxWidth: 420, fontSize: 13.5, color: 'var(--ink-muted)' }}>
            {sessionReviewed > 0
              ? `You reviewed ${sessionReviewed} card${sessionReviewed === 1 ? '' : 's'} this sitting${sessionAgain > 0 ? ` (${sessionAgain} marked Again)` : ''}.`
              : 'Every scheduled card in this deck is resting comfortably above your target retention.'}
            {nextDueLabel ? ` Next card returns ${nextDueLabel.toLowerCase()}.` : ''}
            {stats.pausedCount > 0 ? ` ${stats.pausedCount} new card${stats.pausedCount === 1 ? ' is' : 's are'} paused under Gentle Catch-Up.` : ''}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-primary" onClick={handleStartReviewAhead}>
              Review ahead anyway
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Card Drawer List */}
      <div
        className="study-card-drawer"
        style={{
          border: '1px solid var(--rule)',
          borderRadius: 'var(--radius)',
          background: 'var(--paper-card)',
          overflow: 'hidden',
        }}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen((prev) => !prev)}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            border: 'none',
            background: drawerOpen ? 'var(--paper-tint)' : 'transparent',
            color: 'var(--ink)',
            fontFamily: 'var(--font-sans)',
            fontSize: 13.5,
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          <span>Browse all cards ({filteredCards.length})</span>
          {drawerOpen ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}
        </button>

        {drawerOpen && (
          <div style={{ padding: '12px 16px 16px', borderTop: '1px solid var(--rule-soft)' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <div style={{ position: 'relative', flex: '1 1 220px' }}>
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    display: 'inline-flex',
                    color: 'var(--ink-faint)',
                    pointerEvents: 'none',
                  }}
                >
                  <IconSearch size={13} className="study-search-ico" />
                </span>
                <input
                  type="text"
                  aria-label="Search cards"
                  placeholder="Search prompts, answers, or notes..."
                  value={drawerSearch}
                  onChange={(e) => setDrawerSearch(e.target.value)}
                  style={{ ...fieldStyle, paddingLeft: 30, minHeight: 34, fontSize: 12.5 }}
                />
              </div>
              <button
                type="button"
                className={`btn btn-xs ${drawerStarredOnly ? 'btn-accent' : 'btn-soft'}`}
                onClick={() => setDrawerStarredOnly((v) => !v)}
              >
                <StarGlyph filled={drawerStarredOnly} size={12} />
                Starred only
              </button>
            </div>

            {drawerCards.length === 0 ? (
              <div style={{ padding: '18px 8px', textAlign: 'center', fontSize: 13, color: 'var(--ink-muted)' }}>
                No cards match your current filter.
              </div>
            ) : (
              <div style={{ maxHeight: 380, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(() => {
                  const now = new Date();
                  return drawerCards.map((card) => {
                  const due = formatDueBadge(card, now);
                  const code = courseCodeFor(card.courseId, courseMap);
                  const isEditing = editingCardId === card.id;

                  if (isEditing) {
                    return (
                      <div
                        key={card.id}
                        style={{
                          padding: 12,
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--rule-strong)',
                          background: 'var(--paper)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <input
                          type="text"
                          aria-label="Edit card front"
                          value={editFront}
                          onChange={(e) => setEditFront(e.target.value)}
                          style={fieldStyle}
                        />
                        <textarea
                          rows={2}
                          aria-label="Edit card back"
                          value={editBack}
                          onChange={(e) => setEditBack(e.target.value)}
                          style={{ ...fieldStyle, resize: 'vertical' }}
                        />
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <select
                            aria-label="Edit card course"
                            value={editCourseId}
                            onChange={(e) => setEditCourseId(e.target.value)}
                            style={selectStyle}
                          >
                            <option value="">No course</option>
                            {courses.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.code}
                              </option>
                            ))}
                          </select>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-xs btn-ghost"
                              onClick={() => setEditingCardId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs btn-primary"
                              onClick={() => saveEditCard(card.id)}
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={card.id}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--rule-soft)',
                        background: 'var(--paper)',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          <span style={{ ...kindBadgeStyle, fontSize: 9.5 }}>{card.kind.toUpperCase()}</span>
                          {code && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--accent-ink)' }}>
                              {code}
                            </span>
                          )}
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: 10.5,
                              color: due.isDue ? 'var(--accent-ink)' : 'var(--ink-faint)',
                            }}
                          >
                            {due.label}
                          </span>
                          {card.fsrs.state !== 'new' && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-faint)' }}>
                              · {Math.round(getRetrievability(card.fsrs, now) * 100)}% R
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink)' }}>
                          {renderCardMarkdown(card.front)}
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                          {renderCardMarkdown(card.back)}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                        {card.sourceNoteId && onOpenNote && (
                          <button
                            type="button"
                            className="btn btn-xs btn-ghost"
                            title="Open source note"
                            aria-label="Open source note"
                            onClick={() => onOpenNote(card.sourceNoteId!)}
                            style={{ padding: '0 6px' }}
                          >
                            <IconNote size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          aria-label={card.starred ? 'Remove star' : 'Star card'}
                          aria-pressed={Boolean(card.starred)}
                          onClick={() => toggleStar(card.id)}
                          style={{ color: card.starred ? 'var(--accent)' : 'var(--ink-muted)', padding: '0 6px' }}
                        >
                          <StarGlyph filled={Boolean(card.starred)} size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          title="Edit card"
                          aria-label="Edit card"
                          onClick={() => startEditCard(card)}
                          style={{ padding: '0 6px' }}
                        >
                          <IconEdit size={13} />
                        </button>
                        {confirmDeleteId === card.id ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-xs btn-primary"
                              onClick={() => deleteCard(card.id)}
                              style={{ background: 'var(--accent)', color: '#fff' }}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs btn-ghost"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-xs btn-ghost"
                            title="Delete card"
                            aria-label="Delete card"
                            onClick={() => setConfirmDeleteId(card.id)}
                            style={{ padding: '0 6px' }}
                          >
                            <IconTrash size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                });
                })()}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function CramTab({
  study,
  courses,
  events,
  onUpdateStudy,
  onLogActivity,
  onOpenNote,
  onShowToast,
}: CramTabProps) {
  const today = todayKey();
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  // Add exam form
  const [showAddExam, setShowAddExam] = useState(false);
  const [examTitle, setExamTitle] = useState('');
  const [examDate, setExamDate] = useState(today);
  const [examCourseId, setExamCourseId] = useState('');

  // Cram Box setup
  const [cramScope, setCramScope] = useState<string>('all');
  const [cramLimit, setCramLimit] = useState<20 | 35 | 50>(20);
  const [includeNew, setIncludeNew] = useState(true);
  const [starredOnly, setStarredOnly] = useState(false);
  const [updateFsrs, setUpdateFsrs] = useState(false);

  // Active Cram Sprint state
  const [sprintQueue, setSprintQueue] = useState<string[] | null>(null);
  const [sprintTotal, setSprintTotal] = useState(0);
  const [sprintMastered, setSprintMastered] = useState(0);
  const [sprintRequeued, setSprintRequeued] = useState(0);
  const [sprintFlipped, setSprintFlipped] = useState(false);

  // Printable Cram Sheet state
  const [sheetPreviewOpen, setSheetPreviewOpen] = useState(false);
  const [sheetCols, setSheetCols] = useState<2 | 3>(2);
  const [sheetCourseFilter, setSheetCourseFilter] = useState<string>('all');
  const [sheetPriorityOnly, setSheetPriorityOnly] = useState(false);

  const cardMap = useMemo(() => new Map(study.cards.map((c) => [c.id, c])), [study.cards]);

  const examPlans = useMemo(() => {
    const now = new Date();
    return [...study.exams]
      .sort((a, b) => diffDays(today, a.date) - diffDays(today, b.date))
      .map((exam) => computeExamPlan(exam, study.cards, now));
  }, [study.exams, study.cards, today]);

  const quickImportExams = useMemo(() => {
    return events
      .filter((ev) => ev.category === 'exam' && ev.date >= today)
      .filter(
        (ev) =>
          !study.exams.some(
            (ex) =>
              ex.date === ev.date &&
              ex.title.trim().toLowerCase() === ev.title.trim().toLowerCase()
          )
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [events, study.exams, today]);

  const selectedExam = useMemo(
    () => study.exams.find((e) => e.id === cramScope),
    [study.exams, cramScope]
  );

  const previewCramQueue = useMemo(() => {
    return buildCramQueue(study.cards, {
      exam: selectedExam,
      limit: cramLimit,
      includeNew,
      starredOnly,
    });
  }, [study.cards, selectedExam, cramLimit, includeNew, starredOnly]);

  const currentSprintCard = useMemo(() => {
    if (!sprintQueue || sprintQueue.length === 0) return null;
    for (const id of sprintQueue) {
      const card = cardMap.get(id);
      if (card) return card;
    }
    return null;
  }, [sprintQueue, cardMap]);

  const handleAddExam = (e: React.FormEvent) => {
    e.preventDefault();
    const title = examTitle.trim();
    if (!title || !examDate) {
      onShowToast('Enter an exam title and date.');
      return;
    }
    const nextExam: ExamTarget = {
      id: uid('ex'),
      title,
      date: examDate,
      courseId: examCourseId || undefined,
      dailyCap: 50,
      pauseNew: false,
    };
    onUpdateStudy((prev) => ({
      ...prev,
      exams: [...prev.exams, nextExam],
    }));
    setExamTitle('');
    setExamDate(today);
    setExamCourseId('');
    setShowAddExam(false);
    onShowToast(`Added exam target: ${title}`);
  };

  const handleImportEvent = (ev: CalendarEvent) => {
    const nextExam: ExamTarget = {
      id: uid('ex'),
      title: ev.title,
      date: ev.date,
      courseId: ev.courseId,
      dailyCap: 50,
      pauseNew: false,
    };
    onUpdateStudy((prev) => ({
      ...prev,
      exams: [...prev.exams, nextExam],
    }));
    onShowToast(`Imported "${ev.title}" from Calendar`);
  };

  const handleTogglePauseNew = (examId: string) => {
    onUpdateStudy((prev) => ({
      ...prev,
      exams: prev.exams.map((ex) =>
        ex.id === examId ? { ...ex, pauseNew: !ex.pauseNew } : ex
      ),
    }));
  };

  const handleDeleteExam = (examId: string) => {
    onUpdateStudy((prev) => ({
      ...prev,
      exams: prev.exams.filter((ex) => ex.id !== examId),
    }));
    if (cramScope === examId) setCramScope('all');
    onShowToast('Exam target removed');
  };

  const startSprint = () => {
    const queue = buildCramQueue(study.cards, {
      exam: selectedExam,
      limit: cramLimit,
      includeNew,
      starredOnly,
    });
    if (queue.length === 0) {
      onShowToast('No cards match this cram setup yet.');
      return;
    }
    setSprintQueue(queue.map((c) => c.id));
    setSprintTotal(queue.length);
    setSprintMastered(0);
    setSprintRequeued(0);
    setSprintFlipped(false);
  };

  const toggleCardStar = (cardId: string) => {
    onUpdateStudy((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (c.id === cardId ? { ...c, starred: !c.starred } : c)),
    }));
  };

  const flipSprintCard = useCallback(() => {
    if (!currentSprintCard) return;
    playCardFlip();
    setSprintFlipped((prev) => !prev);
  }, [currentSprintCard]);

  const handleStillLearning = useCallback(() => {
    if (!currentSprintCard || !sprintQueue) return;
    const cardId = currentSprintCard.id;

    if (updateFsrs) {
      const outcome = reviewFsrs(currentSprintCard.fsrs, 1, study.desiredRetention);
      onUpdateStudy((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === cardId ? { ...c, fsrs: outcome.next } : c)),
      }));
    }

    const rest = sprintQueue.filter((id) => id !== cardId);
    const insertAt = Math.min(rest.length, 3);
    const nextQueue = [...rest];
    nextQueue.splice(insertAt, 0, cardId);
    setSprintQueue(nextQueue);
    setSprintRequeued((n) => n + 1);
    setSprintFlipped(false);
  }, [currentSprintCard, sprintQueue, updateFsrs, study.desiredRetention, onUpdateStudy]);

  const handleGotIt = useCallback(() => {
    if (!currentSprintCard || !sprintQueue) return;
    const cardId = currentSprintCard.id;

    if (updateFsrs) {
      const outcome = reviewFsrs(currentSprintCard.fsrs, 3, study.desiredRetention);
      onUpdateStudy((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === cardId ? { ...c, fsrs: outcome.next } : c)),
      }));
    }

    onLogActivity({
      minutes: 0,
      cardsReviewed: 1,
      courseId: currentSprintCard.courseId,
      kind: 'cram',
    });

    const nextQueue = sprintQueue.filter((id) => id !== cardId);
    setSprintQueue(nextQueue);
    setSprintMastered((n) => n + 1);
    setSprintFlipped(false);
  }, [currentSprintCard, sprintQueue, updateFsrs, study.desiredRetention, onUpdateStudy, onLogActivity]);

  // Keyboard shortcuts during Cram Sprint
  useEffect(() => {
    if (!currentSprintCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;

      if (e.code === 'Space' || e.key === ' ') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON' || tag === 'A') return;
        e.preventDefault();
        flipSprintCard();
        return;
      }

      if (sprintFlipped && e.key === '1') {
        e.preventDefault();
        handleStillLearning();
      } else if (sprintFlipped && (e.key === '2' || e.key === '3')) {
        e.preventDefault();
        handleGotIt();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentSprintCard, sprintFlipped, flipSprintCard, handleStillLearning, handleGotIt]);

  // Cram sheet cards: prioritize starred -> weak -> rest of course-filtered pool
  const sheetData = useMemo(() => {
    const now = new Date();
    const scoped =
      sheetCourseFilter === 'all'
        ? study.cards
        : study.cards.filter((c) => c.courseId === sheetCourseFilter);

    const priorityCards = scoped.filter((c) => Boolean(c.starred) || isCardWeak(c, now));
    const ordered = [...(sheetPriorityOnly ? priorityCards : scoped)].sort((a, b) => {
      const aScore = (a.starred ? 2 : 0) + (isCardWeak(a, now) ? 1 : 0);
      const bScore = (b.starred ? 2 : 0) + (isCardWeak(b, now) ? 1 : 0);
      if (bScore !== aScore) return bScore - aScore;
      const aR = a.fsrs.state === 'new' ? 0.5 : getRetrievability(a.fsrs, now);
      const bR = b.fsrs.state === 'new' ? 0.5 : getRetrievability(b.fsrs, now);
      return aR - bR;
    });

    const maxItems = sheetCols === 3 ? 48 : 34;
    return {
      items: ordered.slice(0, maxItems),
      priorityCount: priorityCards.length,
      scopedTotal: scoped.length,
      truncated: ordered.length > maxItems,
    };
  }, [study.cards, sheetCourseFilter, sheetPriorityOnly, sheetCols]);

  const handlePrintSheet = () => {
    if (!sheetPreviewOpen) {
      setSheetPreviewOpen(true);
      window.setTimeout(() => window.print(), 80);
    } else {
      window.print();
    }
  };

  const sheetTitle =
    sheetCourseFilter === 'all'
      ? 'All Courses'
      : courseMap.get(sheetCourseFilter)?.code ?? 'Selected Course';

  const sprintCourseCode = currentSprintCard
    ? courseCodeFor(currentSprintCard.courseId, courseMap)
    : null;

  return (
    <div className="study-tab-body" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 500, margin: 0, color: 'var(--ink)' }}>
          Cram Folio
        </h2>
        <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
          Exam countdown, practice sprints &amp; 1-page cheat sheet
        </span>
      </div>

      {/* 1. Exam Targets Panel */}
      <section style={{ ...panelStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 500, color: 'var(--ink)' }}>
              Exam Targets
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              Countdown budgets and Gentle Catch-Up pacing toward upcoming exams.
            </p>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${showAddExam ? 'btn-accent' : 'btn-primary'}`}
            onClick={() => setShowAddExam((v) => !v)}
          >
            {showAddExam ? <IconX size={13} /> : <IconPlus size={13} />}
            {showAddExam ? 'Cancel' : 'Add exam'}
          </button>
        </div>

        {/* 1-click Calendar quick-import pills */}
        {quickImportExams.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--paper-tint)',
              border: '1px solid var(--rule-soft)',
            }}
          >
            <span style={{ fontSize: 11.5, color: 'var(--ink-muted)', fontWeight: 500 }}>
              From Calendar:
            </span>
            {quickImportExams.map((ev) => (
              <button
                key={ev.id}
                type="button"
                className="btn btn-xs"
                onClick={() => handleImportEvent(ev)}
                title={`Import ${ev.title} (${formatDateShort(ev.date)})`}
              >
                <IconPlus size={11} />
                {ev.title} · {formatDateShort(ev.date)}
              </button>
            ))}
          </div>
        )}

        {/* + Add exam form */}
        {showAddExam && (
          <form
            onSubmit={handleAddExam}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 10,
              padding: 14,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--rule)',
              background: 'var(--paper)',
              alignItems: 'end',
            }}
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
              Exam title
              <input
                type="text"
                value={examTitle}
                onChange={(e) => setExamTitle(e.target.value)}
                placeholder="e.g. Midterm 2"
                style={fieldStyle}
                autoFocus
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
              Date
              <input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                style={fieldStyle}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
              Course
              <select
                value={examCourseId}
                onChange={(e) => setExamCourseId(e.target.value)}
                style={{ ...selectStyle, width: '100%', minHeight: 38 }}
              >
                <option value="">All cards</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="submit" className="btn btn-sm btn-primary" style={{ minHeight: 38 }}>
                Save exam
              </button>
            </div>
          </form>
        )}

        {/* Exam target cards */}
        {examPlans.length === 0 ? (
          <div
            style={{
              padding: '22px 16px',
              textAlign: 'center',
              borderRadius: 'var(--radius-sm)',
              border: '1px dashed var(--rule)',
              fontSize: 13,
              color: 'var(--ink-muted)',
            }}
          >
            No exam targets added yet. Add one above or import an upcoming exam from your Calendar.
          </div>
        ) : (
          <div
            className="study-exam-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
              gap: 12,
            }}
          >
            {examPlans.map((plan) => {
              const code = courseCodeFor(plan.exam.courseId, courseMap);
              const urgent = plan.daysLeft <= 3;
              return (
                <div
                  key={plan.exam.id}
                  className="study-exam-card"
                  style={{
                    border: '1px solid var(--rule)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--paper)',
                    padding: '14px 15px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 16.5, fontWeight: 500, color: 'var(--ink)' }}>
                          {plan.exam.title}
                        </span>
                        {code && (
                          <span style={{ ...kindBadgeStyle, fontSize: 9.5, color: 'var(--accent-ink)' }}>
                            {code}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {formatDateShort(plan.exam.date)} ·{' '}
                        <span style={{ color: urgent ? 'var(--accent-ink)' : 'var(--ink-muted)', fontWeight: urgent ? 600 : 400 }}>
                          {formatDaysLeft(plan.daysLeft)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      title="Delete exam target"
                      aria-label={`Delete ${plan.exam.title}`}
                      onClick={() => handleDeleteExam(plan.exam.id)}
                      style={{ padding: '0 6px' }}
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>

                  {/* Stats row */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                      gap: 6,
                      padding: '8px 0',
                      borderTop: '1px solid var(--rule-soft)',
                      borderBottom: '1px solid var(--rule-soft)',
                      textAlign: 'center',
                    }}
                  >
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                        {plan.dailyBudget}/day
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>Budget</div>
                    </div>
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                        {plan.avgRetrievability}%
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>Recall</div>
                    </div>
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600, color: plan.dueNow > 0 ? 'var(--accent-ink)' : 'var(--ink)' }}>
                        {plan.dueNow}
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>Due</div>
                    </div>
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600, color: plan.weakCards > 0 ? 'var(--accent-ink)' : 'var(--ink)' }}>
                        {plan.weakCards}
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>Weak</div>
                    </div>
                  </div>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                      color: 'var(--ink-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(plan.exam.pauseNew)}
                      onChange={() => handleTogglePauseNew(plan.exam.id)}
                      style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
                    />
                    <span>Pause new cards (Gentle Catch-Up)</span>
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Non-Destructive Cram Box Sprint */}
      <section className="study-cram-panel" style={{ ...panelStyle, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 500, color: 'var(--ink)' }}>
              Cram Folio Sprint
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              Drill weakest and starred cards before an exam. Normal FSRS intervals stay untouched unless opted in.
            </p>
          </div>
          {sprintQueue !== null && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => {
                setSprintQueue(null);
                setSprintFlipped(false);
              }}
            >
              Exit sprint
            </button>
          )}
        </div>

        {sprintQueue === null ? (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: 12,
                alignItems: 'end',
              }}
            >
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
                Scope
                <select
                  value={cramScope}
                  onChange={(e) => setCramScope(e.target.value)}
                  style={{ ...selectStyle, width: '100%', minHeight: 36 }}
                >
                  <option value="all">All cards ({study.cards.length})</option>
                  {study.exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({cardsMatchingExam(study.cards, ex).length})
                    </option>
                  ))}
                </select>
              </label>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
                <span>Card cap</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {([20, 35, 50] as const).map((cap) => (
                    <button
                      key={cap}
                      type="button"
                      className={`btn btn-sm ${cramLimit === cap ? 'btn-primary' : 'btn-soft'}`}
                      onClick={() => setCramLimit(cap)}
                      style={{ flex: 1, fontFamily: 'var(--font-mono)' }}
                    >
                      {cap}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18, fontSize: 13 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer', color: 'var(--ink)' }}>
                <input
                  type="checkbox"
                  checked={includeNew}
                  onChange={(e) => setIncludeNew(e.target.checked)}
                  style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
                />
                Include new cards
              </label>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer', color: 'var(--ink)' }}>
                <input
                  type="checkbox"
                  checked={starredOnly}
                  onChange={(e) => setStarredOnly(e.target.checked)}
                  style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
                />
                Starred only
              </label>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  cursor: 'pointer',
                  color: updateFsrs ? 'var(--accent-ink)' : 'var(--ink-muted)',
                }}
              >
                <input
                  type="checkbox"
                  checked={updateFsrs}
                  onChange={(e) => setUpdateFsrs(e.target.checked)}
                  style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
                />
                Update FSRS intervals
                {!updateFsrs && (
                  <span style={{ fontSize: 11, color: 'var(--ink-faint)' }}>(safe mode · off)</span>
                )}
              </label>
            </div>

            {updateFsrs && (
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--accent-ink)',
                  background: 'var(--accent-wash)',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                FSRS updates are enabled: “Got it” will record a <strong>Good</strong> review and “Still learning” will record <strong>Again</strong>.
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                <strong style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>
                  {previewCramQueue.length}
                </strong>{' '}
                card{previewCramQueue.length === 1 ? '' : 's'} queued, sorted weakest retrievability first
              </span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={startSprint}
                disabled={previewCramQueue.length === 0}
              >
                Start Cram Sprint
              </button>
            </div>
          </>
        ) : currentSprintCard ? (
          <div className="study-cram-sprint" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Sprint progress bar */}
            <div style={{ maxWidth: 680, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-muted)' }}>
                <span>
                  <strong style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>{sprintMastered}</strong> of{' '}
                  <strong style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink)' }}>{sprintTotal}</strong> mastered
                </span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>
                  {sprintQueue.length} left{sprintRequeued > 0 ? ` · ${sprintRequeued} cycled` : ''}
                </span>
              </div>
              <div
                style={{
                  width: '100%',
                  height: 6,
                  borderRadius: 999,
                  background: 'var(--paper-tint)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${sprintTotal > 0 ? Math.min(100, Math.round((sprintMastered / sprintTotal) * 100)) : 0}%`,
                    background: 'var(--accent)',
                    transition: 'width 240ms var(--ease-lux)',
                  }}
                />
              </div>
            </div>

            {/* Sprint index card */}
            <div
              role="button"
              tabIndex={0}
              className={`study-index-card${sprintFlipped ? ' is-flipped' : ''}`}
              style={{ ...indexCardBaseStyle, minHeight: 235 }}
              onClick={flipSprintCard}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  flipSprintCard();
                }
              }}
            >
              <span aria-hidden="true" style={punchHoleStyle} />
              <div
                className="study-index-card-head"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingLeft: 18,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={kindBadgeStyle}>{currentSprintCard.kind.toUpperCase()}</span>
                  {sprintCourseCode && (
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--accent-ink)' }}>
                      {sprintCourseCode}
                    </span>
                  )}
                  <span style={{ fontSize: 11, color: 'var(--ink-faint)', fontFamily: 'var(--font-mono)' }}>
                    {updateFsrs ? 'FSRS ON' : 'NON-DESTRUCTIVE'}
                  </span>
                </div>

                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {currentSprintCard.sourceNoteId && onOpenNote && (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => onOpenNote(currentSprintCard.sourceNoteId!)}
                    >
                      <IconNote size={12} />
                      Open note
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    aria-label={currentSprintCard.starred ? 'Remove star' : 'Star card'}
                    aria-pressed={Boolean(currentSprintCard.starred)}
                    onClick={() => toggleCardStar(currentSprintCard.id)}
                    style={{ color: currentSprintCard.starred ? 'var(--accent)' : 'var(--ink-muted)', padding: '0 6px' }}
                  >
                    <StarGlyph filled={Boolean(currentSprintCard.starred)} size={14} />
                  </button>
                </div>
              </div>

              <div
                className="study-index-card-body"
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  gap: 12,
                  padding: '22px 12px 18px 18px',
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: sprintFlipped ? 17.5 : 21,
                    lineHeight: 1.45,
                    color: sprintFlipped ? 'var(--ink-muted)' : 'var(--ink)',
                  }}
                >
                  {renderCardMarkdown(currentSprintCard.front)}
                </div>
                {sprintFlipped && (
                  <div
                    style={{
                      borderTop: '1px dashed var(--rule-strong)',
                      paddingTop: 12,
                      fontSize: 15.5,
                      lineHeight: 1.6,
                      color: 'var(--ink)',
                    }}
                  >
                    {renderCardMarkdown(currentSprintCard.back)}
                  </div>
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  paddingLeft: 18,
                  fontSize: 11,
                  color: 'var(--ink-faint)',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                <span>{currentSprintCard.sourceNoteTitle ?? 'Cram queue'}</span>
                <span>{sprintFlipped ? '1: Still learning · 2: Got it' : 'Space to flip'}</span>
              </div>
            </div>

            {!sprintFlipped ? (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary" onClick={flipSprintCard} style={{ minWidth: 196 }}>
                  Reveal answer
                </button>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  gap: 12,
                  maxWidth: 680,
                  width: '100%',
                  margin: '0 auto',
                }}
              >
                <button
                  type="button"
                  className="btn"
                  onClick={handleStillLearning}
                  style={{
                    minHeight: 46,
                    borderColor: 'color-mix(in srgb, var(--accent) 45%, var(--rule))',
                    color: 'var(--accent-ink)',
                  }}
                >
                  Still learning (back 3)
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleGotIt}
                  style={{ minHeight: 46 }}
                >
                  <IconCheck size={14} />
                  Got it
                </button>
              </div>
            )}
          </div>
        ) : (
          <div
            style={{
              textAlign: 'center',
              padding: '28px 18px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, color: 'var(--ink)' }}>
              Cram sprint complete
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
              You cleared all {sprintMastered} card{sprintMastered === 1 ? '' : 's'}
              {sprintRequeued > 0 ? ` (${sprintRequeued} extra pass${sprintRequeued === 1 ? '' : 'es'})` : ''}.
              {updateFsrs ? ' FSRS schedules were updated.' : ' Normal FSRS schedules remain untouched.'}
            </p>
            <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={startSprint}>
                Run again
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setSprintQueue(null);
                  setSprintFlipped(false);
                }}
              >
                Back to setup
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3. 1-Page Printable Cram Sheet */}
      <section style={{ ...panelStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 500, color: 'var(--ink)' }}>
              1-Page Cram Folio Sheet
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              Compact reference sheet pulling starred, weak, and course-filtered cards first.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setSheetPreviewOpen((v) => !v)}
            >
              {sheetPreviewOpen ? 'Hide preview' : 'Show preview'}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={handlePrintSheet}>
              <IconPrint size={13} />
              Print / Save PDF
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, fontSize: 12.5 }}>
          <select
            aria-label="Cram sheet course filter"
            value={sheetCourseFilter}
            onChange={(e) => setSheetCourseFilter(e.target.value)}
            style={selectStyle}
          >
            <option value="all">All courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>

          <div
            className="seg-group"
            style={{
              background: 'var(--paper-tint)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--rule-soft)',
            }}
          >
            {([2, 3] as const).map((cols) => (
              <button
                key={cols}
                type="button"
                className={`btn btn-xs ${sheetCols === cols ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setSheetCols(cols)}
                style={{ minHeight: 26 }}
              >
                {cols}-column
              </button>
            ))}
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-muted)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={sheetPriorityOnly}
              onChange={(e) => setSheetPriorityOnly(e.target.checked)}
              style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
            />
            Starred &amp; weak only ({sheetData.priorityCount})
          </label>

          <span style={{ color: 'var(--ink-faint)', marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>
            {sheetData.items.length} shown{sheetData.truncated ? ` (capped from ${sheetData.scopedTotal})` : ''}
          </span>
        </div>

        {sheetPreviewOpen && (
          <div
            className={`cram-print-sheet cols-${sheetCols}`}
            style={{
              border: '1px solid var(--rule-strong)',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--paper-elevated)',
              color: 'var(--ink)',
              padding: '20px 22px',
              boxShadow: 'var(--shadow-soft)',
            }}
          >
            <header
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 8,
                paddingBottom: 8,
                marginBottom: 12,
                borderBottom: '1.5px solid var(--ink)',
                columnSpan: 'all',
              }}
            >
              <div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600 }}>
                  Cram Folio — {sheetTitle}
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                  {formatDateShort(today)} · {sheetData.items.length} item{sheetData.items.length === 1 ? '' : 's'} · {sheetCols}-column layout
                </div>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-faint)', fontFamily: 'var(--font-mono)' }}>
                ★ Starred · Weak (&lt;85% R or lapsed)
              </div>
            </header>

            {sheetData.items.length === 0 ? (
              <div style={{ padding: '20px 8px', textAlign: 'center', fontSize: 12.5, color: 'var(--ink-muted)' }}>
                {sheetPriorityOnly && sheetData.scopedTotal > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                    <span>No starred or weak cards in this scope yet.</span>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setSheetPriorityOnly(false)}
                    >
                      Show all {sheetData.scopedTotal} cards in scope
                    </button>
                  </div>
                ) : (
                  'No cards available yet. Add or sync cards in Card Stacks to populate this sheet.'
                )}
              </div>
            ) : (
              <div
                style={{
                  fontSize: 11,
                  lineHeight: 1.4,
                }}
              >
                {(() => {
                  const now = new Date();
                  return sheetData.items.map((card) => {
                  const weak = isCardWeak(card, now);
                  const code = courseCodeFor(card.courseId, courseMap);
                  return (
                    <article
                      key={card.id}
                      className="cram-sheet-item"
                      style={{
                        breakInside: 'avoid',
                        paddingBottom: 8,
                        marginBottom: 8,
                        borderBottom: '1px dotted var(--rule)',
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 4, fontWeight: 600, color: 'var(--ink)' }}>
                        {card.starred && (
                          <span style={{ color: 'var(--accent)', fontSize: 10.5 }} title="Starred">
                            ★
                          </span>
                        )}
                        <div style={{ minWidth: 0 }}>{renderCardMarkdown(card.front)}</div>
                        {weak && (
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: 9,
                              color: 'var(--accent-ink)',
                              textTransform: 'uppercase',
                            }}
                          >
                            weak
                          </span>
                        )}
                        {code && sheetCourseFilter === 'all' && (
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: 9,
                              color: 'var(--ink-faint)',
                              marginLeft: 'auto',
                            }}
                          >
                            {code}
                          </span>
                        )}
                      </div>
                      <div style={{ color: 'var(--ink-muted)', marginTop: 2 }}>
                        {renderCardMarkdown(card.back)}
                      </div>
                    </article>
                  );
                });
                })()}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
