// Local-first FSRS (Free Spaced Repetition Scheduler) implementation.
// Stores all timestamps as ISO strings so localStorage JSON round-trips losslessly.
import { FsrsRating, FsrsState } from '../types';

const DECAY = -0.5;
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1; // ~19/81
const MS_PER_DAY = 86_400_000;

// Default FSRS-4.5/5 balanced weights
const W = [
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395,
  0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createNewFsrs(now: Date = new Date()): FsrsState {
  return {
    due: now.toISOString(),
    stability: 0,
    difficulty: 5,
    reps: 0,
    lapses: 0,
    state: 'new',
  };
}

export function daysElapsed(fromIso: string | undefined, now: Date = new Date()): number {
  if (!fromIso) return 0;
  const ms = new Date(fromIso).getTime();
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, (now.getTime() - ms) / MS_PER_DAY);
}

export function getRetrievability(card: FsrsState, now: Date = new Date()): number {
  if (card.state === 'new' || card.stability <= 0) return 0;
  const t = daysElapsed(card.lastReview, now);
  return Math.pow(1 + (FACTOR * t) / card.stability, DECAY);
}

export function nextIntervalDays(stability: number, desiredRetention = 0.9): number {
  const r = clamp(desiredRetention, 0.7, 0.97);
  const raw = (stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
  return Math.max(1, Math.min(3650, Math.round(raw)));
}

function initStability(rating: FsrsRating): number {
  return Math.max(0.1, W[rating - 1]);
}

function initDifficulty(rating: FsrsRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function nextDifficulty(d: number, rating: FsrsRating): number {
  const d0Easy = initDifficulty(4);
  const delta = -W[6] * (rating - 3);
  const linear = d + delta * ((10 - d) / 9);
  return clamp(W[7] * d0Easy + (1 - W[7]) * linear, 1, 10);
}

function stabilityRecall(d: number, s: number, r: number, rating: FsrsRating): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const growth =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(Math.max(0.1, s), -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + growth));
}

function stabilityForget(d: number, s: number, r: number): number {
  return Math.max(
    0.1,
    Math.min(
      s,
      W[11] *
        Math.pow(d, -W[12]) *
        (Math.pow(Math.max(0.1, s) + 1, W[13]) - 1) *
        Math.exp((1 - r) * W[14])
    )
  );
}

export interface ReviewOutcome {
  next: FsrsState;
  intervalDays: number;
  intervalLabel: string;
}

export function reviewFsrs(
  prev: FsrsState,
  rating: FsrsRating,
  desiredRetention = 0.9,
  now: Date = new Date()
): ReviewOutcome {
  const nowIso = now.toISOString();

  if (prev.state === 'new' || prev.reps === 0) {
    const s = initStability(rating);
    const d = initDifficulty(rating);
    if (rating === 1) {
      return {
        next: {
          due: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
          stability: s,
          difficulty: d,
          reps: 1,
          lapses: prev.lapses,
          state: 'learning',
          lastReview: nowIso,
        },
        intervalDays: 0,
        intervalLabel: '10m',
      };
    }
    if (rating === 2) {
      const ivl = Math.max(1, Math.round(nextIntervalDays(s, desiredRetention) * 0.6));
      return {
        next: {
          due: new Date(now.getTime() + ivl * MS_PER_DAY).toISOString(),
          stability: s,
          difficulty: d,
          reps: 1,
          lapses: prev.lapses,
          state: 'review',
          lastReview: nowIso,
        },
        intervalDays: ivl,
        intervalLabel: formatInterval(ivl),
      };
    }
    const ivl = rating === 4 ? Math.max(3, nextIntervalDays(s, desiredRetention)) : Math.max(1, nextIntervalDays(s, desiredRetention));
    return {
      next: {
        due: new Date(now.getTime() + ivl * MS_PER_DAY).toISOString(),
        stability: s,
        difficulty: d,
        reps: 1,
        lapses: prev.lapses,
        state: 'review',
        lastReview: nowIso,
      },
      intervalDays: ivl,
      intervalLabel: formatInterval(ivl),
    };
  }

  const r = getRetrievability(prev, now);
  const d = nextDifficulty(prev.difficulty, rating);

  if (rating === 1) {
    const s = stabilityForget(prev.difficulty, prev.stability, r);
    return {
      next: {
        due: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
        stability: s,
        difficulty: d,
        reps: prev.reps + 1,
        lapses: prev.lapses + 1,
        state: 'relearning',
        lastReview: nowIso,
      },
      intervalDays: 0,
      intervalLabel: '10m',
    };
  }

  const s = stabilityRecall(prev.difficulty, prev.stability, r, rating);
  const baseIvl = nextIntervalDays(s, desiredRetention);
  const ivl =
    rating === 2
      ? Math.max(1, Math.round(baseIvl * 0.8))
      : rating === 4
      ? Math.max(baseIvl + 1, Math.round(baseIvl * 1.25))
      : baseIvl;

  return {
    next: {
      due: new Date(now.getTime() + ivl * MS_PER_DAY).toISOString(),
      stability: s,
      difficulty: d,
      reps: prev.reps + 1,
      lapses: prev.lapses,
      state: 'review',
      lastReview: nowIso,
    },
    intervalDays: ivl,
    intervalLabel: formatInterval(ivl),
  };
}

export function previewIntervals(
  card: FsrsState,
  desiredRetention = 0.9,
  now: Date = new Date()
): Record<FsrsRating, string> {
  return {
    1: reviewFsrs(card, 1, desiredRetention, now).intervalLabel,
    2: reviewFsrs(card, 2, desiredRetention, now).intervalLabel,
    3: reviewFsrs(card, 3, desiredRetention, now).intervalLabel,
    4: reviewFsrs(card, 4, desiredRetention, now).intervalLabel,
  };
}

export function isCardDue(card: FsrsState, now: Date = new Date()): boolean {
  const dueMs = new Date(card.due).getTime();
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= now.getTime();
}

export function formatInterval(days: number): string {
  if (days <= 0) return '10m';
  if (days < 30) return `${days}d`;
  if (days < 365) {
    const mo = Math.round((days / 30) * 10) / 10;
    return `${mo % 1 === 0 ? Math.round(mo) : mo}mo`;
  }
  const yr = Math.round((days / 365) * 10) / 10;
  return `${yr % 1 === 0 ? Math.round(yr) : yr}y`;
}
