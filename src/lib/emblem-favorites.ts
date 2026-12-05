import { emblemSearchScore } from './emblem-search';

export const FAVORITE_EMBLEMS_STORAGE_KEY = 'vexilo-favorite-emblems';
export const MAX_FAVORITE_EMBLEMS = 500;

/** Deduplicates and caps a list of emblem IDs, preserving order (most recent first). */
export function normalizeFavoriteEmblemIds(value: unknown, limit = MAX_FAVORITE_EMBLEMS): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
    if (result.length >= limit) break;
  }
  return result;
}

/**
 * Adds an emblem ID to the front of the list or removes it.
 * When `desired` is omitted, flips whether the ID is present.
 */
export function setFavoriteEmblemId(ids: string[], emblemId: string, desired?: boolean): string[] {
  const exists = ids.includes(emblemId);
  const next = desired ?? !exists;
  if (next) {
    if (exists) return ids;
    return [emblemId, ...ids].slice(0, MAX_FAVORITE_EMBLEMS);
  }
  if (!exists) return ids;
  return ids.filter((id) => id !== emblemId);
}

/** Applies optimistic toggles made while a server fetch was in flight on top of server IDs. */
export function applyFavoriteOverrides(baseIds: string[], overrides: Map<string, boolean>): string[] {
  let result = normalizeFavoriteEmblemIds(baseIds);
  for (const [id, favorite] of overrides) {
    result = setFavoriteEmblemId(result, id, favorite);
  }
  return result;
}

type OrderableEmblem = {
  id: string;
  name: string;
  names: string[];
  tags?: string[];
  rank?: number;
  copies: number;
};

/**
 * Returns favorited emblems in most-recently-favorited-first order.
 * When a search query is active, filters and ranks by search match first, then favorite recency.
 */
export function orderFavoriteEmblems<T extends OrderableEmblem>(
  emblems: T[],
  favoriteIds: string[],
  query: string,
): T[] {
  if (favoriteIds.length === 0 || emblems.length === 0) return [];
  const order = new Map(favoriteIds.map((id, index) => [id, index]));
  const favorites = emblems.filter((emblem) => order.has(emblem.id));
  const q = query.trim();
  if (!q) {
    return favorites.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }
  return favorites
    .map((emblem) => ({ emblem, score: emblemSearchScore(emblem, q) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || (order.get(a.emblem.id) ?? 0) - (order.get(b.emblem.id) ?? 0))
    .map((item) => item.emblem);
}
