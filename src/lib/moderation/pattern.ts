import type { CommentModeration, CommentStatus } from './decide';

/*
 * Checks on what an account has been doing, not on one comment. Jev reads a single comment, and
 * spam is usually a run of comments that each look fine ("follow me for more flags!" on sixty
 * posts). Everything here works from the account's comments in the last day, which the caller
 * reads in one query; it's pure, so it's tested without a database.
 *
 *   - refuse: the same text again, too many comments too fast, or flooding one post;
 *   - hold:   comments on lots of different posts in a few minutes (how bots work, not people),
 *             or several comments turned down in a day. Held comments still go
 *             through Jev, so a clear attack is still turned down outright.
 *
 * The first time an account is held, the caller also re-checks what it already got up in the
 * last hour (see `sweep`).
 */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Accounts younger than this get the lower limits. */
export const NEW_ACCOUNT_AGE = DAY;

export const LIMITS = {
  new: { short: 5, day: 20 },
  established: { short: 15, day: 100 },
} as const;
/** The window for `short` above. */
export const SHORT_WINDOW = 15 * MINUTE;

/** Comments one account can leave on one post in an hour (the post's author has no limit). */
export const PER_POST_PER_HOUR = 6;

/** Comments on more than this many different posts in SPREAD_WINDOW hold the account. */
export const SPREAD_POSTS = 8;
export const SPREAD_WINDOW = 10 * MINUTE;

/** This many strikes (see isStrike) in a day hold the account's new comments for review. */
export const STRIKES_TO_HOLD = 3;

/** A different-post duplicate only counts when it's this long, so "nice!" on two posts is fine. */
const MIN_DUPLICATE_LETTERS = 15;

/** One of the account's comments from the last day, any status. */
export type RecentComment = {
  postId: string;
  body: string;
  status: CommentStatus;
  createdAt: Date;
  moderation: CommentModeration | null;
};

export type HoldReason = 'spread' | 'strikes';

export type PatternCheck =
  | { action: 'refuse'; reason: 'duplicate' | 'too_fast' | 'daily' | 'thread'; message: string }
  /** `sweep`: this is the first hold in the last hour, so re-check what's already up. */
  | { action: 'continue'; hold: HoldReason | null; sweep: boolean };

/** Letters and numbers only, lower-cased, so punctuation, spacing and emoji don't make a copy new. */
export function fingerprint(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Counts against the account: turned down by the basic checks or Jev, or held by Jev and then
 * removed by a person. Held and waiting doesn't count (a keen fan repeating "love this, great
 * work" gets held, and shouldn't snowball), and neither do keyboard mashing or reports.
 */
export function isStrike(comment: Pick<RecentComment, 'status' | 'moderation'>): boolean {
  const moderation = comment.moderation;
  if (comment.status === 'rejected') return !(moderation?.source === 'basic' && moderation.reason === 'repeated');
  if (comment.status === 'removed') return moderation?.source === 'jev' && moderation.flagged.length > 0;
  return false;
}

export function checkPattern(input: {
  text: string;
  postId: string;
  now: Date;
  accountCreatedAt: Date;
  /** Trusted creators keep the limits but are never held. */
  trusted: boolean;
  isPostAuthor: boolean;
  /** The account's comments from the last day, any order. */
  recent: RecentComment[];
}): PatternCheck {
  const { text, postId, now, trusted, isPostAuthor } = input;
  const since = (ms: number) => input.recent.filter((comment) => now.getTime() - comment.createdAt.getTime() < ms);

  // The same thing again. Deleting a comment and posting it again (to fix where it went) is fine,
  // and so is trying again after a rejection; Jev just turns it down again.
  const print = fingerprint(text);
  const duplicate = since(DAY).some((comment) => {
    if (comment.status === 'deleted' || comment.status === 'rejected') return false;
    const other = fingerprint(comment.body);
    if (comment.postId === postId) return print ? other === print : comment.body.trim() === text.trim();
    return print.length >= MIN_DUPLICATE_LETTERS && other === print;
  });
  if (duplicate) return { action: 'refuse', reason: 'duplicate', message: 'You’ve already posted that.' };

  const fresh = now.getTime() - input.accountCreatedAt.getTime() < NEW_ACCOUNT_AGE;
  const limits = fresh && !trusted ? LIMITS.new : LIMITS.established;
  if (since(SHORT_WINDOW).length >= limits.short)
    return { action: 'refuse', reason: 'too_fast', message: 'You’ve commented a lot just now. Try again in a few minutes.' };
  if (since(DAY).length >= limits.day)
    return {
      action: 'refuse',
      reason: 'daily',
      message: fresh ? 'New accounts can post 20 comments a day. Try again tomorrow.' : 'You’ve posted a lot of comments today. Try again tomorrow.',
    };
  if (!isPostAuthor && since(HOUR).filter((comment) => comment.postId === postId).length >= PER_POST_PER_HOUR)
    return { action: 'refuse', reason: 'thread', message: 'You’ve commented on this post a lot in the last hour. Try again later.' };

  if (trusted) return { action: 'continue', hold: null, sweep: false };

  const posts = new Set(since(SPREAD_WINDOW).map((comment) => comment.postId)).add(postId);
  const strikes = since(DAY).filter(isStrike).length;
  const hold: HoldReason | null = posts.size > SPREAD_POSTS ? 'spread' : strikes >= STRIKES_TO_HOLD ? 'strikes' : null;
  const heldLately = since(HOUR).some((comment) => comment.moderation && 'pattern' in comment.moderation && comment.moderation.pattern);
  return { action: 'continue', hold, sweep: hold !== null && !heldLately };
}

/** What the admin queue says about a comment held by these checks. */
export function holdNote(reason: HoldReason | 'sweep'): string {
  if (reason === 'spread') return `Held: commented on more than ${SPREAD_POSTS} posts in ${SPREAD_WINDOW / MINUTE} minutes.`;
  if (reason === 'strikes') return `Held: ${STRIKES_TO_HOLD} or more of their comments were turned down in the last day.`;
  return 'Was up; held when their account was flagged and Jev re-checked it alongside their other comments.';
}
