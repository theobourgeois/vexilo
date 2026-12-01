import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { postComments, users } from '@/db/schema';

/*
 * Reading comments on a post. Like ./posts, these trust the viewer they're given; pages and server
 * actions pass the signed-in user's.
 */

export type CommentAuthor = { id: string; username: string; image: string | null };

export type CommentView = {
  id: string;
  parentId: string | null;
  /** Empty for a comment that's gone but still has replies under it. */
  body: string;
  /** `held` is only ever shown to its author; `gone` is a removed or deleted comment with replies. */
  status: 'published' | 'held' | 'gone';
  createdAt: Date;
  author: CommentAuthor | null;
  /** The post's author wrote it. */
  byPostAuthor: boolean;
  mine: boolean;
  /** The viewer can take it down: it's theirs, it's on their post, or they're an admin. */
  canDelete: boolean;
  replies: CommentView[];
  /** Client only: sent and shown, not confirmed yet. */
  pending?: boolean;
  /** Client only: being deleted; hidden unless the server says no. */
  removing?: boolean;
};

export type Viewer = { id: string; isAdmin: boolean } | null;

/** Enough for any real thread; past this the oldest are left off. */
const MAX_COMMENTS = 500;

/**
 * A post's comments as the viewer sees them: newest thread first, replies oldest first under it.
 * Held comments show only to whoever wrote them. A removed or deleted comment that has replies
 * stays as a placeholder so the replies keep their place.
 */
export async function listComments(post: { id: string; authorId: string }, viewer: Viewer): Promise<CommentView[]> {
  const visible = or(
    eq(postComments.status, 'published'),
    viewer ? and(eq(postComments.status, 'held'), eq(postComments.userId, viewer.id)) : undefined,
    and(
      inArray(postComments.status, ['removed', 'deleted']),
      sql`exists (select 1 from ${postComments} r where r.parent_id = ${postComments.id} and r.status = 'published')`,
    ),
  );
  const rows = await db
    .select({
      id: postComments.id,
      parentId: postComments.parentId,
      body: postComments.body,
      status: postComments.status,
      createdAt: postComments.createdAt,
      userId: postComments.userId,
      username: users.name,
      image: users.image,
    })
    .from(postComments)
    .innerJoin(users, eq(users.id, postComments.userId))
    .where(and(eq(postComments.postId, post.id), visible))
    .orderBy(asc(postComments.createdAt))
    .limit(MAX_COMMENTS);

  const ownsPost = viewer?.id === post.authorId;
  const views = rows.map((row): CommentView => {
    const gone = row.status === 'removed' || row.status === 'deleted';
    const mine = viewer?.id === row.userId;
    return {
      id: row.id,
      parentId: row.parentId,
      body: gone ? '' : row.body,
      status: gone ? 'gone' : row.status === 'held' ? 'held' : 'published',
      createdAt: row.createdAt,
      author: gone ? null : { id: row.userId, username: row.username, image: row.image },
      byPostAuthor: !gone && row.userId === post.authorId,
      mine: !gone && mine,
      canDelete: !gone && (mine || ownsPost || Boolean(viewer?.isAdmin)),
      replies: [],
    };
  });

  const threads = new Map<string, CommentView>();
  for (const view of views) if (!view.parentId) threads.set(view.id, view);
  for (const view of views) {
    if (view.parentId) threads.get(view.parentId)?.replies.push(view);
  }
  // A placeholder whose replies were all hidden from this viewer has nothing to hold up.
  return [...threads.values()].filter((thread) => thread.status !== 'gone' || thread.replies.length > 0).reverse();
}
