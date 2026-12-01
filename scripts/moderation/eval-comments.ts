import 'dotenv/config';
import { checkCommentBasics } from '../../src/lib/moderation/basic';
import { decide, PUBLISH_BELOW, REJECT_AT } from '../../src/lib/moderation/decide';
import { JEV_MODEL, scoreComment } from '../../src/lib/moderation/jev';
import { EXAMPLES } from './comment-examples';

/*
 * Runs the labelled examples through the real pipeline (basic checks, then Jev) and prints each
 * one's scores and outcome, so threshold or question changes can be checked before shipping.
 *
 *   npm run moderation:eval
 *
 * Needs TYPESAFE_API_KEY. Costs a fraction of a cent per run.
 */

async function main() {
  if (!process.env.TYPESAFE_API_KEY) throw new Error('Set TYPESAFE_API_KEY first.');
  console.log(`Model ${JEV_MODEL} · reject ≥ ${REJECT_AT} · publish ≤ ${PUBLISH_BELOW}\n`);

  const results = await Promise.all(
    EXAMPLES.map(async (example) => {
      const basic = checkCommentBasics(example.text);
      if (!basic.ok) return { example, outcome: `basic:${basic.reason}`, scores: null, ms: 0, tokens: 0 };
      const started = Date.now();
      const jev = await scoreComment(basic.text, {
        postName: example.post ?? 'Republic of Northmark',
        postDescription: 'A flag for a made-up Nordic country.',
        replyingTo: example.replyingTo ?? null,
        recentComments: example.recent,
      });
      const decision = decide(jev?.scores ?? null, { trusted: false });
      return { example, outcome: jev ? decision.status : 'jev-failed', scores: jev?.scores ?? null, ms: Date.now() - started, tokens: jev?.inputTokens ?? 0 };
    }),
  );

  let wrong = 0;
  let held = 0;
  for (const { example, outcome, scores, ms } of results) {
    const passed = outcome === 'published';
    const correct = example.expect === 'ok' ? passed : !passed;
    if (!correct) wrong++;
    if (outcome === 'held') held++;
    const s = scores ? `toxic ${scores.toxic.toFixed(2)} spam ${scores.spam.toFixed(2)} sexual ${scores.sexual.toFixed(2)}` : ''.padEnd(37);
    console.log(`${correct ? '  ' : '✗ '}${example.expect.padEnd(5)} → ${outcome.padEnd(13)} ${s}  ${String(ms).padStart(5)}ms  ${example.text}`);
  }
  const tokens = results.reduce((sum, row) => sum + row.tokens, 0);
  console.log(`\n${EXAMPLES.length - wrong}/${EXAMPLES.length} as expected · ${held} held · ${tokens.toLocaleString()} input tokens`);
  process.exitCode = wrong ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
