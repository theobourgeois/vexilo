'use client';

import React from 'react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { getFavoriteEmblemIds, setEmblemFavorite, syncFavoriteEmblemIds } from '@/actions/studio-emblems';
import {
  applyFavoriteOverrides,
  FAVORITE_EMBLEMS_STORAGE_KEY,
  MAX_FAVORITE_EMBLEMS,
  normalizeFavoriteEmblemIds,
  setFavoriteEmblemId,
} from '@/lib/emblem-favorites';

function readLocalFavorites(): string[] {
  try {
    return normalizeFavoriteEmblemIds(JSON.parse(localStorage.getItem(FAVORITE_EMBLEMS_STORAGE_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

function writeLocalFavorites(ids: string[]) {
  try {
    if (ids.length === 0) localStorage.removeItem(FAVORITE_EMBLEMS_STORAGE_KEY);
    else localStorage.setItem(FAVORITE_EMBLEMS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage full or blocked; keep in-memory state for this session.
  }
}

/**
 * Favorite emblem IDs (newest first) for the flag maker.
 * Signed-in users sync to their account; signed-out visitors persist in localStorage and
 * automatically merge into their account if they sign in later.
 */
export function useFavoriteEmblems() {
  const { status, data: session } = useSession();
  const userId = session?.user?.id ?? null;
  const [favoriteIds, setFavoriteIds] = React.useState<string[]>([]);
  // Overrides from user clicks that happened while the initial server fetch was in flight.
  const inFlightOverridesRef = React.useRef<Map<string, boolean>>(new Map());
  const loadingServerRef = React.useRef(false);
  // Latest request sequence per emblem so out-of-order responses never revert a newer click.
  const seqRef = React.useRef<Map<string, number>>(new Map());

  React.useEffect(() => {
    if (status === 'loading') return;

    if (status === 'unauthenticated' || !userId) {
      loadingServerRef.current = false;
      inFlightOverridesRef.current.clear();
      setFavoriteIds(readLocalFavorites());
      return;
    }

    let live = true;
    const localIds = readLocalFavorites();
    // Show local favorites immediately if present while waiting for account sync.
    if (localIds.length > 0) setFavoriteIds(localIds);
    loadingServerRef.current = true;
    inFlightOverridesRef.current.clear();

    const fetchPromise = localIds.length > 0 ? syncFavoriteEmblemIds(localIds) : getFavoriteEmblemIds();
    fetchPromise
      .then((serverIds) => {
        if (!live || serverIds === null) return;
        if (localIds.length > 0) writeLocalFavorites([]);
        const merged = applyFavoriteOverrides(serverIds, inFlightOverridesRef.current);
        inFlightOverridesRef.current.clear();
        loadingServerRef.current = false;
        setFavoriteIds(merged);
      })
      .catch(() => {
        if (!live) return;
        loadingServerRef.current = false;
        inFlightOverridesRef.current.clear();
      });

    return () => {
      live = false;
    };
  }, [status, userId]);

  const favoriteIdsRef = React.useRef(favoriteIds);
  favoriteIdsRef.current = favoriteIds;

  const toggleFavorite = React.useCallback(
    (emblemId: string) => {
      const current = favoriteIdsRef.current;
      const isFav = current.includes(emblemId);
      const nextFav = !isFav;

      if (nextFav && current.length >= MAX_FAVORITE_EMBLEMS) {
        toast.error(`You can favorite up to ${MAX_FAVORITE_EMBLEMS} emblems.`);
        return;
      }

      const optimistic = setFavoriteEmblemId(current, emblemId, nextFav);
      setFavoriteIds(optimistic);

      if (status !== 'authenticated' || !userId) {
        writeLocalFavorites(optimistic);
        return;
      }

      if (loadingServerRef.current) {
        inFlightOverridesRef.current.set(emblemId, nextFav);
      }

      const seq = (seqRef.current.get(emblemId) ?? 0) + 1;
      seqRef.current.set(emblemId, seq);

      setEmblemFavorite(emblemId, nextFav)
        .then((result) => {
          if (seqRef.current.get(emblemId) !== seq) return;
          if (!result.success) {
            setFavoriteIds((prev) => setFavoriteEmblemId(prev, emblemId, isFav));
            toast.error(result.message);
          }
        })
        .catch(() => {
          if (seqRef.current.get(emblemId) !== seq) return;
          setFavoriteIds((prev) => setFavoriteEmblemId(prev, emblemId, isFav));
          toast.error('Couldn’t update favorite emblem. Try again.');
        });
    },
    [status, userId],
  );

  return { favoriteIds, toggleFavorite };
}
