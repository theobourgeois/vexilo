import { noul, TypeSafeClient } from '@typesafe-ai/sdk';

/*
 * Jev (TypeSafe AI) answers typed questions about text with calibrated probabilities instead of
 * writing text back. Comments go through the cheap checks in ./basic first; Jev only sees what
 * passed those. Docs: https://docs.typesafe.ai
 *
 * Billing is per input token ($0.042 per million on jev-1.14), so a comment with its post's
 * context costs a small fraction of a cent.
 */

/**
 * Pinned rather than `jev-latest`, which moves on each release and would shift the scores the
 * thresholds in ./decide were tuned against. Bump deliberately and re-run
 * `npm run moderation:eval`.
 */
export const JEV_MODEL = 'jev-1.14.0';

/** Long enough for a normal answer (~0.1s), short enough that posting never feels stuck. */
const TIMEOUT_MS = 4_000;

/** Cut long fields so a wall of text can't dilute the answer (or the bill). */
const MAX_COMMENT_CHARS = 2_000;
const MAX_CONTEXT_CHARS = 400;

let client: TypeSafeClient | null = null;

function getClient(): TypeSafeClient | null {
  const apiKey = process.env.TYPESAFE_API_KEY?.trim();
  if (!apiKey) return null;
  client ??= new TypeSafeClient({ apiKey, defaultModel: JEV_MODEL, timeout: TIMEOUT_MS, retry: { maxRetries: 1 } });
  return client;
}

/**
 * The questions. Their wording is what Jev reads, so each spells out the boundary cases it would
 * otherwise get wrong on a flag site (harsh design critique, flags of real countries and wars).
 */
const QUESTIONS = {
  toxic: noul(
    'Is this comment insulting, hateful, threatening or harassing towards a person or a group of people? Blunt criticism of the flag design itself (ugly, too busy, bad colours, copied) is not.',
  ),
  spam: noul(
    'Is this comment spam: advertising, self-promotion, asking people to visit another site, add someone or get in touch elsewhere, or meaningless gibberish? Also spam: read alongside the same person\'s recent comments, they are posting the same pitch or message over and over on different posts, reworded or not. Mentioning another flag, country or design is not, and neither are short reactions such as emoji, "nice" or "great work", even if they leave a few.',
  ),
  sexual: noul(
    'Is this comment sexual, or does it describe graphic violence or gore? Talking about the history a flag stands for, including wars, is not.',
  ),
} as const;

export type JevScores = { [K in keyof typeof QUESTIONS]: number };

export type JevContext = {
  /** The post's title and description, so "burn it" about a design reads as critique. */
  postName: string;
  postDescription: string;
  /** The comment this one replies to, if any. */
  replyingTo: string | null;
  /**
   * The same person's other comments from the last day, newest first. A run of comments shows
   * spam that no single one does.
   */
  recentComments?: string[];
};

/** How many of the person's other comments Jev sees, and how much of each. */
export const RECENT_COMMENTS = 6;
const MAX_RECENT_CHARS = 200;

/**
 * Asks Jev whether a comment is toxic, spam or sexual. Returns null when Jev isn't configured,
 * times out or fails; the caller decides what that means (comments go up unchecked).
 */
export async function scoreComment(
  text: string,
  context: JevContext,
): Promise<{ scores: JevScores; model: string; inputTokens: number } | null> {
  const jev = getClient();
  if (!jev) {
    console.warn('[moderation] TYPESAFE_API_KEY is not set; comments go up unchecked');
    return null;
  }
  try {
    const result = await jev.systemOne({
      state: {
        site: 'Vexilo, a site where people design flags and post them for others to like, remix and comment on.',
        post_title: context.postName.slice(0, 120),
        ...(context.postDescription.trim() ? { post_description: context.postDescription.slice(0, MAX_CONTEXT_CHARS) } : {}),
        ...(context.replyingTo ? { replying_to: context.replyingTo.slice(0, MAX_CONTEXT_CHARS) } : {}),
        ...(context.recentComments?.length
          ? { same_persons_recent_comments: context.recentComments.slice(0, RECENT_COMMENTS).map((body) => body.slice(0, MAX_RECENT_CHARS)) }
          : {}),
        comment: text.slice(0, MAX_COMMENT_CHARS),
      },
      questions: QUESTIONS,
    });
    return {
      scores: {
        toxic: result.answers.toxic.noul,
        spam: result.answers.spam.noul,
        sexual: result.answers.sexual.noul,
      },
      model: result.model,
      inputTokens: result.usage.input_tokens ?? 0,
    };
  } catch (error) {
    console.error('[moderation] Jev request failed:', error instanceof Error ? error.message : error);
    return null;
  }
}
