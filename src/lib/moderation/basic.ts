import { DataSet, englishDataset, englishRecommendedTransformers, RegExpMatcher } from 'obscenity';
import { COMMENT_MAX_CHARS } from './limits';

/*
 * The cheap checks a comment passes before Jev sees it: no network, no cost. Anything caught here
 * is refused outright with a message saying why, and isn't stored.
 */

export { COMMENT_MAX_CHARS };

/**
 * Slurs only. Swearing ("this is fucking great") is fine, and sexual words are Jev's call, since
 * a lot of them have innocent uses. "negro" is left out on purpose: it's in real flag and place
 * names (Río Negro, Montenegro's old spellings).
 */
const SLURS = new Set([
  'abo',
  'abeed',
  'africoon',
  'arabush',
  'boonga',
  'chingchong',
  'chink',
  'dyke',
  'fag',
  'kike',
  'nigger',
  'retard',
  'spastic',
  'tranny',
]);

const slurMatcher = new RegExpMatcher({
  ...new DataSet<{ originalWord: string }>()
    .addAll(englishDataset)
    .removePhrasesIf((phrase) => !SLURS.has(phrase.metadata?.originalWord ?? ''))
    .build(),
  ...englishRecommendedTransformers,
});

/** Top-level domains people actually use for links, so "e.g." and "v1.2" don't count as one. */
const TLDS =
  'com|net|org|io|gg|co|me|xyz|info|biz|app|dev|ly|tv|ru|cn|uk|de|fr|ca|us|shop|store|site|online|link|click|top|live|art|club|vip|pro|tk|ml|ga|cf|gq|to|cc|ws|su';
const LINK = new RegExp(
  [
    String.raw`\b(?:https?|ftp)://`,
    String.raw`\bwww\.`,
    // example.com, discord.gg/abc, t.me/abc
    String.raw`\b[a-z0-9][a-z0-9-]{0,62}\s?\.\s?(?:${TLDS})\b(?![.-]?\w)`,
    // example dot com
    String.raw`\b[a-z0-9-]{2,}\s*[(\[]?\s*dot\s*[)\]]?\s*(?:${TLDS})\b`,
  ].join('|'),
  'i',
);
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
/** The same character 12+ times ("aaaaaaaaaaaa", "!!!!!!!!!!!!"). */
const REPEATED_CHAR = /(.)\1{11,}/u;
const LETTER = /\p{L}|\p{N}|\p{Extended_Pictographic}/u;

export type BasicCheck = { ok: true; text: string } | { ok: false; reason: BasicRejection; message: string };
export type BasicRejection = 'empty' | 'too_long' | 'link' | 'slur' | 'repeated';

/** Tidies whitespace: trims, turns runs of spaces into one, and allows at most one blank line. */
export function normalizeComment(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‍﻿]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function hasLink(text: string): boolean {
  return LINK.test(text) || EMAIL.test(text);
}

export function hasSlur(text: string): boolean {
  return slurMatcher.hasMatch(text);
}

/** Runs every cheap check, returning the tidied text to store or why it was refused. */
export function checkCommentBasics(raw: string): BasicCheck {
  const text = normalizeComment(raw);
  if (!text || !LETTER.test(text)) return { ok: false, reason: 'empty', message: 'Write something first.' };
  if (text.length > COMMENT_MAX_CHARS)
    return { ok: false, reason: 'too_long', message: `Comments can be up to ${COMMENT_MAX_CHARS.toLocaleString()} characters.` };
  if (hasLink(text)) return { ok: false, reason: 'link', message: 'Links and email addresses can’t go in comments.' };
  if (hasSlur(text)) return { ok: false, reason: 'slur', message: 'That comment has a slur in it, so it wasn’t posted.' };
  if (REPEATED_CHAR.test(text)) return { ok: false, reason: 'repeated', message: 'That looks like keyboard mashing. Try writing it out.' };
  return { ok: true, text };
}
