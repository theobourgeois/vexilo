'use client';

import Link from 'next/link';
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { approveComment, listCommentQueue, removeComment, type QueueComment, type QueueView } from '@/actions/comments';
import UserAvatar from '@/components/community/UserAvatar';
import FlagImage from '@/components/FlagImage';
import { Check, Loader2, Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { PUBLISH_BELOW, REJECT_AT } from '@/lib/moderation/decide';
import { profilePath } from '@/lib/post-slug';
import { cn } from '@/lib/utils';

const VIEWS: { value: QueueView; label: string; empty: string }[] = [
  { value: 'held', label: 'Held', empty: 'Nothing is waiting for review.' },
  { value: 'reported', label: 'Reported', empty: 'No published comment has been reported.' },
  { value: 'rejected', label: 'Turned down', empty: 'Jev hasn’t turned any comment down.' },
];

const SCORE_LABELS = { toxic: 'Toxic', spam: 'Spam', sexual: 'Sexual' } as const;

/**
 * Comment moderation: comments Jev wasn't sure about, comments people
 * reported, and what Jev turned down, to catch mistakes.
 */
export function CommentsAdmin() {
  const [view, setView] = React.useState<QueueView>('held');
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['commentQueue', view], queryFn: () => listCommentQueue(view) });

  async function act(comment: QueueComment, action: 'approve' | 'remove') {
    const result = action === 'approve' ? await approveComment(comment.id) : await removeComment(comment.id);
    if (!result.success) return void toast.error(result.message);
    toast.success(action === 'approve' ? 'Published' : 'Removed');
    queryClient.setQueryData<QueueComment[]>(['commentQueue', view], (list) => list?.filter((row) => row.id !== comment.id));
    void queryClient.invalidateQueries({ queryKey: ['adminCounts'] });
  }

  const empty = VIEWS.find((option) => option.value === view)!.empty;
  return (
    <div className='space-y-4'>
      <div className='flex flex-col justify-between gap-3 sm:flex-row sm:items-end'>
        <div>
          <h2 className='text-[22px] font-semibold tracking-[-0.03em]'>Comments</h2>
          <p className='mt-0.5 text-[13px] text-muted-foreground'>
            Jev publishes comments it scores {PUBLISH_BELOW} or less on every question and turns down any scoring {REJECT_AT} or more. The rest wait here.
          </p>
        </div>
        <Segmented value={view} options={VIEWS} onChange={setView} aria-label='Which comments' />
      </div>

      <Card className='gap-0 py-2'>
        <CardContent className='px-2'>
          {isLoading && <p className='p-4 text-sm text-muted-foreground'>Loading...</p>}
          {!isLoading && !data?.length && <p className='p-4 text-sm text-muted-foreground'>{empty}</p>}
          <ul className='divide-y divide-line'>
            {data?.map((comment) => (
              <QueueRow key={comment.id} comment={comment} view={view} onAct={act} />
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function QueueRow({ comment, view, onAct }: { comment: QueueComment; view: QueueView; onAct: (comment: QueueComment, action: 'approve' | 'remove') => Promise<void> }) {
  const [busy, setBusy] = React.useState<'approve' | 'remove' | null>(null);
  const run = async (action: 'approve' | 'remove') => {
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
          <Link href={profilePath(comment.author.username)} className='flex items-center gap-1.5 font-semibold hover:underline'>
            <UserAvatar username={comment.author.username} image={comment.author.image} className='size-5 text-[10px]' />
            {comment.author.username}
          </Link>
          <span className='text-muted-foreground'>on</span>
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
          {moderation?.source === 'unavailable' && <span>Jev couldn’t be reached, so it went up unchecked.</span>}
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
