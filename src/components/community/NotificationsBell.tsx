'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React from 'react';
import { getNotifications, getUnreadNotificationCount, markNotificationsRead, type NotificationGroup } from '@/actions/community';
import FlagImage from '@/components/FlagImage';
import { Bell, ChatCircle, Heart, Loader2, Shuffle, UserPlus } from '@/components/icons';
import { SvgLogo } from '@/components/svg-logo';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatContestDate } from '@/lib/contest';
import type { ContestNotice } from '@/lib/contest-notifications';
import { profilePath } from '@/lib/post-slug';
import { cn } from '@/lib/utils';
import UserAvatar from './UserAvatar';

const ago = (date: Date) => {
  const seconds = Math.max(1, Math.round((Date.now() - new Date(date).getTime()) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

/** The bell in the header: likes, follows and remixes of your designs, and design contest news. */
export default function NotificationsBell({ className }: { className?: string }) {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const signedIn = !!session?.user;

  // Cheap count, checked now and then; the list only loads when the bell opens.
  const { data: unread = 0 } = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: getUnreadNotificationCount,
    enabled: signedIn,
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
  });
  const { data, isLoading } = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: getNotifications,
    enabled: signedIn && open,
    staleTime: 30_000,
  });

  // People's notifications and contest news, in one list by date.
  const items = React.useMemo(
    () =>
      data
        ? [
            ...data.groups.map((group) => ({ key: group.key, at: new Date(group.at), group, notice: null })),
            ...data.contest.map((notice) => ({ key: notice.key, at: new Date(notice.at), group: null, notice })),
          ].sort((a, b) => b.at.getTime() - a.at.getTime())
        : [],
    [data],
  );

  if (!signedIn) return null;

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next && unread > 0) {
      queryClient.setQueryData(['notifications', 'unread'], 0);
      void markNotificationsRead().then(() => queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] }));
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type='button'
          aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}
          className={cn(
            'relative flex size-[34px] items-center justify-center rounded-full text-subtle transition-colors hover:bg-foreground/[0.06] hover:text-foreground',
            className,
          )}
        >
          <Bell className='size-[19px]' />
          {unread > 0 && (
            <span className='absolute -right-0.5 -top-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-main px-1 text-[10.5px] font-semibold leading-none tabular-nums text-main-foreground'>
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-[min(380px,calc(100vw-2rem))] p-0'>
        <div className='flex items-center border-b border-line px-4 py-3'>
          <b className='text-[14px] font-semibold'>Notifications</b>
        </div>
        <div className='max-h-[min(460px,70vh)] overflow-y-auto'>
          {isLoading || !data ? (
            <div className='flex justify-center py-10 text-muted-foreground'>
              <Loader2 className='size-5 animate-spin' />
            </div>
          ) : items.length === 0 ? (
            <p className='px-6 py-10 text-center text-[13.5px] text-subtle'>
              Likes, remixes, follows and design contest news show up here.
            </p>
          ) : (
            <ul className='divide-y divide-line'>
              {items.map((item) => (
                <li key={item.key}>
                  {item.group ? (
                    <Item group={item.group} onNavigate={() => onOpenChange(false)} />
                  ) : (
                    <ContestItem notice={item.notice} onNavigate={() => onOpenChange(false)} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Item({ group, onNavigate }: { group: NotificationGroup; onNavigate: () => void }) {
  const [first] = group.actors;
  const others = group.total - 1;
  const who = (
    <>
      <b className='font-semibold'>{first?.username}</b>
      {others > 0 && (
        <>
          {' '}and {others.toLocaleString()} {others === 1 ? 'other' : 'others'}
        </>
      )}
    </>
  );
  const commentish = group.type === 'comment' || group.type === 'reply';
  const href =
    group.type === 'follow' && group.total === 1 && first
      ? profilePath(first.username)
      : group.post
        ? `${group.post.path}${commentish ? '#comments' : ''}`
        : first
          ? profilePath(first.username)
          : '#';
  const Icon = group.type === 'like' ? Heart : group.type === 'remix' ? Shuffle : commentish ? ChatCircle : UserPlus;

  return (
    <Link href={href} onClick={onNavigate} className={cn('flex items-center gap-3 px-4 py-3 hover:bg-foreground/[0.04]', group.unread && 'bg-main-soft')}>
      <span className='relative shrink-0'>
        <UserAvatar username={first?.username ?? '?'} image={first?.image ?? null} className='size-9 text-sm' />
        <span
          className={cn(
            'absolute -bottom-1 -right-1 flex size-[18px] items-center justify-center rounded-full border-2 border-popover text-white',
            group.type === 'like' ? 'bg-rose-500' : group.type === 'remix' ? 'bg-violet-500' : commentish ? 'bg-emerald-500' : 'bg-sky-500',
          )}
        >
          <Icon weight='fill' className='size-2.5' />
        </span>
      </span>
      <span className='min-w-0 flex-1 text-[13.5px] leading-snug'>
        {who}{' '}
        {group.type === 'like' && <>liked {group.post ? <b className='font-medium'>{group.post.name}</b> : 'your design'}</>}
        {group.type === 'remix' && <>remixed your design: {group.post ? <b className='font-medium'>{group.post.name}</b> : 'a new post'}</>}
        {group.type === 'follow' && 'followed you'}
        {group.type === 'comment' && <>commented on {group.post ? <b className='font-medium'>{group.post.name}</b> : 'your design'}</>}
        {group.type === 'reply' && <>replied to you on {group.post ? <b className='font-medium'>{group.post.name}</b> : 'a post'}</>}
        <span className='ml-1.5 text-[12px] text-muted-foreground'>{ago(group.at)}</span>
        {commentish && group.excerpt && (
          <span className='mt-0.5 line-clamp-2 block text-[12.5px] text-muted-foreground'>“{group.excerpt}”</span>
        )}
      </span>
      {group.post && group.type !== 'follow' && <FlagImage src={group.post.image} alt='' maxHeight={28} fixed />}
    </Link>
  );
}

function ContestItem({ notice, onNavigate }: { notice: ContestNotice; onNavigate: () => void }) {
  const { contest, winner } = notice;
  const theme = <b className='font-medium'>{contest.theme}</b>;
  return (
    <Link
      href={`/contest/${contest.slug}`}
      onClick={onNavigate}
      className={cn('flex items-center gap-3 px-4 py-3 hover:bg-foreground/[0.04]', notice.unread && 'bg-main-soft')}
    >
      <span className='flex size-9 shrink-0 items-center justify-center rounded-full border border-line bg-popover p-1.5'>
        <SvgLogo />
      </span>
      <span className='min-w-0 flex-1 text-[13.5px] leading-snug'>
        {notice.kind === 'open' && (
          <>
            The <b className='font-semibold'>{contest.title}</b> design contest is open: {theme}. Entries close{' '}
            {formatContestDate(new Date(contest.votingStartsAt))}.
          </>
        )}
        {notice.kind === 'voting' &&
          (notice.entered ? (
            <>
              Voting is open in {theme}. Your entry is in, and voting runs until {formatContestDate(new Date(contest.endsAt))}.
            </>
          ) : (
            <>
              Voting is open in {theme}. Pick your favourites until {formatContestDate(new Date(contest.endsAt))}.
            </>
          ))}
        {notice.kind === 'results' && winner && (
          <>
            <b className='font-semibold'>{winner.title}</b> won {theme}.
          </>
        )}
        {notice.kind === 'won' && winner && (
          <>
            Your flag <b className='font-semibold'>{winner.title}</b> won {theme}.
          </>
        )}
        <span className='ml-1.5 text-[12px] text-muted-foreground'>{ago(notice.at)}</span>
      </span>
      {winner && <FlagImage src={winner.image} alt='' maxHeight={28} fixed />}
    </Link>
  );
}
