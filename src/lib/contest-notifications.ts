import { unstable_cache } from 'next/cache';
import { and, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import { contestEntries, contests, contestVotes, users } from '@/db/schema';
import { CONTESTS_TAG, toDate } from '@/lib/cache-tags';

/**
 * Contest news for the bell. Nothing is written per person: the notices are worked out from the
 * contests table each time, and `users.notifications_seen_at` says which ones have been seen.
 *
 * - Entries open, voting open: everyone whose account existed when it happened, until that stage
 *   is over (it isn't news once you can't act on it).
 * - Results: people who entered or voted.
 * - You won: the winner.
 */
export type ContestNotice = {
  key: string;
  kind: 'open' | 'voting' | 'results' | 'won';
  at: Date;
  unread: boolean;
  contest: { slug: string; title: string; theme: string; votingStartsAt: Date; endsAt: Date };
  /** For "voting open": they have an entry in the running. */
  entered: boolean;
  /** For results: the winning flag. */
  winner: { title: string; image: string } | null;
};

/** News older than this drops out of the bell. */
const KEEP_DAYS = 45;

type RecentContest = {
  id: string;
  slug: string;
  title: string;
  theme: string;
  startsAt: Date;
  votingStartsAt: Date;
  endsAt: Date;
  announcedAt: Date | null;
  winner: { userId: string; title: string; image: string } | null;
};

const winnerEntries = alias(contestEntries, 'winner_entry');

async function readRecentContests(): Promise<RecentContest[]> {
  const since = new Date(Date.now() - KEEP_DAYS * 86_400_000);
  const rows = await db
    .select({
      id: contests.id,
      slug: contests.slug,
      title: contests.title,
      theme: contests.theme,
      startsAt: contests.startsAt,
      votingStartsAt: contests.votingStartsAt,
      endsAt: contests.endsAt,
      announcedAt: contests.announcedAt,
      winnerUserId: winnerEntries.userId,
      winnerTitle: winnerEntries.title,
      winnerImage: winnerEntries.image,
    })
    .from(contests)
    .leftJoin(winnerEntries, eq(winnerEntries.id, contests.winnerEntryId))
    .where(and(eq(contests.published, true), or(gte(contests.endsAt, since), gte(contests.announcedAt, since))));
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    theme: row.theme,
    startsAt: row.startsAt,
    votingStartsAt: row.votingStartsAt,
    endsAt: row.endsAt,
    announcedAt: row.announcedAt,
    winner:
      row.announcedAt && row.winnerUserId && row.winnerTitle && row.winnerImage
        ? { userId: row.winnerUserId, title: row.winnerTitle, image: row.winnerImage }
        : null,
  }));
}

// The same for everyone, and asked for every time a bell checks its count, so it's cached.
// Contest admin actions expire it.
const getRecentContests = unstable_cache(readRecentContests, ['bell-contests-v1'], { revalidate: 60 * 5, tags: [CONTESTS_TAG] });

/**
 * The signed-in person's contest news, newest first. `unreadOnly` is for the bell's count: it
 * leaves out what's been seen and skips the lookups that only change the wording.
 */
export async function getContestNotices(userId: string, { unreadOnly = false } = {}): Promise<ContestNotice[]> {
  const [recent, [user]] = await Promise.all([
    getRecentContests(),
    db.select({ createdAt: users.createdAt, seenAt: users.notificationsSeenAt }).from(users).where(eq(users.id, userId)).limit(1),
  ]);
  if (!user || !recent.length) return [];
  const now = Date.now();
  const since = now - KEEP_DAYS * 86_400_000;
  const joined = user.createdAt.getTime();
  const seen = user.seenAt?.getTime() ?? 0;

  const list = recent.map((c) => ({
    ...c,
    startsAt: toDate(c.startsAt),
    votingStartsAt: toDate(c.votingStartsAt),
    endsAt: toDate(c.endsAt),
    announcedAt: toDate(c.announcedAt),
  }));

  // Whether they entered or voted, only for the contests where it changes what they see.
  const asking = list
    .filter((c) =>
      unreadOnly
        ? c.winner && c.announcedAt && c.announcedAt.getTime() > seen
        : c.votingStartsAt.getTime() <= now && (c.endsAt.getTime() > now || c.winner),
    )
    .map((c) => c.id);
  const [entries, votes] = asking.length
    ? await Promise.all([
        db
          .select({ contestId: contestEntries.contestId, status: contestEntries.status })
          .from(contestEntries)
          .where(and(eq(contestEntries.userId, userId), inArray(contestEntries.contestId, asking))),
        db
          .selectDistinct({ contestId: contestVotes.contestId })
          .from(contestVotes)
          .where(and(eq(contestVotes.userId, userId), inArray(contestVotes.contestId, asking), isNull(contestVotes.voidedAt))),
      ])
    : [[], []];
  const entered = new Set(entries.filter((e) => e.status === 'active').map((e) => e.contestId));
  const tookPart = new Set([...entries.map((e) => e.contestId), ...votes.map((v) => v.contestId)]);

  const notices: ContestNotice[] = [];
  const add = (c: (typeof list)[number], kind: ContestNotice['kind'], at: Date, everyone: boolean, until?: Date) => {
    const t = at.getTime();
    if (t > now || t < since) return;
    if (until && until.getTime() <= now) return;
    // Announcements for everyone skip accounts made after them.
    if (everyone && joined > t) return;
    if (unreadOnly && t <= seen) return;
    notices.push({
      key: `contest-${kind}:${c.id}`,
      kind,
      at,
      unread: t > seen,
      contest: { slug: c.slug, title: c.title, theme: c.theme, votingStartsAt: c.votingStartsAt, endsAt: c.endsAt },
      entered: entered.has(c.id),
      winner: kind === 'results' || kind === 'won' ? (c.winner && { title: c.winner.title, image: c.winner.image }) : null,
    });
  };
  for (const c of list) {
    add(c, 'open', c.startsAt, true, c.votingStartsAt);
    add(c, 'voting', c.votingStartsAt, true, c.endsAt);
    if (c.winner && c.announcedAt) {
      if (c.winner.userId === userId) add(c, 'won', c.announcedAt, false);
      else if (tookPart.has(c.id)) add(c, 'results', c.announcedAt, false);
    }
  }
  return notices.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Marks contest news read, along with the rest of the bell. */
export async function markContestNoticesSeen(userId: string) {
  await db.update(users).set({ notificationsSeenAt: new Date() }).where(eq(users.id, userId));
}
