'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import React from 'react';
import { toast } from 'sonner';
import { addComment, deleteComment, reportComment, type CommentReportReason } from '@/actions/comments';
import { MoreHorizontal, Send } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import type { CommentView } from '@/lib/comments';
import { COMMENT_MAX_CHARS } from '@/lib/moderation/limits';
import { profilePath } from '@/lib/post-slug';
import { openSignIn } from '@/lib/sign-in';
import { cn } from '@/lib/utils';
import UserAvatar from './UserAvatar';

const THREADS_PER_PAGE = 20;

const HELD_NOTE = 'Waiting for review. Only you can see it until it’s approved.';

const REPORT_REASONS: { value: CommentReportReason; label: string }[] = [
  { value: 'harassment', label: 'Harassment' },
  { value: 'hate', label: 'Hate' },
  { value: 'spam', label: 'Spam' },
  { value: 'sexual', label: 'Sexual or graphic' },
  { value: 'other', label: 'Something else' },
];

function ago(date: Date) {
  const seconds = Math.max(1, Math.round((Date.now() - new Date(date).getTime()) / 1000));
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)}d`;
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** `draft` brings back what was typed when a reply couldn't be posted. */
type ReplyTarget = { threadId: string; commentId: string; username: string; draft?: string };

let pendingIds = 0;

/** Applies `change` to the comment with this id, wherever it is. */
function updateComment(list: CommentView[], id: string, change: (comment: CommentView) => CommentView): CommentView[] {
  return list.map((thread) =>
    thread.id === id ? change(thread) : { ...thread, replies: thread.replies.map((reply) => (reply.id === id ? change(reply) : reply)) },
  );
}

/** The list without this comment. A thread that still has replies stays, as a placeholder. */
function withoutComment(list: CommentView[], id: string): CommentView[] {
  return list.flatMap((thread) => {
    if (thread.id === id) {
      return thread.replies.length ? [{ ...thread, status: 'gone' as const, body: '', author: null, canDelete: false, mine: false, removing: false }] : [];
    }
    const replies = thread.replies.filter((reply) => reply.id !== id);
    return thread.status === 'gone' && !replies.length ? [] : [{ ...thread, replies }];
  });
}

/**
 * Comments under a post: a box to write one, then the threads, newest first. Posting and deleting
 * show straight away and are undone if the server says no.
 */
export default function PostComments({
  postId,
  postAuthorId,
  initial,
  initialCount,
}: {
  postId: string;
  postAuthorId: string;
  initial: CommentView[];
  initialCount: number;
}) {
  const { data: session, status } = useSession();
  const [threads, setThreads] = React.useState(initial);
  const [count, setCount] = React.useState(initialCount);
  const [shown, setShown] = React.useState(THREADS_PER_PAGE);
  const [replying, setReplying] = React.useState<ReplyTarget | null>(null);
  const [deleting, setDeleting] = React.useState<CommentView | null>(null);

  async function post(body: string, replyTo: ReplyTarget | null): Promise<boolean> {
    const me = session?.user;
    if (!me) return false;
    const tempId = `pending-${++pendingIds}`;
    const optimistic: CommentView = {
      id: tempId,
      parentId: replyTo?.threadId ?? null,
      body: body.trim(),
      status: 'published',
      createdAt: new Date(),
      author: { id: me.id, username: me.name ?? '', image: me.image ?? null },
      byPostAuthor: me.id === postAuthorId,
      mine: true,
      canDelete: false,
      replies: [],
      pending: true,
    };
    if (replyTo) {
      setThreads((list) => list.map((thread) => (thread.id === replyTo.threadId ? { ...thread, replies: [...thread.replies, optimistic] } : thread)));
      setReplying(null);
    } else {
      setThreads((list) => [optimistic, ...list]);
    }

    const result = await addComment({ postId, body, replyTo: replyTo?.commentId ?? null }).catch(() => null);
    if (!result?.success) {
      setThreads((list) => withoutComment(list, tempId));
      toast.error(result?.message ?? 'That comment couldn’t be posted. Try again.');
      // A reply's box closed when it was sent; open it again with the text in it.
      if (replyTo) setReplying((current) => current ?? { ...replyTo, draft: body });
      return false;
    }
    setThreads((list) => updateComment(list, tempId, (comment) => ({ ...result.comment, replies: comment.replies })));
    setCount(result.count);
    if (result.comment.status === 'held') toast('Your comment is waiting for review. It shows to others once it’s approved.');
    return true;
  }

  async function confirmDelete() {
    if (!deleting) return;
    const { id, status: was } = deleting;
    setDeleting(null);
    setThreads((list) => updateComment(list, id, (comment) => ({ ...comment, removing: true })));
    if (was === 'published') setCount((n) => Math.max(0, n - 1));

    const result = await deleteComment(id).catch(() => null);
    if (!result?.success) {
      setThreads((list) => updateComment(list, id, (comment) => ({ ...comment, removing: false })));
      if (was === 'published') setCount((n) => n + 1);
      toast.error(result?.message ?? 'That comment couldn’t be deleted. Try again.');
      return;
    }
    setThreads((list) => withoutComment(list, id));
    setCount(result.count);
  }

  async function report(comment: CommentView, reason: CommentReportReason) {
    const result = await reportComment(comment.id, reason).catch(() => null);
    if (!result?.success) return void toast.error(result?.message ?? 'That report couldn’t be sent. Try again.');
    toast.success('Reported. An admin will look at it.');
    if (result.hidden) {
      setThreads((list) => withoutComment(list, comment.id));
      setCount((n) => Math.max(0, n - 1));
    }
  }

  const signedIn = Boolean(session?.user);
  // Comments being deleted are hidden; a thread being deleted stays as a placeholder if it has replies.
  const visible = threads.flatMap((thread) => {
    const replies = thread.replies.filter((reply) => !reply.removing);
    if (thread.removing && !replies.length) return [];
    return [{ ...thread, replies }];
  });
  const itemProps = {
    signedIn,
    onReply: (target: ReplyTarget) => setReplying(target),
    onDelete: setDeleting,
    onReport: report,
  };

  return (
    <section id='comments' className='scroll-mt-24'>
      <div className='mb-4 mt-12 flex items-center gap-2.5'>
        <h2 className='text-[17px] font-semibold tracking-[-0.02em]'>Comments</h2>
        {count > 0 && <span className='tabular-nums text-[13px] text-muted-foreground'>{count.toLocaleString()}</span>}
      </div>

      <div className='max-w-[720px]'>
        {signedIn ? (
          <Composer
            avatar={{ username: session?.user?.name ?? '?', image: session?.user?.image ?? null }}
            placeholder='Add a comment'
            onSubmit={(body) => post(body, null)}
          />
        ) : (
          <div className='vx-tile flex flex-wrap items-center justify-between gap-3 px-4 py-3.5'>
            <p className='text-[14px] text-subtle'>Sign in to comment on this flag.</p>
            <Button size='sm' onClick={() => void openSignIn()} disabled={status === 'loading'}>
              Sign in
            </Button>
          </div>
        )}

        {visible.length === 0 ? (
          <p className='mt-6 text-[14px] text-muted-foreground'>No comments yet.</p>
        ) : (
          <ol className='mt-6 space-y-5'>
            {visible.slice(0, shown).map((thread) => (
              <li key={thread.id}>
                <CommentItem comment={thread} threadId={thread.id} {...itemProps} />
                {(thread.replies.length > 0 || replying?.threadId === thread.id) && (
                  <ol className='ml-[15px] mt-3 space-y-4 border-l-2 border-line pl-[23px]'>
                    {thread.replies.map((reply) => (
                      <li key={reply.id}>
                        <CommentItem comment={reply} threadId={thread.id} small {...itemProps} />
                      </li>
                    ))}
                    {replying?.threadId === thread.id && signedIn && (
                      <li>
                        <Composer
                          key={replying.commentId}
                          avatar={{ username: session?.user?.name ?? '?', image: session?.user?.image ?? null }}
                          placeholder={`Reply to @${replying.username}`}
                          initial={replying.draft ?? (replying.commentId !== thread.id ? `@${replying.username} ` : '')}
                          autoFocus
                          small
                          onCancel={() => setReplying(null)}
                          onSubmit={(body) => post(body, replying)}
                        />
                      </li>
                    )}
                  </ol>
                )}
              </li>
            ))}
          </ol>
        )}
        {visible.length > shown && (
          <Button variant='neutral' size='sm' className='mt-6' onClick={() => setShown((n) => n + THREADS_PER_PAGE)}>
            Show more comments
          </Button>
        )}
      </div>

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className='max-w-sm'>
          <DialogTitle>Delete this comment?</DialogTitle>
          <DialogDescription>{deleting?.mine ? 'It’s removed for everyone. Replies to it stay.' : 'It’s removed from your post. Replies to it stay.'}</DialogDescription>
          <div className='mt-2 flex justify-end gap-2'>
            <Button variant='neutral' onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant='danger' onClick={confirmDelete}>
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Composer({
  avatar,
  placeholder,
  initial = '',
  autoFocus,
  small,
  onSubmit,
  onCancel,
}: {
  avatar: { username: string; image: string | null };
  placeholder: string;
  initial?: string;
  autoFocus?: boolean;
  small?: boolean;
  onSubmit: (body: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [body, setBody] = React.useState(initial);
  const [focused, setFocused] = React.useState(Boolean(autoFocus));
  const ref = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (!autoFocus || !ref.current) return;
    ref.current.focus();
    ref.current.setSelectionRange(ref.current.value.length, ref.current.value.length);
  }, [autoFocus]);

  const over = body.length > COMMENT_MAX_CHARS;
  const empty = !body.trim();

  // The comment shows in the list as soon as it's sent, so the box empties straight away. If it
  // isn't posted the text comes back, unless something new has been typed since.
  async function submit() {
    if (empty || over) return;
    const text = body;
    setBody('');
    setFocused(false);
    ref.current?.blur();
    if (!(await onSubmit(text))) {
      setBody((current) => (current.trim() ? current : text));
      setFocused(true);
    }
  }

  const open = focused || !empty;
  return (
    <div className='flex gap-3'>
      <UserAvatar username={avatar.username} image={avatar.image} className={cn('mt-1 shrink-0', small ? 'size-7 text-xs' : 'size-8 text-sm')} />
      <div className='min-w-0 flex-1'>
        <Textarea
          ref={ref}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onFocus={() => setFocused(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void submit();
            }
            if (event.key === 'Escape' && onCancel) onCancel();
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          rows={open ? 3 : 1}
          className={cn('resize-none transition-[min-height]', open ? 'min-h-[88px]' : 'min-h-[44px]')}
        />
        {open && (
          <div className='mt-2 flex items-center justify-end gap-2'>
            {body.length > COMMENT_MAX_CHARS * 0.8 && (
              <span className={cn('mr-auto tabular-nums text-[12px]', over ? 'text-bad' : 'text-muted-foreground')}>
                {body.length.toLocaleString()} / {COMMENT_MAX_CHARS.toLocaleString()}
              </span>
            )}
            <Button
              variant='ghost'
              size='sm'
              onClick={() => {
                setBody(initial);
                setFocused(false);
                onCancel?.();
              }}
            >
              Cancel
            </Button>
            <Button size='sm' onClick={submit} disabled={empty || over}>
              <Send />
              {small ? 'Reply' : 'Comment'}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function CommentItem({
  comment,
  threadId,
  small,
  signedIn,
  onReply,
  onDelete,
  onReport,
}: {
  comment: CommentView;
  threadId: string;
  small?: boolean;
  signedIn: boolean;
  onReply: (target: ReplyTarget) => void;
  onDelete: (comment: CommentView) => void;
  onReport: (comment: CommentView, reason: CommentReportReason) => void;
}) {
  if (comment.status === 'gone' || comment.removing || !comment.author) {
    return <p className='py-1.5 text-[13.5px] italic text-muted-foreground'>This comment was removed.</p>;
  }
  const author = comment.author;
  const live = comment.status === 'published' && !comment.pending;
  const canReport = signedIn && !comment.mine && live;
  const canReply = signedIn && live;

  return (
    <article id={`comment-${comment.id}`} className='group/comment flex scroll-mt-24 gap-3'>
      <Link href={profilePath(author.username)} className='mt-0.5 shrink-0'>
        <UserAvatar username={author.username} image={author.image} className={small ? 'size-7 text-xs' : 'size-8 text-sm'} />
      </Link>
      <div className='min-w-0 flex-1'>
        <div className='flex min-w-0 items-center gap-2 text-[13px]'>
          <Link href={profilePath(author.username)} className='truncate font-semibold hover:underline'>
            {author.username}
          </Link>
          {comment.byPostAuthor && (
            <span className='shrink-0 rounded-full bg-main-soft px-2 py-px text-[11px] font-medium text-main'>Author</span>
          )}
          {comment.pending ? (
            <span className='shrink-0 text-[12px] text-muted-foreground'>Posting…</span>
          ) : (
            <time dateTime={new Date(comment.createdAt).toISOString()} suppressHydrationWarning className='shrink-0 text-[12px] text-muted-foreground'>
              {ago(comment.createdAt)}
            </time>
          )}
        </div>
        <p className={cn('mt-0.5 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed', (comment.status === 'held' || comment.pending) && 'text-subtle')}>{comment.body}</p>
        {comment.status === 'held' && !comment.canDelete && (
          <p className='mt-1 text-[12.5px] text-muted-foreground'>{HELD_NOTE}</p>
        )}
        {(canReply || comment.canDelete || canReport) && (
          <div className={cn('flex items-center', comment.status === 'held' ? 'mt-0.5 gap-1' : '-ml-2 mt-0.5 gap-0.5')}>
            {comment.status === 'held' && <p className='text-[12.5px] text-muted-foreground'>{HELD_NOTE}</p>}
            {canReply && (
              <Button
                variant='ghost'
                size='sm'
                className='h-7 px-2 text-[12.5px]'
                onClick={() => onReply({ threadId, commentId: comment.id, username: author.username })}
              >
                Reply
              </Button>
            )}
            {(comment.canDelete || canReport) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label='More'
                    className='size-7 opacity-100 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover/comment:opacity-100 sm:data-[state=open]:opacity-100'
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='start' className='w-48'>
                  {canReport && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>Report</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {REPORT_REASONS.map((reason) => (
                          <DropdownMenuItem key={reason.value} onClick={() => onReport(comment, reason.value)}>
                            {reason.label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  {comment.canDelete && (
                    <DropdownMenuItem className='text-bad focus:text-bad' onClick={() => onDelete(comment)}>
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
