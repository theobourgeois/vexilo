'use server';

import { and, desc, eq, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import { after } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { bannedUsers, notifications, postComments, savedFlags, users, type NotificationType } from '@/db/schema';
import { getServerAuthSession } from '@/lib/auth';
import { allowAuthAttempt } from '@/lib/auth-rate-limit';
import type { CommentView } from '@/lib/comments';
import { checkCommentBasics, COMMENT_MAX_CHARS, normalizeComment } from '@/lib/moderation/basic';
import { decide, rejectionMessage, type CommentModeration, type CommentStatus } from '@/lib/moderation/decide';
import { RECENT_COMMENTS, scoreComment, type JevScores } from '@/lib/moderation/jev';
import { checkPattern, DAY, HOUR, type RecentComment } from '@/lib/moderation/pattern';
import { postPath } from '@/lib/post-slug';

/*
 * Comments on posts. A new comment goes through the basic checks (empty, too long, links, slurs),
 * then the checks on what the account has been doing lately (repeats, speed, many posts at once,
 * past rejections), then Jev with the account's recent comments as context, which decides whether
 * it's published, held for an admin, or turned down (see src/lib/moderation). `vexilo_saved_flag.comments` counts published comments; every change of
 * status adjusts it in the same statement, since prod's driver has no transactions.
 */

type Fail = { success: false; message: string };
const fail = (message: string): Fail => ({ success: false, message });
const uuid = z.string().uuid();

/** Reports from this many people hold a comment until an admin looks at it. */
const REPORTS_TO_HOLD = 3;

async function commenter() {
  const session = await getServerAuthSession();
  if (!session?.user) return null;
  const [user] = await db
    .select({
      id: users.id,
      username: users.name,
      image: users.image,
      isAnonymous: users.isAnonymous,
      isAdmin: users.isAdmin,
      isTrusted: users.isTrusted,
      createdAt: users.createdAt,
      banned: sql<boolean>`exists (select 1 from ${bannedUsers} where ${bannedUsers.userId} = ${users.id})`,
    })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  return user ?? null;
}

async function notify(userId: string, actorId: string, type: NotificationType, postId: string) {
  if (userId === actorId) return;
  // Commenting again on the same post brings the notification back up rather than adding one.
  await db
    .insert(notifications)
    .values({ userId, actorId, type, postId })
    .onConflictDoUpdate({
      target: [notifications.userId, notifications.actorId, notifications.type, notifications.postId],
      set: { createdAt: sql`now()`, readAt: null },
    });
}

/** Tells the post's author and, for a reply, whoever was replied to. */
async function notifyPublished(comment: { postId: string; userId: string; postAuthorId: string; replyToUserId: string | null }) {
  const { postId, userId, postAuthorId, replyToUserId } = comment;
  await Promise.all([
    replyToUserId ? notify(replyToUserId, userId, 'reply', postId) : null,
    replyToUserId !== postAuthorId ? notify(postAuthorId, userId, 'comment', postId) : null,
  ]);
}

// ───────────────────────── Posting ─────────────────────────

const addSchema = z.object({
  postId: uuid,
  body: z.string().max(5000),
  /** The comment being replied to; a reply to a reply goes under the same top-level comment. */
  replyTo: uuid.nullable(),
});

export type AddCommentResult =
  | { success: true; comment: CommentView; count: number }
  /** `rejected`: moderation turned it down (the message says why), not a failure to retry. */
  | (Fail & { rejected?: boolean });

export async function addComment(input: { postId: string; body: string; replyTo: string | null }): Promise<AddCommentResult> {
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) return fail('That comment couldn’t be posted.');
  const user = await commenter();
  if (!user) return fail('Sign in to comment.');
  if (user.banned) return fail('Your account can’t comment.');
  if (user.isAnonymous) return fail('Create an account to comment.');

  const basic = checkCommentBasics(parsed.data.body);
  if (!basic.ok && (basic.reason === 'empty' || basic.reason === 'too_long')) return fail(basic.message);
  /** Links, slurs or mashing: refused, but stored and counted. */
  const refused = basic.ok ? null : { ...basic, reason: basic.reason as Exclude<typeof basic.reason, 'empty' | 'too_long'> };
  const text = basic.ok ? basic.text : normalizeComment(parsed.data.body).slice(0, COMMENT_MAX_CHARS);
  // Atomic, so a burst of parallel requests can't all read the same history below and slip past it.
  if (!(await allowAuthAttempt('comment', user.id, 20))) return fail('You’ve commented a lot just now. Try again in a few minutes.');

  const { postId, replyTo } = parsed.data;
  const [[post], [target], recent] = await Promise.all([
    db
      .select({ id: savedFlags.id, userId: savedFlags.userId, name: savedFlags.name, description: savedFlags.description })
      .from(savedFlags)
      .where(and(eq(savedFlags.id, postId), isNotNull(savedFlags.publishedAt)))
      .limit(1),
    replyTo
      ? db
          .select({ id: postComments.id, parentId: postComments.parentId, userId: postComments.userId, body: postComments.body })
          .from(postComments)
          .where(and(eq(postComments.id, replyTo), eq(postComments.postId, postId), eq(postComments.status, 'published')))
          .limit(1)
      : Promise.resolve([]),
    user.isAdmin ? Promise.resolve([]) : recentComments(user.id),
  ]);
  if (!post) return fail('That post isn’t up any more.');
  if (replyTo && !target) return fail('That comment isn’t there any more.');
  const parentId = target ? (target.parentId ?? target.id) : null;

  const trusted = user.isAdmin || user.isTrusted;
  const pattern = user.isAdmin
    ? ({ action: 'continue', hold: null, sweep: false } as const)
    : checkPattern({
        text,
        postId,
        now: new Date(),
        accountCreatedAt: user.createdAt,
        trusted,
        isPostAuthor: post.userId === user.id,
        recent,
      });
  if (pattern.action === 'refuse') return fail(pattern.message);

  // Kept as turned down, so links and slurs count against the account (see isStrike).
  if (refused) {
    await db.insert(postComments).values({
      postId,
      userId: user.id,
      parentId,
      body: text,
      status: 'rejected',
      moderation: { source: 'basic', reason: refused.reason },
    });
    return { ...fail(refused.message), rejected: true };
  }

  let moderation: CommentModeration;
  let status: Extract<CommentStatus, 'published' | 'held' | 'rejected'>;
  let flagged: (keyof JevScores)[] = [];
  if (trusted) {
    moderation = { source: 'trusted' };
    status = 'published';
  } else {
    const jev = await scoreComment(text, {
      postName: post.name,
      postDescription: post.description,
      replyingTo: target?.body ?? null,
      recentComments: recentBodies(recent),
    });
    const decision = decide(jev?.scores ?? null, { trusted });
    flagged = decision.flagged;
    // A held account's comments wait for review whatever Jev says, unless Jev turns them down.
    status = pattern.hold && decision.status !== 'rejected' ? 'held' : decision.status;
    moderation = {
      ...(jev ? { source: 'jev', model: jev.model, scores: jev.scores, flagged } : { source: 'unavailable' }),
      ...(pattern.hold && { pattern: pattern.hold }),
    };
  }
  if (pattern.action === 'continue' && pattern.sweep) after(() => sweepAccount(user.id));

  // Turned-down comments are kept (never shown) so the thresholds can be checked against them.
  const result = await db.execute<{ id: string; created_at: string | Date; comments: number | null }>(sql`
    with ins as (
      insert into ${postComments} (post_id, user_id, parent_id, body, status, moderation)
      values (${postId}, ${user.id}, ${parentId}, ${text}, ${status}, ${JSON.stringify(moderation)}::jsonb)
      returning id, created_at, status
    ), bump as (
      update ${savedFlags} set comments = ${savedFlags.comments} + 1
       where ${savedFlags.id} = ${postId} and exists (select 1 from ins where status = 'published')
      returning comments
    )
    -- Without a bump this reads the count as it was, which is still right.
    select ins.id, ins.created_at,
           coalesce((select comments from bump), (select comments from ${savedFlags} where ${savedFlags.id} = ${postId})) as comments
      from ins
  `);
  const [row] = rowsOf<{ id: string; created_at: string | Date; comments: number | null }>(result);
  if (!row) return fail('That comment couldn’t be posted. Try again.');

  if (status === 'rejected') return { ...fail(rejectionMessage(flagged)), rejected: true };
  if (status === 'published') {
    // After the response, so the comment isn't waiting on its notifications.
    after(() => notifyPublished({ postId, userId: user.id, postAuthorId: post.userId, replyToUserId: target?.userId ?? null }));
  }

  return {
    success: true,
    count: Number(row.comments ?? 0),
    comment: {
      id: row.id,
      parentId,
      body: text,
      status,
      createdAt: new Date(row.created_at),
      author: { id: user.id, username: user.username, image: user.image },
      byPostAuthor: user.id === post.userId,
      mine: true,
      canDelete: true,
      replies: [],
    },
  };
}

/** The account's comments from the last day, any status, newest first: what ./pattern works from. */
async function recentComments(userId: string): Promise<RecentComment[]> {
  return db
    .select({
      postId: postComments.postId,
      body: postComments.body,
      status: postComments.status,
      createdAt: postComments.createdAt,
      moderation: postComments.moderation,
    })
    .from(postComments)
    .where(and(eq(postComments.userId, userId), gt(postComments.createdAt, new Date(Date.now() - DAY))))
    .orderBy(desc(postComments.createdAt))
    .limit(150);
}

/** What Jev sees of the account's other comments: the newest ones it wrote, deleted ones aside. */
function recentBodies(recent: RecentComment[], except?: string): string[] {
  return recent
    .filter((comment) => comment.status !== 'deleted' && comment.body && comment.body !== except)
    .slice(0, RECENT_COMMENTS)
    .map((comment) => comment.body);
}

/**
 * Runs once when an account is first held: Jev re-reads what it got up in the last hour, this
 * time next to its other comments, and anything it isn't sure is fine is held. Spam that went up
 * before the pattern showed comes down without anyone finding it. If Jev can't be reached, all of
 * it is held, since the account has already tripped the checks.
 */
async function sweepAccount(userId: string) {
  const [recent, live] = await Promise.all([
    recentComments(userId),
    db
      .select({
        id: postComments.id,
        body: postComments.body,
        postName: savedFlags.name,
        postDescription: savedFlags.description,
        replyingTo: sql<string | null>`(select body from ${postComments} p2 where p2.id = ${postComments.parentId})`,
      })
      .from(postComments)
      .innerJoin(savedFlags, eq(savedFlags.id, postComments.postId))
      .where(and(eq(postComments.userId, userId), eq(postComments.status, 'published'), gt(postComments.createdAt, new Date(Date.now() - HOUR))))
      .limit(60),
  ]);
  await Promise.all(
    live.map(async (comment) => {
      const jev = await scoreComment(comment.body, {
        postName: comment.postName,
        postDescription: comment.postDescription,
        replyingTo: comment.replyingTo,
        recentComments: recentBodies(recent, comment.body),
      });
      const decision = decide(jev?.scores ?? null, { trusted: false });
      if (jev && decision.status === 'published') return;
      const moderation: CommentModeration = {
        ...(jev ? { source: 'jev', model: jev.model, scores: jev.scores, flagged: decision.flagged } : { source: 'unavailable' }),
        pattern: 'sweep',
      };
      const moved = await moveStatus(comment.id, ['published'], 'held', { moderation });
      if (moved) await withdrawNotifications(moved);
    }),
  );
}

// ───────────────────────── Taking down ─────────────────────────

/**
 * Moves a comment from one of `from` to `to`, keeping the post's count right, in one statement.
 * Returns what it was, or nothing if it wasn't in one of `from`.
 */
async function moveStatus(
  id: string,
  from: CommentStatus[],
  to: CommentStatus,
  options: { reviewer?: string; clearBody?: boolean; clearReports?: boolean; moderation?: CommentModeration } = {},
) {
  type Moved = { post_id: string; user_id: string; parent_id: string | null; was: CommentStatus; comments: number };
  const result = await db.execute<Moved>(sql`
    with old as (
      select id, status, post_id from ${postComments}
       where id = ${id} and status in (${sql.join(from.map((s) => sql`${s}`), sql`, `)})
    ), upd as (
      update ${postComments} c
         set status = ${to},
             body = case when ${options.clearBody ?? false} then '' else c.body end,
             reports = case when ${options.clearReports ?? false} then 0 else c.reports end,
             moderation = coalesce(${options.moderation ? JSON.stringify(options.moderation) : null}::jsonb, c.moderation),
             reviewed_at = case when ${options.reviewer ?? null}::uuid is null then c.reviewed_at else now() end,
             reviewed_by = coalesce(${options.reviewer ?? null}::uuid, c.reviewed_by)
        from old
       where c.id = old.id
      returning c.post_id, c.user_id, c.parent_id, old.status as was
    ), bump as (
      update ${savedFlags} p
         set comments = greatest(p.comments
           + case when ${to} = 'published' then 1 else 0 end
           - case when upd.was = 'published' then 1 else 0 end, 0)
        from upd
       where p.id = upd.post_id and (upd.was = 'published') <> (${to} = 'published')
      returning p.comments
    )
    -- Without a bump this reads the count as it was, which is still right.
    select post_id, user_id, parent_id, was,
           coalesce((select comments from bump), (select comments from ${savedFlags} where ${savedFlags.id} = upd.post_id)) as comments
      from upd
  `);
  const [row] = rowsOf<Moved>(result);
  return row ? { ...row, comments: Number(row.comments ?? 0) } : null;
}

/**
 * Takes a comment down. Its author deletes it (the text goes too); the post's author or an admin
 * removes it (kept, for the record). Replies under it stay, under a placeholder.
 */
export async function deleteComment(id: string): Promise<{ success: true; count: number } | Fail> {
  if (!uuid.safeParse(id).success) return fail('That comment doesn’t exist.');
  const user = await commenter();
  if (!user) return fail('Sign in first.');
  const [comment] = await db
    .select({ userId: postComments.userId, postId: postComments.postId, postAuthorId: savedFlags.userId })
    .from(postComments)
    .innerJoin(savedFlags, eq(savedFlags.id, postComments.postId))
    .where(eq(postComments.id, id))
    .limit(1);
  if (!comment) return fail('That comment doesn’t exist.');

  const own = comment.userId === user.id;
  if (!own && comment.postAuthorId !== user.id && !user.isAdmin) return fail('You can’t delete that comment.');
  const moved = own
    ? await moveStatus(id, ['published', 'held'], 'deleted', { clearBody: true })
    : await moveStatus(id, ['published', 'held'], 'removed', { reviewer: user.id });
  if (!moved) return fail('That comment is already gone.');
  if (moved.was === 'published') after(() => withdrawNotifications(moved));
  return { success: true, count: moved.comments };
}

/** Unread notifications about a comment that's gone, unless the person has another one up there. */
async function withdrawNotifications(comment: { post_id: string; user_id: string }) {
  const [other] = await db
    .select({ id: postComments.id })
    .from(postComments)
    .where(and(eq(postComments.postId, comment.post_id), eq(postComments.userId, comment.user_id), eq(postComments.status, 'published')))
    .limit(1);
  if (other) return;
  await db
    .delete(notifications)
    .where(
      and(
        eq(notifications.actorId, comment.user_id),
        eq(notifications.postId, comment.post_id),
        inArray(notifications.type, ['comment', 'reply']),
        sql`${notifications.readAt} is null`,
      ),
    );
}

// ───────────────────────── Reporting ─────────────────────────

const REPORT_REASONS = ['harassment', 'hate', 'spam', 'sexual', 'other'] as const;
export type CommentReportReason = (typeof REPORT_REASONS)[number];

/** Reports someone else's comment. Enough reports hold it until an admin looks. */
export async function reportComment(id: string, reason: CommentReportReason): Promise<{ success: true; hidden: boolean } | Fail> {
  if (!uuid.safeParse(id).success || !REPORT_REASONS.includes(reason)) return fail('That report couldn’t be sent.');
  const user = await commenter();
  if (!user) return fail('Sign in to report comments.');
  if (user.banned || user.isAnonymous) return fail('Create an account to report comments.');
  if (!(await allowAuthAttempt('comment-report', user.id, 30))) return fail('You’ve reported a lot just now. Try again later.');

  const result = await db.execute<{ status: CommentStatus }>(sql`
    with ins as (
      insert into vexilo_comment_report (user_id, comment_id, reason)
      select ${user.id}, id, ${reason} from ${postComments}
       where id = ${id} and status = 'published' and user_id <> ${user.id}
      on conflict do nothing
      returning comment_id
    ), upd as (
      update ${postComments} c
         set reports = c.reports + 1,
             status = case when c.reports + 1 >= ${REPORTS_TO_HOLD} and c.reviewed_at is null then 'held' else c.status end
        from ins
       where c.id = ins.comment_id
      returning c.post_id, c.status
    ), bump as (
      update ${savedFlags} p set comments = greatest(p.comments - 1, 0)
        from upd where p.id = upd.post_id and upd.status = 'held'
      returning p.id
    )
    select status from upd
  `);
  const [row] = rowsOf<{ status: CommentStatus }>(result);
  // Nothing changed: already reported by them, their own, or no longer up. Same answer either way.
  return { success: true, hidden: row?.status === 'held' };
}

// ───────────────────────── Admin ─────────────────────────

export type QueueView = 'held' | 'reported' | 'rejected';

export type QueueComment = {
  id: string;
  body: string;
  status: CommentStatus;
  createdAt: Date;
  reports: number;
  reasons: string[];
  moderation: CommentModeration | null;
  author: { id: string; username: string; image: string | null };
  post: { name: string; image: string; path: string };
  replyingTo: string | null;
};

async function admin() {
  const session = await getServerAuthSession();
  return session?.user?.isAdmin ? session.user.id : null;
}

/** Comments for an admin to look at: held ones, reported ones still up, and recent rejections. */
export async function listCommentQueue(view: QueueView): Promise<QueueComment[]> {
  if (!(await admin())) return [];
  const where =
    view === 'held'
      ? eq(postComments.status, 'held')
      : view === 'reported'
        ? and(eq(postComments.status, 'published'), gt(postComments.reports, 0))
        : eq(postComments.status, 'rejected');
  const rows = await db
    .select({
      id: postComments.id,
      body: postComments.body,
      status: postComments.status,
      createdAt: postComments.createdAt,
      reports: postComments.reports,
      reasons: sql<string[]>`coalesce((select array_agg(distinct r.reason) from vexilo_comment_report r where r.comment_id = ${postComments.id}), '{}')`,
      moderation: postComments.moderation,
      authorId: users.id,
      authorName: users.name,
      authorImage: users.image,
      postName: savedFlags.name,
      postImage: savedFlags.image,
      postSlug: savedFlags.slug,
      postAuthor: sql<string>`(select name from ${users} u2 where u2.id = ${savedFlags.userId})`,
      replyingTo: sql<string | null>`(select body from ${postComments} p2 where p2.id = ${postComments.parentId})`,
    })
    .from(postComments)
    .innerJoin(users, eq(users.id, postComments.userId))
    .innerJoin(savedFlags, eq(savedFlags.id, postComments.postId))
    .where(where)
    .orderBy(view === 'reported' ? desc(postComments.reports) : desc(postComments.createdAt), desc(postComments.createdAt))
    .limit(100);
  return rows.map((row) => ({
    id: row.id,
    body: row.body,
    status: row.status,
    createdAt: row.createdAt,
    reports: row.reports,
    reasons: row.reasons,
    moderation: row.moderation,
    author: { id: row.authorId, username: row.authorName, image: row.authorImage },
    post: { name: row.postName, image: row.postImage, path: row.postSlug ? postPath(row.postAuthor, row.postSlug) : '#' },
    replyingTo: row.replyingTo,
  }));
}

/** Puts a comment up (or keeps it up, clearing its reports). */
export async function approveComment(id: string): Promise<{ success: true } | Fail> {
  const reviewer = await admin();
  if (!reviewer) return fail('Admins only.');
  if (!uuid.safeParse(id).success) return fail('That comment doesn’t exist.');
  return (await approve(id, reviewer)) ? { success: true } : fail('That comment can’t be put back.');
}

/** Takes a comment down for good, from the queue. */
export async function removeComment(id: string): Promise<{ success: true } | Fail> {
  const reviewer = await admin();
  if (!reviewer) return fail('Admins only.');
  if (!uuid.safeParse(id).success) return fail('That comment doesn’t exist.');
  return (await remove(id, reviewer)) ? { success: true } : fail('That comment is already gone.');
}

/** Approves or removes several comments at once, such as everything a held account posted. */
export async function reviewComments(ids: string[], action: 'approve' | 'remove'): Promise<{ success: true; done: string[] } | Fail> {
  const reviewer = await admin();
  if (!reviewer) return fail('Admins only.');
  const parsed = z.array(uuid).max(100).safeParse(ids);
  if (!parsed.success) return fail('Those comments couldn’t be found.');
  const done = await Promise.all(parsed.data.map(async (id) => ((await (action === 'approve' ? approve : remove)(id, reviewer)) ? id : null)));
  return { success: true, done: done.filter((id): id is string => id !== null) };
}

async function approve(id: string, reviewer: string): Promise<boolean> {
  const moved = await moveStatus(id, ['held', 'rejected', 'removed', 'published'], 'published', { reviewer, clearReports: true });
  if (!moved) return false;
  if (moved.was !== 'published') {
    const [context] = await db
      .select({
        postAuthorId: savedFlags.userId,
        replyToUserId: sql<string | null>`(select user_id from ${postComments} p where p.id = ${moved.parent_id}::uuid)`,
      })
      .from(savedFlags)
      .where(eq(savedFlags.id, moved.post_id));
    if (context) await notifyPublished({ postId: moved.post_id, userId: moved.user_id, postAuthorId: context.postAuthorId, replyToUserId: context.replyToUserId });
  }
  return true;
}

async function remove(id: string, reviewer: string): Promise<boolean> {
  const moved = await moveStatus(id, ['held', 'published', 'rejected'], 'removed', { reviewer, clearReports: true });
  if (!moved) return false;
  if (moved.was === 'published') await withdrawNotifications(moved);
  return true;
}

/** drizzle's neon-http and node-postgres drivers return execute() results differently. */
function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  return ((result as { rows?: T[] }).rows ?? []) as T[];
}
