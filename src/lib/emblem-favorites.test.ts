import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFavoriteOverrides,
  normalizeFavoriteEmblemIds,
  orderFavoriteEmblems,
  setFavoriteEmblemId,
} from './emblem-favorites';

test('normalizeFavoriteEmblemIds deduplicates, filters invalid items, and enforces limit', () => {
  assert.deepEqual(normalizeFavoriteEmblemIds(null), []);
  assert.deepEqual(normalizeFavoriteEmblemIds('not-an-array'), []);
  assert.deepEqual(normalizeFavoriteEmblemIds(['a', '', 42, 'b', 'a', null, 'c']), ['a', 'b', 'c']);
  assert.deepEqual(normalizeFavoriteEmblemIds(['a', 'b', 'c'], 2), ['a', 'b']);
});

test('setFavoriteEmblemId toggles and adds new favorites at the front', () => {
  assert.deepEqual(setFavoriteEmblemId(['b', 'c'], 'a'), ['a', 'b', 'c']);
  assert.deepEqual(setFavoriteEmblemId(['a', 'b', 'c'], 'b'), ['a', 'c']);
  assert.deepEqual(setFavoriteEmblemId(['a', 'b'], 'a', true), ['a', 'b']);
  assert.deepEqual(setFavoriteEmblemId(['a', 'b'], 'c', false), ['a', 'b']);
});

test('applyFavoriteOverrides merges in-flight toggles on top of server state', () => {
  const overrides = new Map<string, boolean>([
    ['b', false],
    ['d', true],
  ]);
  assert.deepEqual(applyFavoriteOverrides(['a', 'b', 'c'], overrides), ['d', 'a', 'c']);
});

test('orderFavoriteEmblems preserves favorite recency and supports search filtering', () => {
  const emblems = [
    { id: '1', name: 'Golden star', names: ['Vietnam'], tags: ['star'], rank: 10, copies: 5 },
    { id: '2', name: 'Bald eagle', names: ['United States'], tags: ['bird', 'eagle'], rank: 20, copies: 2 },
    { id: '3', name: 'Red star', names: ['Morocco'], tags: ['star'], rank: 30, copies: 9 },
    { id: '4', name: 'Crown', names: ['Spain'], tags: ['crown'], rank: 40, copies: 8 },
  ];

  // Without query, order follows favoriteIds (newest first), ignoring non-favorited emblems.
  assert.deepEqual(
    orderFavoriteEmblems(emblems, ['2', '1', '3', 'missing'], '').map((e) => e.id),
    ['2', '1', '3'],
  );

  // With query, matches rank by search score, breaking ties by favorite recency.
  assert.deepEqual(
    orderFavoriteEmblems(emblems, ['3', '2', '1'], 'star').map((e) => e.id),
    ['3', '1'],
  );
  assert.deepEqual(
    orderFavoriteEmblems(emblems, ['1', '3'], 'eagle').map((e) => e.id),
    [],
  );
});
