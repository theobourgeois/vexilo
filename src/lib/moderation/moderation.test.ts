import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkCommentBasics, COMMENT_MAX_CHARS, hasLink, hasSlur, normalizeComment } from './basic';
import { decide } from './decide';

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
