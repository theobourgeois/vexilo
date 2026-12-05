'use server';

import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { emblemFavorites, flagEmblems, users } from '@/db/schema';
import { getServerAuthSession } from '@/lib/auth';
import { CLOUD_FRONT_URL } from '@/lib/constant';
import { MAX_FAVORITE_EMBLEMS } from '@/lib/emblem-favorites';

const MAX_SVG_BYTES = 6_000_000;
const uuid = z.string().uuid();

async function signedInUserId(): Promise<string | null> {
  const session = await getServerAuthSession();
  if (!session?.user?.id) return null;
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, session.user.id)).limit(1);
  return user?.id ?? null;
}

/**
 * An emblem's source SVG, for turning it into shapes. Fetched here because the CDN sends no
 * CORS headers; null when the emblem has none or it can't be loaded.
 */
export async function getEmblemSvg(id: string): Promise<string | null> {
  if (!uuid.safeParse(id).success) return null;
  const [emblem] = await db.select({ svg: flagEmblems.svg }).from(flagEmblems).where(eq(flagEmblems.id, id)).limit(1);
  if (!emblem?.svg) return null;
  const url = new URL(emblem.svg);
  if (url.protocol !== 'https:' || url.hostname !== new URL(CLOUD_FRONT_URL).hostname) return null;
  const response = await fetch(url, { cache: 'force-cache' }).catch(() => null);
  if (!response?.ok || Number(response.headers.get('content-length') ?? 0) > MAX_SVG_BYTES) return null;
  const text = await response.text();
  return text.length > MAX_SVG_BYTES ? null : text;
}

/** The signed-in user's favorited emblem IDs, newest first. Null when signed out. */
export async function getFavoriteEmblemIds(): Promise<string[] | null> {
  const userId = await signedInUserId();
  if (!userId) return null;
  const rows = await db
    .select({ emblemId: emblemFavorites.emblemId })
    .from(emblemFavorites)
    .where(eq(emblemFavorites.userId, userId))
    .orderBy(desc(emblemFavorites.createdAt));
  return rows.map((row) => row.emblemId);
}

/**
 * Merges locally favorited emblem IDs (from before signing in) into the signed-in user's
 * account and returns the full ordered list. Null when signed out.
 */
export async function syncFavoriteEmblemIds(localIds: string[]): Promise<string[] | null> {
  const userId = await signedInUserId();
  if (!userId) return null;

  const existingRows = await db
    .select({ emblemId: emblemFavorites.emblemId })
    .from(emblemFavorites)
    .where(eq(emblemFavorites.userId, userId))
    .orderBy(desc(emblemFavorites.createdAt));
  const existing = existingRows.map((row) => row.emblemId);
  const existingSet = new Set(existing);

  const remaining = Math.max(0, MAX_FAVORITE_EMBLEMS - existing.length);
  const validLocal = [...new Set(localIds.filter((id) => uuid.safeParse(id).success && !existingSet.has(id)))].slice(0, remaining);

  if (validLocal.length > 0) {
    const known = await db.select({ id: flagEmblems.id }).from(flagEmblems).where(inArray(flagEmblems.id, validLocal));
    const knownSet = new Set(known.map((row) => row.id));
    const toInsert = validLocal.filter((id) => knownSet.has(id));
    if (toInsert.length > 0) {
      const now = Date.now();
      await db
        .insert(emblemFavorites)
        .values(
          toInsert.map((emblemId, index) => ({
            userId,
            emblemId,
            // Preserve the local list's recency order (index 0 newest).
            createdAt: new Date(now - index),
          })),
        )
        .onConflictDoNothing();
      return getFavoriteEmblemIds();
    }
  }

  return existing;
}

/** Favorites or unfavorites an emblem for the signed-in user. */
export async function setEmblemFavorite(
  emblemId: string,
  favorite: boolean,
): Promise<{ success: true; favorite: boolean } | { success: false; message: string }> {
  if (!uuid.safeParse(emblemId).success) return { success: false, message: 'Invalid emblem.' };
  const userId = await signedInUserId();
  if (!userId) return { success: false, message: 'Sign in first.' };

  if (!favorite) {
    await db
      .delete(emblemFavorites)
      .where(and(eq(emblemFavorites.userId, userId), eq(emblemFavorites.emblemId, emblemId)));
    return { success: true, favorite: false };
  }

  const [emblem] = await db.select({ id: flagEmblems.id }).from(flagEmblems).where(eq(flagEmblems.id, emblemId)).limit(1);
  if (!emblem) return { success: false, message: 'Emblem not found.' };

  const [already] = await db
    .select({ emblemId: emblemFavorites.emblemId })
    .from(emblemFavorites)
    .where(and(eq(emblemFavorites.userId, userId), eq(emblemFavorites.emblemId, emblemId)))
    .limit(1);
  if (already) return { success: true, favorite: true };

  const [{ total }] = await db
    .select({ total: count() })
    .from(emblemFavorites)
    .where(eq(emblemFavorites.userId, userId));
  if (total >= MAX_FAVORITE_EMBLEMS) {
    return { success: false, message: `You can favorite up to ${MAX_FAVORITE_EMBLEMS} emblems.` };
  }

  await db.insert(emblemFavorites).values({ userId, emblemId }).onConflictDoNothing();
  return { success: true, favorite: true };
}
