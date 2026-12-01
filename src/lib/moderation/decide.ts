import type { BasicRejection } from './basic';
import type { JevScores } from './jev';
import type { HoldReason } from './pattern';

/*
 * What happens to a comment given Jev's scores. Pure, so it's tested without the network.
 *
 * TypeSafe's guidance is to read a yes/no probability at 0.7 or more as yes and 0.3 or less as
 * no, and to handle the band between separately. Here:
 *   - any question at REJECT_AT or more: not posted, and the author is told why;
 *   - every question at PUBLISH_BELOW or less: posted straight away;
 *   - anything else: held. The author sees it, marked as waiting; an admin approves or removes it.
 * If Jev can't be reached the comment is posted unchecked; reports still catch it.
 * Re-check with `npm run moderation:eval` after changing these or the questions in ./jev.
 */
export const REJECT_AT = 0.7;
export const PUBLISH_BELOW = 0.3;

export type CommentStatus = 'published' | 'held' | 'rejected' | 'removed' | 'deleted';

/** Stored on each comment, so thresholds can be re-tuned later from real scores. */
export type CommentModeration = (
  | { source: 'jev'; model: string; scores: JevScores; flagged: (keyof JevScores)[] }
  /** Jev wasn't configured, timed out or failed. */
  | { source: 'unavailable' }
  /** A trusted creator or admin; nothing was asked. */
  | { source: 'trusted' }
  /** Turned down by the checks in ./basic before Jev saw it. */
  | { source: 'basic'; reason: Exclude<BasicRejection, 'empty' | 'too_long'> }
) & {
  /**
   * Held because of what the account has been doing (./pattern), not this comment alone.
   * `sweep`: it was already up and was re-checked when the account was held.
   */
  pattern?: HoldReason | 'sweep';
};

export type Decision = { status: 'published' | 'held' | 'rejected'; flagged: (keyof JevScores)[] };

export function decide(scores: JevScores | null, { trusted }: { trusted: boolean }): Decision {
  if (!scores) return { status: 'published', flagged: [] };
  const keys = Object.keys(scores) as (keyof JevScores)[];
  const rejected = keys.filter((key) => scores[key] >= REJECT_AT);
  if (rejected.length) return { status: 'rejected', flagged: rejected };
  const unsure = keys.filter((key) => scores[key] > PUBLISH_BELOW);
  if (unsure.length) return { status: trusted ? 'published' : 'held', flagged: unsure };
  return { status: 'published', flagged: [] };
}

/** What the author is told when Jev turns a comment down. */
export function rejectionMessage(flagged: (keyof JevScores)[]): string {
  if (flagged.includes('toxic')) return 'That comment reads as an attack on someone, so it wasn’t posted. Criticise the design, not the person.';
  if (flagged.includes('sexual')) return 'That comment reads as sexual or graphic, so it wasn’t posted.';
  return 'That comment reads as spam or advertising, so it wasn’t posted.';
}
