// Tests for page-match.js: which listed page the browser frame is showing,
// given an address with or without a query string.
import test from 'node:test';
import assert from 'node:assert';
import { matchPage } from './page-match.js';

const basket = { id: 'basket', path: '/basket?id=2' };
const cards = { id: 'cards', path: '/cards?name=esi&side=front' };
const line = { id: 'line', path: '/line' };
const home = { id: 'home', path: '/' };
const PAGES = [home, basket, line, cards];

test('the listed address is that page', () => {
  assert.deepStrictEqual(matchPage(PAGES, '/basket?id=2'), { page: basket, exact: basket });
  assert.deepStrictEqual(matchPage(PAGES, '/'), { page: home, exact: home });
});

test('the same query in another order is that page', () => {
  assert.deepStrictEqual(matchPage(PAGES, '/cards?side=front&name=esi'), { page: cards, exact: cards });
});

test('a fragment is ignored', () => {
  assert.deepStrictEqual(matchPage(PAGES, '/line#top'), { page: line, exact: line });
});

test('another query on a listed path lights that tab but is not that page', () => {
  assert.deepStrictEqual(matchPage(PAGES, '/basket?id=3'), { page: basket, exact: null });
  assert.deepStrictEqual(matchPage(PAGES, '/basket'), { page: basket, exact: null });
  assert.deepStrictEqual(matchPage(PAGES, '/line?time=09:00'), { page: line, exact: null });
});

test('several pages on one path: the one with no query lights', () => {
  const plain = { id: 'dash', path: '/dashboard' };
  const dela = { id: 'dela', path: '/dashboard?creator=dela' };
  const kj = { id: 'kj', path: '/dashboard?creator=kj' };
  assert.deepStrictEqual(matchPage([dela, plain, kj], '/dashboard?creator=ama'), { page: plain, exact: null });
  assert.deepStrictEqual(matchPage([dela, kj], '/dashboard?creator=ama'), { page: null, exact: null });
  assert.deepStrictEqual(matchPage([dela, kj], '/dashboard?creator=kj'), { page: kj, exact: kj });
});

test('an unlisted path or a non-path lights nothing', () => {
  assert.deepStrictEqual(matchPage(PAGES, '/secret'), { page: null, exact: null });
  assert.deepStrictEqual(matchPage(PAGES, 'basket?id=2'), { page: null, exact: null });
  assert.deepStrictEqual(matchPage(PAGES, null), { page: null, exact: null });
  assert.deepStrictEqual(matchPage(undefined, '/'), { page: null, exact: null });
});
