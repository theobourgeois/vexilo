import type { Metadata } from 'next';
import { getStudioContest } from '@/actions/contests';
import { getSavedFlagSource } from '@/actions/my-flags';
import StudioRoute from '@/components/studio/StudioRoute';
import { getPostRemixSource, getRemixSource } from '@/lib/studio-data';

export const metadata: Metadata = {
  title: 'Flag maker - Vexilo',
  description: 'Design your own flag or remix any flag on Vexilo, with thousands of searchable emblems from real flags.',
};

// The emblem library isn't sent with the page; Studio fetches it from /api/studio-emblems.
export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ remix?: string; remixPost?: string; contest?: string; flag?: string }>;
}) {
  const { remix, remixPost, contest: contestSlug, flag } = await searchParams;
  const [studioContest, ownFlag] = await Promise.all([
    contestSlug ? getStudioContest(contestSlug) : null,
    // One of your saved flags, from My Flags. Someone else's (or a deleted one) opens a blank flag.
    flag ? getSavedFlagSource(flag) : null,
  ]);
  // With ?contest=, ?flag= is a saved flag picked on the contest page to start the entry from.
  const contest = studioContest && {
    ...studioContest,
    start: ownFlag ? { savedId: ownFlag.id, name: ownFlag.name, design: ownFlag.design } : null,
  };
  const saved = contest ? null : ownFlag;
  // Contest entries start from scratch, the entry so far or one of your own flags, never from a
  // remix of a real flag. ?remix= is a real flag, ?remixPost= someone's post.
  const source =
    contest || saved ? null : remixPost ? await getPostRemixSource(remixPost) : remix ? await getRemixSource(remix) : null;
  return (
    <StudioRoute
      identity={
        contest
          ? `contest-${contest.slug}${contest.start ? `-from-${contest.start.savedId}` : ''}`
          : saved
            ? `saved-${saved.id}`
            : (source?.id ?? 'new')
      }
      remix={source}
      contest={contest}
      saved={saved}
    />
  );
}
