'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  type AnonymousEntry,
  type ArchivedContest,
  type ContestView,
  type NamedEntry,
  toggleContestVote,
  withdrawContestEntry,
} from '@/actions/contests';
import { getMyFlags, type MyFlag } from '@/actions/my-flags';
import { Calendar, Check, ChevronLeft, ChevronRight, Loader2 } from '@/components/icons';
import FlagImage from '@/components/FlagImage';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DEFAULT_RULES, formatContestDate } from '@/lib/contest';
import { bandGradient, type FlagBand } from '@/lib/flag-band';
import { openSignIn } from '@/lib/sign-in';
import { cn } from '@/lib/utils';
import ContestArt, { hasContestArt } from './ContestArt';
import { ContestDate, ContestRange, ContestTimeLeft, ContestTimeline, DAY_MS, initials } from './contest-ui';

type Contest = ContestView['contest'];

const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
const OPEN_BAND: FlagBand = { from: 'hsl(222 58% 36%)', to: 'hsl(222 60% 15%)' };

export default function ContestPage({ view, archive }: { view: ContestView; archive: ArchivedContest[] }) {
  const phase = view.contest.phase;
  return (
    <div className='mx-auto max-w-[960px] px-4 pb-28 md:px-8'>
      {phase === 'results' ? <Results view={view} /> : phase === 'voting' || phase === 'judging' ? <Ballot view={view} /> : <Prompt view={view} />}
      {archive.length > 0 && <PastContests archive={archive} />}
    </div>
  );
}

// ───────────────────────── The heading every phase before the results shares ─────────────────────────

function ContestHeader({ contest }: { contest: Contest }) {
  return (
    <>
      <span className='vx-label block'>Design contest · {contest.title}</span>
      <h1 className='mt-0.5 text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] sm:text-[30px]'>{contest.theme}</h1>
      <ContestTimeline contest={contest} />
    </>
  );
}

// ───────────────────────── Before voting: the brief ─────────────────────────

function Prompt({ view }: { view: ContestView }) {
  const { contest, myEntry } = view;
  const router = useRouter();
  const [rulesOpen, setRulesOpen] = React.useState(false);
  const [pickOpen, setPickOpen] = React.useState(false);
  const [withdrawing, setWithdrawing] = React.useState(false);
  const open = contest.phase === 'open';
  const entered = open ? myEntry : null;

  async function withdraw() {
    if (!confirm('Withdraw your entry? You can enter again until entries close.')) return;
    setWithdrawing(true);
    const result = await withdrawContestEntry(contest.id);
    setWithdrawing(false);
    if (!result.success) toast.error(result.message);
    else {
      toast('Entry withdrawn');
      router.refresh();
    }
  }

  const action = open
    ? { href: `/create?contest=${contest.slug}`, label: myEntry ? 'Edit your entry' : 'Start your entry' }
    : { href: '/create', label: 'Warm up in the flag maker' };
  const showArt = Boolean(entered) || hasContestArt(contest.slug);
  const winnerAt = new Date(contest.endsAt.getTime() + DAY_MS);

  return (
    <section className='pt-6 sm:pt-9'>
      <div
        className='flag-band relative isolate flex flex-col overflow-hidden rounded-[22px] sm:min-h-[330px] sm:flex-row'
        style={{ backgroundImage: bandGradient(OPEN_BAND) }}
      >
        <div className={cn('relative z-[2] flex flex-col px-6 pb-6 pt-6 sm:px-8 sm:pb-7 sm:pt-7', showArt && 'sm:max-w-[420px] sm:flex-1')}>
          <span className='inline-flex h-[26px] items-center gap-[7px] self-start rounded-full bg-white/[0.14] px-[11px] text-[12px] font-semibold'>
            {open ? (
              <>
                <span className='size-[7px] rounded-full bg-[#4ade80] shadow-[0_0_0_3px_rgb(74_222_128/0.25)]' />
                Open for entries
                <ContestTimeLeft date={contest.votingStartsAt} prefix=' · ' suffix=' left' />
              </>
            ) : (
              <>
                Opens <ContestDate date={contest.startsAt} />
              </>
            )}
          </span>
          <h1 className='mt-4 text-[28px] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[32px]'>{contest.theme}</h1>
          <p className='mt-2 text-[14px] text-subtle'>
            {contest.title} contest
            {open && contest.entryCount > 0 && ` · ${contest.entryCount} ${contest.entryCount === 1 ? 'flag' : 'flags'} entered`}
          </p>
          <div className='mt-auto flex flex-wrap gap-2 pt-7'>
            <Button asChild>
              <Link href={action.href}>{action.label}</Link>
            </Button>
            {open && (
              <Button variant='neutral' onClick={() => (view.signedIn ? setPickOpen(true) : openSignIn())}>
                Use one of your flags
              </Button>
            )}
          </div>
        </div>
        {showArt && (
          <div className='relative h-[230px] shrink-0 sm:h-auto sm:flex-1'>
            {entered ? (
              <div className='absolute inset-0 flex flex-col items-center justify-center px-6 pb-5 pt-4'>
                <div className='flag-stage min-h-0 w-full max-w-[360px] flex-1'>
                  <FlagImage src={entered.image} alt={entered.title} maxHeight={200} area={300 * 200} />
                </div>
                <p className='mt-3 max-w-full truncate text-[13.5px] font-medium'>{entered.title}</p>
                <p className='text-[12.5px] text-muted-foreground'>
                  Your entry · voters see it <ContestDate date={contest.votingStartsAt} />
                </p>
              </div>
            ) : (
              <ContestArt slug={contest.slug} />
            )}
          </div>
        )}
      </div>

      <div className='mt-8 grid gap-8 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:gap-12'>
        <div>
          {contest.brief && <p className='whitespace-pre-line text-[14.5px] leading-[1.65] text-subtle'>{contest.brief}</p>}
          {contest.prize && <p className='mt-3 text-[14.5px] leading-[1.65] text-subtle'>{contest.prize}</p>}
        </div>
        <div>
          <dl className='grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[13.5px]'>
            {!open && (
              <>
                <dt className='text-muted-foreground'>Entries open</dt>
                <dd>
                  <ContestDate date={contest.startsAt} />
                </dd>
              </>
            )}
            <dt className='text-muted-foreground'>Entries close</dt>
            <dd>
              <ContestDate date={contest.votingStartsAt} />
            </dd>
            <dt className='text-muted-foreground'>Voting</dt>
            <dd>
              <ContestRange from={contest.votingStartsAt} to={contest.endsAt} />
            </dd>
            <dt className='text-muted-foreground'>Winner</dt>
            <dd>
              <ContestDate date={winnerAt} />
            </dd>
          </dl>
          <div className='mt-4 flex flex-wrap items-center gap-x-[18px] gap-y-2 text-[13px]'>
            <button type='button' onClick={() => setRulesOpen(true)} className='cursor-pointer font-medium text-main hover:underline'>
              Rules
            </button>
            {entered && (
              <button
                type='button'
                onClick={withdraw}
                disabled={withdrawing}
                className='inline-flex cursor-pointer items-center gap-1 text-subtle hover:text-foreground'
              >
                {withdrawing && <Loader2 className='size-3.5 animate-spin' />}
                Withdraw your entry
              </button>
            )}
          </div>
        </div>
      </div>

      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent className='max-w-[460px] sm:max-w-[460px]'>
          <DialogTitle>Rules</DialogTitle>
          <DialogDescription className='sr-only'>The rules for {contest.theme}</DialogDescription>
          <ul className='grid gap-2.5 text-[14px] text-subtle'>
            {(contest.rules.length ? contest.rules : DEFAULT_RULES).map((rule) => (
              <li key={rule} className='flex gap-2.5'>
                <span className='mt-[9px] size-1 shrink-0 rounded-full bg-current' />
                {rule}
              </li>
            ))}
          </ul>
          {open && (
            <p className='text-[13px] text-muted-foreground'>
              Entries close {formatContestDate(contest.votingStartsAt, true)}. Voting runs until {formatContestDate(contest.endsAt, true)}.
            </p>
          )}
        </DialogContent>
      </Dialog>

      {open && <PickFlagDialog open={pickOpen} onOpenChange={setPickOpen} contest={contest} replacing={Boolean(myEntry)} />}
    </section>
  );
}

/** Start the entry from a flag already saved in My flags. */
function PickFlagDialog({
  open,
  onOpenChange,
  contest,
  replacing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contest: Contest;
  replacing: boolean;
}) {
  const [flags, setFlags] = React.useState<MyFlag[] | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    getMyFlags()
      .then((result) => {
        if (!live) return;
        if (result) setFlags(result);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open]);

  // Flags uploaded as a picture have no design to open in the flag maker.
  const usable = flags?.filter((flag) => flag.hasDesign) ?? [];
  const pictures = (flags?.length ?? 0) - usable.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-[620px] sm:max-w-[620px]'>
        <DialogTitle>Use one of your flags</DialogTitle>
        <DialogDescription>
          It opens in the flag maker as your entry{replacing ? ', in place of the design you entered' : ''}. Nothing is entered until you
          submit, and the flag in My flags stays as it is.
        </DialogDescription>
        {failed ? (
          <p className='py-6 text-[14px] text-subtle'>Couldn’t load your flags. Try again.</p>
        ) : flags === null ? (
          <div className='grid h-40 place-items-center text-muted-foreground'>
            <Loader2 className='size-5 animate-spin' />
          </div>
        ) : usable.length === 0 ? (
          <p className='py-6 text-[14px] text-subtle'>
            {pictures > 0
              ? 'Your saved flags were all uploaded as pictures, so they can’t be opened in the flag maker. '
              : 'You haven’t saved any flags yet. '}
            Flags you save in the flag maker show up here.
          </p>
        ) : (
          <>
            <ul className='-mx-1 grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto px-1 pb-1 sm:grid-cols-3'>
              {usable.map((flag) => (
                <li key={flag.id}>
                  <Link
                    href={`/create?contest=${encodeURIComponent(contest.slug)}&flag=${flag.id}`}
                    className='group block rounded-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                  >
                    <div className='flag-stage relative h-[112px] rounded-[12px] bg-stage px-4 py-4'>
                      <FlagImage src={flag.image} alt={flag.name} maxHeight={80} area={120 * 80} />
                    </div>
                    <p className='mt-1.5 truncate text-[13px] font-medium group-hover:underline'>{flag.name}</p>
                  </Link>
                </li>
              ))}
            </ul>
            {pictures > 0 && (
              <p className='text-[12.5px] text-muted-foreground'>
                {pictures === 1 ? 'One flag isn’t shown because it was' : `${pictures} flags aren’t shown because they were`} uploaded as a
                picture and can’t be opened in the flag maker.
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Voting: pick your favourites ─────────────────────────

function Ballot({ view }: { view: ContestView }) {
  const { contest } = view;
  const voting = contest.phase === 'voting';
  const [votes, setVotes] = React.useState<string[]>(view.myVotes);
  const [pending, setPending] = React.useState<string | null>(null);
  const total = contest.votesPerVoter;
  const left = total - votes.length;
  const byId = React.useMemo(() => new Map(view.entries.map((entry) => [entry.id, entry])), [view.entries]);

  async function vote(entry: AnonymousEntry) {
    if (!view.signedIn) {
      openSignIn();
      return;
    }
    const had = votes.includes(entry.id);
    if (!had && left <= 0) {
      toast(`You’ve picked ${NUMBER_WORDS[total] || total} already`, { description: 'Tap one of your picks to swap it out.' });
      return;
    }
    setPending(entry.id);
    setVotes((current) => (had ? current.filter((id) => id !== entry.id) : [...current, entry.id]));
    const result = await toggleContestVote(entry.id);
    setPending(null);
    // Keep the order picks were made in, so the tray doesn't reshuffle.
    if (result.success) setVotes((current) => [...current.filter((id) => result.votes.includes(id)), ...result.votes.filter((id) => !current.includes(id))]);
    else {
      setVotes((current) => (had ? [...current, entry.id] : current.filter((id) => id !== entry.id)));
      toast.error(result.message);
    }
  }

  return (
    <section className='pt-8 sm:pt-11'>
      <ContestHeader contest={contest} />
      <p className='mt-6 text-[14.5px] leading-normal text-subtle'>
        {voting ? `Pick the ${NUMBER_WORDS[total] || total} you’d fly. Names stay hidden until the winner is out.` : 'Voting has closed. The winner is announced soon.'}
      </p>

      {view.entries.length === 0 ? (
        <p className='vx-tile mt-7 p-8 text-center text-[14px] text-muted-foreground'>No entries this time.</p>
      ) : (
        <div className='mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4'>
          {view.entries.map((entry) => {
            const picked = votes.includes(entry.id);
            return (
              <button
                key={entry.id}
                type='button'
                aria-pressed={voting ? picked : undefined}
                disabled={!voting || entry.mine || pending === entry.id}
                onClick={() => vote(entry)}
                title={entry.statement || undefined}
                className={cn(
                  'relative h-[134px] rounded-[13px] bg-stage text-left shadow-tile transition-[box-shadow,background-color] sm:h-[165px] sm:rounded-[14px] lg:h-[188px]',
                  voting && !entry.mine && 'cursor-pointer hover:shadow-tile-hover',
                  picked && 'bg-main-soft shadow-[0_0_0_2.5px_var(--main)] hover:shadow-[0_0_0_2.5px_var(--main)]',
                  entry.mine && 'opacity-55',
                )}
              >
                <span className='flag-stage absolute inset-x-4 bottom-9 top-5 sm:inset-x-6 sm:bottom-10 sm:top-6'>
                  <FlagImage src={entry.image} alt={entry.title} maxHeight={110} area={165 * 110} />
                </span>
                <span
                  className={cn(
                    'absolute bottom-2 left-3 right-3 truncate text-[12px] font-medium text-subtle sm:bottom-2.5 sm:text-[13px]',
                    picked && 'text-main',
                  )}
                >
                  {entry.title}
                </span>
                {picked && (
                  <span className='absolute right-2 top-2 grid size-[22px] place-items-center rounded-full bg-main text-main-foreground sm:right-3 sm:top-3 sm:size-7'>
                    <Check className='size-3 sm:size-[15px]' />
                  </span>
                )}
                {entry.mine && <span className='absolute right-3 top-0.5 text-[12px] text-muted-foreground sm:right-3.5 sm:top-1.5'>Yours</span>}
              </button>
            );
          })}
        </div>
      )}

      {voting && view.entries.length > 0 && (
        <div className='pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-4 sm:bottom-7'>
          <div className='pointer-events-auto flex w-full max-w-[440px] items-center justify-between gap-4 rounded-[18px] bg-surface py-2.5 pl-4 pr-2.5 shadow-pop sm:w-auto sm:max-w-none sm:py-3 sm:pl-5 sm:pr-3.5'>
            <div className='text-[12.5px] leading-tight text-muted-foreground sm:text-[13px]'>
              <span className='block text-[13.5px] font-semibold text-foreground sm:text-[14.5px]'>Your picks</span>
              {!view.signedIn ? (
                <button type='button' onClick={() => openSignIn()} className='cursor-pointer font-medium text-main hover:underline'>
                  Sign in to pick
                </button>
              ) : left > 0 ? (
                <>
                  {left} left<span className='hidden sm:inline'> · saved as you go</span>
                </>
              ) : (
                'All picked · saved'
              )}
            </div>
            <div className='flex gap-1.5 sm:gap-2'>
              {Array.from({ length: total }, (_, index) => {
                const entry = byId.get(votes[index]);
                return entry ? (
                  <button
                    key={entry.id}
                    type='button'
                    onClick={() => vote(entry)}
                    aria-label={`Remove ${entry.title} from your picks`}
                    title={`Remove ${entry.title}`}
                    className='h-9 w-[54px] cursor-pointer overflow-hidden rounded-[3px] shadow-[0_0_0_1px_rgb(28_29_31/0.15),0_4px_8px_-2px_rgb(28_29_31/0.25)] transition-transform hover:-translate-y-0.5 sm:h-11 sm:w-[66px]'
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={entry.image} alt='' className='size-full object-cover' />
                  </button>
                ) : (
                  <span key={`empty-${index}`} className='contest-slot h-9 w-[54px] rounded-[4px] sm:h-11 sm:w-[66px]' />
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ───────────────────────── Results: the winner ─────────────────────────

function Results({ view }: { view: ContestView }) {
  const { contest, winner, finalists } = view;
  const [open, setOpen] = React.useState<number | null>(null);
  const count = finalists.length + (winner ? 1 : 0);
  // The winner's name is the page heading once there is one.
  const Theme = winner ? 'p' : 'h1';
  return (
    <section className='pt-8 sm:pt-11'>
      <span className='vx-label block'>Design contest · {contest.title}</span>
      <Theme className='mt-0.5 text-[15px] font-medium text-subtle'>{contest.theme}</Theme>
      {winner && <Winner contest={contest} winner={winner} />}
      {finalists.length > 0 && (
        <div className='mt-8'>
          <div className='flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1'>
            <h2 className='text-[15px] font-semibold'>{winner ? 'Everyone else who entered' : 'Every entry'}</h2>
            <span className='vx-label'>
              {count} {count === 1 ? 'flag' : 'flags'}
            </span>
          </div>
          <div className='mt-3 grid grid-cols-2 gap-x-2.5 gap-y-4 sm:grid-cols-4'>
            {finalists.map((entry, index) => (
              <button key={entry.id} type='button' onClick={() => setOpen(index)} className='group min-w-0 cursor-zoom-in text-left'>
                <span className='flag-stage h-[118px] rounded-xl bg-stage p-5 shadow-tile transition-[box-shadow] duration-300 group-hover:shadow-tile-hover'>
                  <FlagImage src={entry.image} alt={entry.title} maxHeight={78} area={116 * 78} />
                </span>
                <span className='mt-2 block truncate text-[13px] font-medium'>{entry.title}</span>
                <span className='block truncate text-[12px] text-muted-foreground'>{entry.designer.name}</span>
              </button>
            ))}
          </div>
          <Lightbox
            entries={finalists}
            index={open}
            onIndex={setOpen}
            renderMeta={(entry) => (
              <Link href={`/profile/${entry.designer.userNumber}`} className='mt-0.5 block text-[13.5px] text-muted-foreground hover:underline'>
                by {entry.designer.name}
              </Link>
            )}
          />
        </div>
      )}
    </section>
  );
}

function Winner({ winner, contest }: { contest: Contest; winner: NamedEntry }) {
  return (
    <div className='mt-5 grid items-center gap-6 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] sm:gap-8'>
      <div className='flag-stage aspect-[3/2] w-full'>
        <FlagImage src={winner.image} alt={winner.title} maxHeight={400} area={600 * 400} eager />
      </div>
      <div className='min-w-0'>
        <span className='text-[12.5px] font-semibold text-[#9a6a00] dark:text-[#f2c14e]'>{contest.title} winner</span>
        <h1 className='mt-1 break-words text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] sm:text-[30px]'>{winner.title}</h1>
        <Link href={`/profile/${winner.designer.userNumber}`} className='mt-2.5 inline-flex items-center gap-2 text-[14px] hover:underline'>
          <Avatar className='size-[26px]'>
            {winner.designer.image && <AvatarImage src={winner.designer.image} alt='' className='object-cover' />}
            <AvatarFallback className='text-[10.5px]'>{initials(winner.designer.name)}</AvatarFallback>
          </Avatar>
          {winner.designer.name}
        </Link>
        {winner.statement && <p className='mt-3 text-[14px] leading-relaxed text-subtle'>{winner.statement}</p>}
        {winner.flagId && (
          <Link href={`/flag/${encodeURIComponent(winner.title)}`} className='mt-3 inline-block text-[13px] font-medium text-main hover:underline'>
            Open flag
          </Link>
        )}
      </div>
    </div>
  );
}

function Lightbox<T extends Pick<AnonymousEntry, 'id' | 'title' | 'statement' | 'image'>>({
  entries,
  index,
  onIndex,
  renderMeta,
}: {
  entries: T[];
  index: number | null;
  onIndex: (index: number | null) => void;
  renderMeta?: (entry: T) => React.ReactNode;
}) {
  const entry = index === null ? null : entries[index];
  const step = React.useCallback(
    (by: number) => index !== null && onIndex((index + by + entries.length) % entries.length),
    [index, entries.length, onIndex],
  );
  React.useEffect(() => {
    if (index === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') step(1);
      if (event.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, step]);

  return (
    <Dialog open={entry !== null} onOpenChange={(next) => !next && onIndex(null)}>
      <DialogContent className='w-[calc(100%-2rem)] max-w-[760px] gap-0 overflow-hidden p-0 sm:max-w-[760px]'>
        {entry && (
          <>
            <div className='flag-stage relative h-[300px] bg-stage p-10 sm:h-[440px] sm:p-14'>
              <FlagImage src={entry.image} alt={entry.title} maxHeight={340} area={560 * 340} />
              {entries.length > 1 && (
                <>
                  <button
                    type='button'
                    aria-label='Previous entry'
                    onClick={() => step(-1)}
                    className='absolute left-3 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-surface/90 shadow-pop hover:bg-surface'
                  >
                    <ChevronLeft className='size-4' />
                  </button>
                  <button
                    type='button'
                    aria-label='Next entry'
                    onClick={() => step(1)}
                    className='absolute right-3 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-surface/90 shadow-pop hover:bg-surface'
                  >
                    <ChevronRight className='size-4' />
                  </button>
                </>
              )}
            </div>
            <div className='p-5 sm:p-6'>
              <DialogTitle className='text-[19px]'>{entry.title}</DialogTitle>
              {renderMeta?.(entry)}
              <DialogDescription className={cn('mt-1.5 text-[14px] leading-relaxed text-subtle', !entry.statement && 'sr-only')}>
                {entry.statement || 'No designer statement.'}
              </DialogDescription>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Archive ─────────────────────────

function PastContests({ archive }: { archive: ArchivedContest[] }) {
  return (
    <section id='past' className='mt-24 scroll-mt-20'>
      <h2 className='text-[17px] font-semibold tracking-[-0.02em]'>Past contests</h2>
      <div className='mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        {archive.map((contest) => (
          <Link
            key={contest.id}
            href={`/contest/${contest.slug}`}
            className='vx-tile group flex flex-col overflow-hidden transition-[box-shadow] duration-300 hover:shadow-tile-hover'
          >
            <div className='flag-stage grid h-[120px] place-items-center bg-stage p-5'>
              {contest.winner ? (
                <FlagImage src={contest.winner.image} alt={contest.winner.title} maxHeight={70} area={110 * 70} />
              ) : (
                <Calendar className='size-6 text-muted-foreground' />
              )}
            </div>
            <div className='p-3.5'>
              <span className='block text-[11.5px] text-muted-foreground'>{contest.title}</span>
              <span className='block truncate text-[14px] font-medium'>{contest.theme}</span>
              <span className='mt-0.5 block truncate text-[12.5px] text-subtle'>
                {contest.winner ? `Won by ${contest.winner.designer}` : 'Winner coming soon'}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
