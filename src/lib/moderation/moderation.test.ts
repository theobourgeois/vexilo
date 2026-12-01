import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkCommentBasics, COMMENT_MAX_CHARS, hasLink, hasSlur, normalizeComment } from './basic';
import { decide, type CommentModeration } from './decide';
import { checkPattern, fingerprint, isStrike, LIMITS, MINUTE, PER_POST_PER_HOUR, SPREAD_POSTS, STRIKES_TO_HOLD, type RecentComment } from './pattern';

describe('normalizeComment', () => {
  it('collapses spaces and blank lines', () => {
    assert.equal(normalizeComment('  nice   flag \r\n\r\n\r\n\r\n  love it  '), 'nice flag\n\nlove it');
  });
  it('drops zero-width characters', () => {
    assert.equal(normalizeComment('n​ice'), 'nice');
  });
});

describe('hasLink', () => {
  for (const text of [
    'see https://example.org',
    'www.flags.net has more',
    'join discord.gg/abc',
    'go to cheapflags dot shop',
    'cheapflags . com',
    'mail me at a.b@example.com',
  ]) {
    it(`finds a link in "${text}"`, () => assert.equal(hasLink(text), true));
  }
  for (const text of ['e.g. the canton', 'version 1.2 is better', 'Mr. Smith', 'the U.S. flag', 'ratio 2:3, not 1.5', 'I like it.Great colours']) {
    it(`finds no link in "${text}"`, () => assert.equal(hasLink(text), false));
  }
});

describe('hasSlur', () => {
  it('catches slurs, including letter swaps', () => {
    assert.equal(hasSlur('what a f4g'), true);
    assert.equal(hasSlur('you r3tard'), true);
  });
  it('lets swearing, place names and flag words through', () => {
    for (const text of ['this is fucking great', 'Río Negro', 'Montenegro', 'the shitty colours', 'nice saltire', 'Scunthorpe']) {
      assert.equal(hasSlur(text), false, text);
    }
  });
});

describe('checkCommentBasics', () => {
  it('passes a normal comment and returns it tidied', () => {
    assert.deepEqual(checkCommentBasics('  love   the stripes '), { ok: true, text: 'love the stripes' });
  });
  it('refuses empty, punctuation-only, too long, mashed and linked comments', () => {
    const reason = (text: string) => {
      const result = checkCommentBasics(text);
      return result.ok ? 'ok' : result.reason;
    };
    assert.equal(reason('   '), 'empty');
    assert.equal(reason('...'), 'empty');
    assert.equal(reason('🔥'), 'ok');
    assert.equal(reason('a'.repeat(COMMENT_MAX_CHARS + 1)), 'too_long');
    assert.equal(reason('nooooooooooooooo'), 'repeated');
    assert.equal(reason('visit flags.com'), 'link');
  });
});

describe('decide', () => {
  const clean = { toxic: 0.02, spam: 0.05, sexual: 0.03 };
  it('publishes clean comments', () => {
    assert.deepEqual(decide(clean, { trusted: false }), { status: 'published', flagged: [] });
  });
  it('rejects when any score is at or above 0.7', () => {
    assert.deepEqual(decide({ ...clean, spam: 0.7 }, { trusted: false }), { status: 'rejected', flagged: ['spam'] });
    assert.equal(decide({ ...clean, toxic: 0.99 }, { trusted: true }).status, 'rejected');
  });
  it('holds the unsure band, unless the author is trusted', () => {
    assert.deepEqual(decide({ ...clean, toxic: 0.45 }, { trusted: false }), { status: 'held', flagged: ['toxic'] });
    assert.equal(decide({ ...clean, toxic: 0.45 }, { trusted: true }).status, 'published');
  });
  it('publishes when Jev is unavailable; reports catch the rest', () => {
    assert.equal(decide(null, { trusted: false }).status, 'published');
    assert.equal(decide(null, { trusted: true }).status, 'published');
  });
});

describe('checkPattern', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE);
  const old = ago(60 * 24 * 30);
  const clean: CommentModeration = { source: 'jev', model: 'jev', scores: { toxic: 0.02, spam: 0.02, sexual: 0.02 }, flagged: [] };
  const comment = (over: Partial<RecentComment> = {}): RecentComment => ({
    postId: 'p1',
    body: 'Nice canton',
    status: 'published',
    createdAt: ago(5),
    moderation: clean,
    ...over,
  });
  const check = (text: string, recent: RecentComment[], over: Partial<Parameters<typeof checkPattern>[0]> = {}) =>
    checkPattern({ text, postId: 'p1', now, accountCreatedAt: old, trusted: false, isPostAuthor: false, recent, ...over });
  const outcome = (result: ReturnType<typeof checkPattern>) => (result.action === 'refuse' ? result.reason : (result.hold ?? 'ok'));

  it('lets an ordinary comment through', () => {
    assert.deepEqual(check('The stripes are too thin', [comment()]), { action: 'continue', hold: null, sweep: false });
  });

  it('refuses the same text twice on a post, however it is punctuated', () => {
    assert.equal(outcome(check('nice canton!!', [comment()])), 'duplicate');
    assert.equal(outcome(check('🔥', [comment({ body: '🔥' })])), 'duplicate');
  });
  it('refuses a longer comment pasted on another post, but not a short reaction', () => {
    const pitch = 'Follow me for more flags like this one';
    assert.equal(outcome(check(pitch, [comment({ postId: 'p2', body: pitch })])), 'duplicate');
    assert.equal(outcome(check('Nice!', [comment({ postId: 'p2', body: 'nice' })])), 'ok');
  });
  it('allows reposting after a delete or a rejection', () => {
    assert.equal(outcome(check('Nice canton', [comment({ status: 'deleted' })])), 'ok');
    assert.equal(outcome(check('Nice canton', [comment({ status: 'rejected' })])), 'ok');
  });

  it('gives new accounts lower limits', () => {
    const burst = (n: number) => Array.from({ length: n }, (_, i) => comment({ postId: `p${i % 3}`, body: `comment ${i}`, createdAt: ago(1 + i * 0.5) }));
    assert.equal(outcome(check('hello', burst(LIMITS.new.short), { accountCreatedAt: ago(30) })), 'too_fast');
    assert.equal(outcome(check('hello', burst(LIMITS.new.short))), 'ok');
    assert.equal(outcome(check('hello', burst(LIMITS.established.short))), 'too_fast');
    const day = Array.from({ length: LIMITS.new.day }, (_, i) => comment({ postId: `p${i % 3}`, body: `comment ${i}`, createdAt: ago(60 + i * 30) }));
    assert.equal(outcome(check('hello', day, { accountCreatedAt: ago(60 * 23) })), 'daily');
  });
  it('limits comments on one post, except for its author', () => {
    const thread = Array.from({ length: PER_POST_PER_HOUR }, (_, i) => comment({ body: `reply ${i}`, createdAt: ago(2 + i * 8) }));
    assert.equal(outcome(check('one more', thread)), 'thread');
    assert.equal(outcome(check('one more', thread, { isPostAuthor: true })), 'ok');
  });

  it('holds an account commenting on many posts in a few minutes, and sweeps once', () => {
    const spread = Array.from({ length: SPREAD_POSTS }, (_, i) => comment({ postId: `other${i}`, body: `comment ${i}`, createdAt: ago(1) }));
    assert.deepEqual(check('hello', spread), { action: 'continue', hold: 'spread', sweep: true });
    const alreadyHeld = [...spread, comment({ postId: 'x', body: 'y', status: 'held', moderation: { ...clean, pattern: 'spread' } })];
    assert.deepEqual(check('hello', alreadyHeld), { action: 'continue', hold: 'spread', sweep: false });
    assert.equal(outcome(check('hello', spread.slice(1))), 'ok');
  });
  it('holds an account after repeated rejections', () => {
    const rejected = Array.from({ length: STRIKES_TO_HOLD }, (_, i) =>
      comment({ postId: `p${i}`, body: `bad ${i}`, status: 'rejected', createdAt: ago(60 * i + 1) }),
    );
    assert.equal(outcome(check('hello', rejected)), 'strikes');
    assert.equal(outcome(check('hello', rejected.slice(1))), 'ok');
  });
  it('never holds trusted creators, though their limits still apply', () => {
    const spread = Array.from({ length: SPREAD_POSTS }, (_, i) => comment({ postId: `other${i}`, body: `comment ${i}`, createdAt: ago(1) }));
    assert.equal(outcome(check('hello', spread, { trusted: true })), 'ok');
    assert.equal(outcome(check('Nice canton', [comment()], { trusted: true })), 'duplicate');
  });
});

describe('isStrike', () => {
  const jev = (flagged: ('toxic' | 'spam' | 'sexual')[]): CommentModeration => ({ source: 'jev', model: 'jev', scores: { toxic: 0.5, spam: 0.1, sexual: 0.1 }, flagged });
  it('counts turn-downs and removals after Jev flagged them', () => {
    assert.equal(isStrike({ status: 'rejected', moderation: jev(['toxic']) }), true);
    assert.equal(isStrike({ status: 'rejected', moderation: { source: 'basic', reason: 'link' } }), true);
    assert.equal(isStrike({ status: 'removed', moderation: jev(['toxic']) }), true);
  });
  it('does not count mashing, held comments waiting, or removals Jev had no issue with', () => {
    assert.equal(isStrike({ status: 'rejected', moderation: { source: 'basic', reason: 'repeated' } }), false);
    assert.equal(isStrike({ status: 'held', moderation: jev(['toxic']) }), false);
    assert.equal(isStrike({ status: 'removed', moderation: jev([]) }), false);
  });
});

describe('fingerprint', () => {
  it('keeps letters and numbers only', () => {
    assert.equal(fingerprint('Follow me!! 🔥 for MORE'), 'followmeformore');
  });
});
