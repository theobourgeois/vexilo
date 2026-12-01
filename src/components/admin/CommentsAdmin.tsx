'use client';

import Link from 'next/link';
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { approveComment, listCommentQueue, removeComment, reviewComments, type QueueComment, type QueueView } from '@/actions/comments';
import UserAvatar from '@/components/community/UserAvatar';
import FlagImage from '@/components/FlagImage';
import { Check, Loader2, Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { PUBLISH_BELOW, REJECT_AT } from '@/lib/moderation/decide';
import { holdNote } from '@/lib/moderation/pattern';
import { profilePath } from '@/lib/post-slug';
import { cn } from '@/lib/utils';

const VIEWS: { value: QueueView; label: string; empty: string }[] = [
  { value: 'held', label: 'Held', empty: 'Nothing is waiting for review.' },
  { value: 'reported', label: 'Reported', empty: 'No published comment has been reported.' },
  { value: 'rejected', label: 'Turned down', empty: 'Nothing has been turned down.' },
];

const SCORE_LABELS = { toxic: 'Toxic', spam: 'Spam', sexual: 'Sexual' } as const;

const BASIC_NOTES = {
  link: 'Turned down before Jev: it had a link or email address.',
  slur: 'Turned down before Jev: it had a slur.',
  repeated: 'Turned down before Jev: keyboard mashing.',
} as const;

type Action = 'approve' | 'remove';

/** The queue's comments by who wrote them, keeping the queue's order (each account where its first comment is). */
function byAccount(comments: QueueComment[]): QueueComment[][] {
  const groups = new Map<string, QueueComment[]>();
  for (const comment of comments) {
    const group = groups.get(comment.author.id);
    if (group) group.push(comment);
    else groups.set(comment.author.id, [comment]);
  }
  return [...groups.values()];
}

/**
 * Comment moderation: comments Jev wasn't sure about, comments people
 * reported, and what Jev turned down, to catch mistakes.
 */
export function CommentsAdmin() {
  const [view, setView] = React.useState<QueueView>('held');
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['commentQueue', view], queryFn: () => listCommentQueue(view) });

  function drop(ids: string[]) {
    queryClient.setQueryData<QueueComment[]>(['commentQueue', view], (list) => list?.filter((row) => !ids.includes(row.id)));
    void queryClient.invalidateQueries({ queryKey: ['adminCounts'] });
  }

  async function act(comment: QueueComment, action: Action) {
    const result = action === 'approve' ? await approveComment(comment.id) : await removeComment(comment.id);
    if (!result.success) return void toast.error(result.message);
    toast.success(action === 'approve' ? 'Published' : 'Removed');
    drop([comment.id]);
  }

  async function actAll(comments: QueueComment[], action: Action) {
    const result = await reviewComments(
      comments.map((comment) => comment.id),
      action,
    );
    if (!result.success) return void toast.error(result.message);
    const verb = action === 'approve' ? 'Published' : 'Removed';
    toast.success(`${verb} ${result.done.length} ${result.done.length === 1 ? 'comment' : 'comments'}`);
    drop(result.done);
  }

  const empty = VIEWS.find((option) => option.value === view)!.empty;
  return (
    <div className='space-y-4'>
      <div className='flex flex-col justify-between gap-3 sm:flex-row sm:items-end'>
        <div>
          <h2 className='text-[22px] font-semibold tracking-[-0.03em]'>Comments</h2>
          <p className='mt-0.5 text-[13px] text-muted-foreground'>
            Jev publishes comments it scores {PUBLISH_BELOW} or less on every question and turns down any scoring {REJECT_AT} or more. The rest wait
            here, along with everything from accounts that comment on many posts at once or keep getting turned down.
          </p>
        </div>
        <Segmented value={view} options={VIEWS} onChange={setView} aria-label='Which comments' />
      </div>

      <Card className='gap-0 py-2'>
        <CardContent className='px-2'>
          {isLoading && <p className='p-4 text-sm text-muted-foreground'>Loading...</p>}
          {!isLoading && !data?.length && <p className='p-4 text-sm text-muted-foreground'>{empty}</p>}
          <ul className='divide-y divide-line'>
            {view === 'held'
              ? byAccount(data ?? []).map((group) =>
                  group.length > 1 ? (
                    <AccountGroup key={group[0].author.id} comments={group} onAct={act} onActAll={actAll} />
                  ) : (
                    <QueueRow key={group[0].id} comment={group[0]} view={view} onAct={act} />
                  ),
                )
              : data?.map((comment) => <QueueRow key={comment.id} comment={comment} view={view} onAct={act} />)}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

/** Several held comments from one account, with one button for all of them. */
function AccountGroup({
  comments,
  onAct,
  onActAll,
}: {
  comments: QueueComment[];
  onAct: (comment: QueueComment, action: Action) => Promise<void>;
  onActAll: (comments: QueueComment[], action: Action) => Promise<void>;
}) {
  const [busy, setBusy] = React.useState<Action | null>(null);
  const run = async (action: Action) => {
    setBusy(action);
    try {
      await onActAll(comments, action);
    } finally {
      setBusy(null);
    }
  };
  const { author } = comments[0];
  return (
    <li className='py-2'>
      <div className='flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2'>
        <Link href={profilePath(author.username)} className='flex items-center gap-1.5 text-[13.5px] font-semibold hover:underline'>
          <UserAvatar username={author.username} image={author.image} className='size-5 text-[10px]' />
          {author.username}
        </Link>
        <span className='text-[13px] text-muted-foreground'>{comments.length} held</span>
        <span className='flex-1' />
        <Button variant='neutral' size='sm' onClick={() => run('approve')} disabled={busy !== null}>
          {busy === 'approve' ? <Loader2 className='animate-spin' /> : <Check />}
          Publish all
        </Button>
        <Button variant='neutral' size='sm' onClick={() => run('remove')} disabled={busy !== null}>
          {busy === 'remove' ? <Loader2 className='animate-spin' /> : <Trash2 />}
          Remove all
        </Button>
      </div>
      <ul className='divide-y divide-line'>
        {comments.map((comment) => (
          <QueueRow key={comment.id} comment={comment} view='held' onAct={onAct} grouped />
        ))}
      </ul>
    </li>
  );
}

function QueueRow({
  comment,
  view,
  onAct,
  grouped = false,
}: {
  comment: QueueComment;
  view: QueueView;
  onAct: (comment: QueueComment, action: Action) => Promise<void>;
  /** Under an AccountGroup, which already says who wrote it. */
  grouped?: boolean;
}) {
  const [busy, setBusy] = React.useState<Action | null>(null);
  const run = async (action: Action) => {
    setBusy(action);
    try {
      await onAct(comment, action);
    } finally {
      setBusy(null);
    }
  };
  const moderation = comment.moderation;

  return (
    <li className='flex flex-col gap-3 px-3 py-4 sm:flex-row sm:items-start'>
      <div className='min-w-0 flex-1'>
        <div className='flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]'>
          {!grouped && (
            <>
              <Link href={profilePath(comment.author.username)} className='flex items-center gap-1.5 font-semibold hover:underline'>
                <UserAvatar username={comment.author.username} image={comment.author.image} className='size-5 text-[10px]' />
                {comment.author.username}
              </Link>
              <span className='text-muted-foreground'>on</span>
            </>
          )}
          <Link href={`${comment.post.path}#comments`} className='flex min-w-0 items-center gap-1.5 hover:underline'>
            <FlagImage src={comment.post.image} alt='' maxHeight={16} fixed />
            <span className='truncate'>{comment.post.name}</span>
          </Link>
          <span className='text-muted-foreground'>
            · {new Date(comment.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </span>
        </div>
        {comment.replyingTo && (
          <p className='mt-2 truncate border-l-2 border-line pl-2.5 text-[12.5px] text-muted-foreground'>Replying to: {comment.replyingTo}</p>
        )}
        <p className='mt-1.5 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed'>{comment.body}</p>
        <div className='mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground'>
          {moderation?.source === 'jev' &&
            (Object.keys(SCORE_LABELS) as (keyof typeof SCORE_LABELS)[]).map((key) => (
              <span key={key} className={cn('tabular-nums', moderation.flagged.includes(key) && 'font-semibold text-foreground')}>
                {SCORE_LABELS[key]} {moderation.scores[key].toFixed(2)}
              </span>
            ))}
          {moderation?.source === 'unavailable' && (
            <span>{moderation.pattern ? 'Jev couldn’t be reached.' : 'Jev couldn’t be reached, so it went up unchecked.'}</span>
          )}
          {moderation?.source === 'basic' && <span>{BASIC_NOTES[moderation.reason]}</span>}
          {moderation?.pattern && <span className='font-semibold text-foreground'>{holdNote(moderation.pattern)}</span>}
          {comment.reports > 0 && (
            <span className='font-semibold text-foreground'>
              {comment.reports} {comment.reports === 1 ? 'report' : 'reports'}
              {comment.reasons.length > 0 && `: ${comment.reasons.join(', ')}`}
            </span>
          )}
        </div>
      </div>
      <div className='flex shrink-0 gap-2'>
        <Button variant='neutral' size='sm' onClick={() => run('approve')} disabled={busy !== null}>
          {busy === 'approve' ? <Loader2 className='animate-spin' /> : <Check />}
          {view === 'reported' ? 'Keep' : 'Publish'}
        </Button>
        <Button variant='neutral' size='sm' onClick={() => run('remove')} disabled={busy !== null}>
          {busy === 'remove' ? <Loader2 className='animate-spin' /> : <Trash2 />}
          Remove
        </Button>
      </div>
    </li>
  );
}
