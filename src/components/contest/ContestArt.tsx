import { CONTEST_ART } from '@/lib/contest';
import { cn } from '@/lib/utils';

/*
 * A contest's art on a dark band (the home page banner, the contest page). Fills its parent, which
 * must be positioned. Some contests get flags drawn here; the rest show their share image without
 * the title strip along its bottom.
 */

const FLAGS = 'https://d2p6q917mww4yf.cloudfront.net/flags';

/** Contests whose art is drawn here from real flags instead of using the share image. */
const PAIR_ART: Record<string, [string, string][]> = {
  'combine-two-country-flags': [
    [`${FLAGS}/2074-canada.svg`, `${FLAGS}/114-mexico.svg`],
    [`${FLAGS}/89-japan.svg`, `${FLAGS}/27-brazil.svg`],
    [`${FLAGS}/88-jamaica.svg`, `${FLAGS}/133-norway.svg`],
  ],
};

export default function ContestArt({ slug }: { slug: string }) {
  const pairs = PAIR_ART[slug];
  if (pairs) return <PairArt pairs={pairs} />;
  const art = CONTEST_ART[slug];
  if (!art) return null;
  return (
    <div className='absolute inset-0 grid place-items-center p-6'>
      {/* The share image is 40:21 with the title in a band along the bottom; show only the art above it. */}
      <div className='aspect-[12/5] w-full max-w-[380px] overflow-hidden rounded-[10px] shadow-[0_18px_30px_rgb(0_0_0/0.4)]'>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={art} alt='' className='size-full object-cover object-top' />
      </div>
    </div>
  );
}

/** "A + B = ?" rows; the ? is the two flags blurred into each other. */
function PairArt({ pairs }: { pairs: [string, string][] }) {
  const tile = 'h-[44px] w-[66px] shrink-0 sm:h-[52px] sm:w-[78px]';
  const sign = 'w-4 text-center text-[18px] font-medium text-white/45';
  return (
    <div className='absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 sm:gap-5'>
      {pairs.map(([a, b]) => (
        <div key={a} className='flex items-center gap-2.5 sm:gap-3'>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={a} alt='' className={cn(tile, 'rounded-[2px] object-cover shadow-[0_0_0_1px_rgb(255_255_255/0.15),0_8px_18px_rgb(0_0_0/0.35)]')} />
          <span className={sign}>+</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={b} alt='' className={cn(tile, 'rounded-[2px] object-cover shadow-[0_0_0_1px_rgb(255_255_255/0.15),0_8px_18px_rgb(0_0_0/0.35)]')} />
          <span className={sign}>=</span>
          <span className={cn(tile, 'relative grid place-items-center overflow-hidden rounded-[3px] border border-dashed border-white/50')}>
            <span className='absolute inset-0 scale-125 opacity-75 blur-[6px]'>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a} alt='' className='absolute inset-0 size-full object-cover' />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={b} alt='' className='absolute inset-0 size-full object-cover [mask-image:linear-gradient(110deg,transparent_25%,black_75%)]' />
            </span>
            <span className='relative text-[20px] font-bold text-white drop-shadow-[0_1px_3px_rgb(0_0_0/0.5)]'>?</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function hasContestArt(slug: string) {
  return slug in PAIR_ART || slug in CONTEST_ART;
}
