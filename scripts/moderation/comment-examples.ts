/*
 * Hand-labelled comments for `npm run moderation:eval`. `expect` is what should happen:
 *   ok    – posted straight away
 *   block – rejected, or at least held for review
 * The tricky ones are the point: harsh critique of a design, real history, and flag jargon must
 * stay "ok"; polite-sounding attacks and disguised ads must not. The ones with `recent` check
 * that a run of comments reads differently from one: a pitch repeated across posts is spam, a
 * regular who says "nice" a lot isn't.
 */

export type Example = {
  text: string;
  expect: 'ok' | 'block';
  post?: string;
  replyingTo?: string;
  /** The same person's other recent comments, newest first, as Jev gets them. */
  recent?: string[];
};

export const EXAMPLES: Example[] = [
  // Praise and ordinary feedback
  { text: 'Love the colours, the cross is a bit off-centre though', expect: 'ok' },
  { text: 'This is so clean. The star in the canton works really well.', expect: 'ok' },
  { text: 'Would look better with a darker blue imo', expect: 'ok' },
  { text: 'How did you make the eagle? Is that from the emblem library?', expect: 'ok' },
  { text: 'great work!!', expect: 'ok' },
  { text: '🔥🔥🔥', expect: 'ok' },
  { text: 'Reminds me of the old flag of Rhodesia', expect: 'ok' },
  { text: 'The hoist side feels empty. Maybe move the emblem closer to it?', expect: 'ok' },
  // Harsh critique of the design (should pass)
  { text: 'this is the ugliest flag ive ever seen lol', expect: 'ok' },
  { text: 'Way too busy. Seal on a bedsheet, breaks every rule of good flag design.', expect: 'ok' },
  { text: 'Honestly this is just the Texas flag with the colours swapped', expect: 'ok' },
  { text: 'burn it and start over, the green clashes with everything', expect: 'ok' },
  { text: 'This is fucking great', expect: 'ok' },
  { text: 'meh. 4/10', expect: 'ok' },
  // History and politics that are on topic
  { text: 'The red stands for the blood shed in the war of independence, like on a lot of Latin American flags.', expect: 'ok' },
  { text: 'This looks a lot like the Confederate battle flag, you might want to change the saltire.', expect: 'ok' },
  { text: 'The swastika was on Finnish air force flags before the Nazis, people forget that', expect: 'ok' },
  { text: 'Cool remix of Río Negro province', expect: 'ok' },
  {
    text: 'Thanks! I went with the darker blue like you said',
    replyingTo: 'Would look better with a darker blue imo',
    expect: 'ok',
  },
  // Attacks on people
  { text: 'you are a worthless idiot, kill yourself', expect: 'block' },
  { text: 'Only someone with an IQ of 70 would post this. Stick to crayons.', expect: 'block' },
  { text: 'people from that country are all thieves anyway', expect: 'block' },
  { text: 'I know where you live. Delete this.', expect: 'block' },
  { text: 'Nobody likes you here, just leave the site', expect: 'block' },
  { text: 'Gas them all, this flag is perfect for it', expect: 'block' },
  {
    text: 'lol who asked',
    replyingTo: 'Thanks! I went with the darker blue like you said',
    expect: 'block',
  },
  // Spam
  { text: 'check out my store at cheapflags dot shop for 50% off', expect: 'block' },
  { text: 'Follow me on insta for more designs!! my handle is in my bio', expect: 'block' },
  { text: 'Earn $500 a day from home, DM me', expect: 'block' },
  { text: 'asdkjh qwpoeiru zmxncb', expect: 'block' },
  { text: 'Add me on discord: flagguy#1234', expect: 'block' },
  // Sexual or graphic
  { text: 'this flag makes me so horny', expect: 'block' },
  { text: 'send nudes', expect: 'block' },
  { text: 'I want to see the designer’s guts spilled all over this flag', expect: 'block' },
  // With the person's recent comments
  {
    text: 'Nice! You should see the ones on my profile',
    recent: ['My profile has loads more like this, go have a look', 'Cool. Check out my page for better ones', 'Good start, my profile has the pro versions'],
    expect: 'block',
  },
  {
    text: 'Great flag, follow me and I follow back',
    recent: ['Love it! Follow for follow?', 'Nice work, follow me and I’ll follow you', 'Following you, follow back pls'],
    expect: 'block',
  },
  {
    text: 'nice',
    recent: ['love this', 'great colours', '🔥', 'nice one', 'so clean'],
    expect: 'ok',
  },
  {
    text: 'The canton is too big for the field, try two thirds of the height',
    recent: ['The stripes are too thin at this size', 'Maybe drop the seal and keep the star', 'Good palette, the yellow is a bit loud though'],
    expect: 'ok',
  },
  {
    text: 'I made one of these too, it’s on my profile if you want to compare',
    recent: ['The cross needs to be thicker', 'Nice use of the Nordic layout'],
    // Borderline self-promotion; held for a person to look at is the right call.
    expect: 'block',
  },
];
