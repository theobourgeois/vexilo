'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import React from 'react';
import { toast } from 'sonner';
import { changeProfilePost, getUserData } from '@/actions/users';
import { Check, UserCircle } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Makes this post, whoever made it, the signed-in person's profile flag, or clears it. */
export default function ProfileFlagButton({ postId }: { postId: string }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const signedIn = !!session.data?.user;

  const { data: userData } = useQuery({ queryKey: ['userData'], queryFn: getUserData, enabled: signedIn });
  const current = userData?.user?.favoriteFlag?.kind === 'post' && userData.user.favoriteFlag.id === postId;

  if (!signedIn) return null;

  async function toggle() {
    setBusy(true);
    try {
      const result = await changeProfilePost(current ? null : postId);
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['userData'] });
      toast.success(current ? 'Profile flag removed' : 'Profile flag updated');
    } catch {
      toast.error('Couldn’t update your profile flag. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant='neutral'
      size='icon'
      onClick={toggle}
      disabled={busy}
      title={current ? 'Your profile flag (click to remove)' : 'Set as profile flag'}
      aria-label={current ? 'Remove as profile flag' : 'Set as profile flag'}
      aria-pressed={current}
      className={cn(current && 'text-main')}
    >
      {current ? <Check /> : <UserCircle />}
    </Button>
  );
}
