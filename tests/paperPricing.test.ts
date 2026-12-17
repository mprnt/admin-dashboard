import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bandsFromTiers,
  bandWarnings,
  canManageLoadouts,
  canSetPrices,
  collectRateChanges,
  countChanged,
  effectiveTiers,
  enabledCodes,
  groupPriceGrid,
  MAX_PRICE_PER_PAGE,
  parsePrice,
  sameCodes,
  tiersFromBands,
  toggleCode,
  type PriceCell,
} from '../lib/paperPricing.ts';

// ---------------------------------------------------------------------------
// Permissions: these only enable controls. The backend checks the same ones.
// ---------------------------------------------------------------------------

test('loadouts are editable only with printers:manage', () => {
  assert.equal(canManageLoadouts(['printers:read']), false, 'viewer');
  assert.equal(canManageLoadouts(['printers:read', 'printers:manage']), true, 'manager');
  assert.equal(canManageLoadouts(undefined), false, 'no profile yet');
  assert.equal(canManageLoadouts([]), false);
});

test('prices are editable only with shop:pricing:write', () => {
  assert.equal(canSetPrices(['pricing:read']), false, 'viewer');
  assert.equal(canSetPrices(['pricing:read', 'shop:pricing:write']), true, 'manager');
  // printers:manage alone does not let someone change prices.
  assert.equal(canSetPrices(['printers:manage']), false);
  assert.equal(canSetPrices(undefined), false);
});

// ---------------------------------------------------------------------------
// Loadouts
// ---------------------------------------------------------------------------

const loadout = (code: string, enabled: boolean) => ({
  paperTypeCode: code,
  label: code,
  paperSize: 'a4',
  finish: 'plain',
  enabled,
});

test('enabledCodes keeps only the on paper types, in order', () => {
  const list = [loadout('A4_PLAIN', true), loadout('A4_GLOSSY', false), loadout('A3_MATTE', true)];
  assert.deepEqual(enabledCodes(list), ['A4_PLAIN', 'A3_MATTE']);
  assert.deepEqual(enabledCodes([]), []);
});

test('sameCodes ignores order and detects any difference', () => {
  assert.equal(sameCodes(['A4_PLAIN', 'A3_PLAIN'], ['A3_PLAIN', 'A4_PLAIN']), true);
  assert.equal(sameCodes(['A4_PLAIN'], []), false);
  assert.equal(sameCodes(['A4_PLAIN'], ['A4_GLOSSY']), false);
  assert.equal(sameCodes([], []), true);
});

test('toggleCode adds a missing code and removes a present one, without mutating', () => {
  const before = ['A4_PLAIN'];
  assert.deepEqual(toggleCode(before, 'A4_MATTE'), ['A4_PLAIN', 'A4_MATTE']);
  assert.deepEqual(toggleCode(before, 'A4_PLAIN'), []);
  assert.deepEqual(before, ['A4_PLAIN'], 'input is not mutated');
});

// ---------------------------------------------------------------------------
// Price grid
// ---------------------------------------------------------------------------

const tier = (minUnits: number, pricePerUnit: number) => ({ minUnits, pricePerUnit });

/** A grid row with the one-sided bands given (empty when not set). */
const cell = (
  paperType: string,
  colorMode: 'bw' | 'color',
  shopPrice: number | null,
  kioskPrice: number | null = null
) => ({
  paperType,
  label: paperType.replace('_', ' ').toLowerCase(),
  paperSize: paperType.startsWith('A3') ? 'a3' : 'a4',
  finish: 'plain',
  colorMode,
  shopTiers: shopPrice === null ? [] : [tier(1, shopPrice)],
  kioskTiers: kioskPrice === null ? [] : [tier(1, kioskPrice)],
  shopDoubleTiers: [] as Array<{ minUnits: number; pricePerUnit: number }>,
  kioskDoubleTiers: [] as Array<{ minUnits: number; pricePerUnit: number }>,
});

test('groupPriceGrid puts both colour modes of a paper type on one row, in API order', () => {
  const rows = groupPriceGrid([
    cell('A4_PLAIN', 'bw', 2),
    cell('A4_PLAIN', 'color', 5),
    cell('A3_PLAIN', 'bw', 4),
    cell('A3_PLAIN', 'color', null),
  ]);
  assert.deepEqual(rows.map((r) => r.paperType), ['A4_PLAIN', 'A3_PLAIN']);
  assert.deepEqual(rows[0]!.bw?.shopTiers, [tier(1, 2)]);
  assert.deepEqual(rows[1]!.color?.shopTiers, []);
});

test('effectiveTiers: a QR point with its own bands wins as a whole set, only at that point', () => {
  const overridden = cell('A4_PLAIN', 'bw', 2, 3);
  const inherited = cell('A4_PLAIN', 'color', 5, null);

  assert.deepEqual(effectiveTiers(overridden, true), [tier(1, 3)]);
  assert.deepEqual(effectiveTiers(overridden, false), [tier(1, 2)], 'shop-wide view ignores it');
  assert.deepEqual(effectiveTiers(inherited, true), [tier(1, 5)], 'no override: shop bands');
  assert.deepEqual(effectiveTiers(cell('A4_PLAIN', 'bw', null), true), [], 'nothing set');
});

test('effectiveTiers: two-sided bands are per sheet and kept apart from one-sided', () => {
  const row = { ...cell('A4_PLAIN', 'bw', 5, null), shopDoubleTiers: [tier(1, 8), tier(8, 7)] };
  assert.deepEqual(effectiveTiers(row, false, 'double'), [tier(1, 8), tier(8, 7)]);
  assert.deepEqual(effectiveTiers(row, false, 'single'), [tier(1, 5)]);
});

test('bandsFromTiers shows one empty row when nothing is set, so the boxes start blank', () => {
  assert.deepEqual(bandsFromTiers([]), [{ from: '1', price: '' }]);
  assert.deepEqual(bandsFromTiers([tier(1, 2), tier(10, 1)]), [
    { from: '1', price: '2' },
    { from: '10', price: '1' },
  ]);
});

test('tiersFromBands: blank means not set; otherwise the first price is needed and starts must rise', () => {
  assert.deepEqual(tiersFromBands([{ from: '1', price: '' }]), { ok: true, tiers: null });
  assert.deepEqual(tiersFromBands([{ from: '1', price: '2' }, { from: '10', price: '1' }]), {
    ok: true,
    tiers: [tier(1, 2), tier(10, 1)],
  });
  const noFirst = tiersFromBands([{ from: '1', price: '' }, { from: '10', price: '1' }]);
  assert.equal(noFirst.ok, false);
  const notRising = tiersFromBands([{ from: '1', price: '2' }, { from: '1', price: '1' }]);
  assert.equal(notRising.ok, false);
  const badStart = tiersFromBands([{ from: '1', price: '2' }, { from: 'ten', price: '1' }]);
  assert.equal(badStart.ok, false);
});

test('bandWarnings flags a bigger job that costs less than the one under it, without blocking', () => {
  // 9 pages at 5 = 45, but 10 pages at 3 = 30: the warning names both.
  const warnings = bandWarnings([tier(1, 5), tier(10, 3)], 'page');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /10 pages costs ₹30, less than a job of 9 pages at ₹45/);
  // 2 then 1 at 10: 10 pages = 10, 9 pages = 18, so the bigger job is cheaper here too.
  assert.equal(bandWarnings([tier(1, 2), tier(10, 1)], 'page').length, 1);
  // 5 then 3 at 10: 10 x 3 = 30 >= 9 x 5 = 45? no, that is cheaper, flagged. A rise is fine.
  assert.equal(bandWarnings([tier(1, 3), tier(10, 5)], 'sheet').length, 0);
});

test('parsePrice accepts whole and two-decimal prices in range', () => {
  assert.deepEqual(parsePrice('2'), { ok: true, value: 2 });
  assert.deepEqual(parsePrice(' 1.50 '), { ok: true, value: 1.5 });
  assert.deepEqual(parsePrice('0'), { ok: true, value: 0 });
  assert.deepEqual(parsePrice('.5'), { ok: true, value: 0.5 });
  assert.deepEqual(parsePrice(String(MAX_PRICE_PER_PAGE)), { ok: true, value: 1000 });
});

test('parsePrice refuses blanks, negatives, extra decimals, junk and anything over the ceiling', () => {
  for (const bad of ['', '   ', '-1', '1.234', '1e3', 'abc', '2.', '1,50', '1000.01', '1001']) {
    const result = parsePrice(bad);
    assert.equal(result.ok, false, `expected refusal for ${JSON.stringify(bad)}`);
  }
});

const bands = (...tiers: Array<[number, number]>) =>
  tiers.map(([from, price]) => ({ from: String(from), price: String(price) }));

const priceCell = (
  paperType: string,
  colorMode: 'bw' | 'color',
  original: Array<{ from: string; price: string }>,
  draft: Array<{ from: string; price: string }>,
  printSides: 'single' | 'double' = 'single'
): PriceCell => ({
  paperType,
  label: paperType.replace('_', ' ').toLowerCase(),
  colorMode,
  printSides,
  original,
  draft,
});

test('collectRateChanges sends every band of a changed set, and only changed sets', () => {
  const result = collectRateChanges([
    priceCell('A4_PLAIN', 'bw', bands([1, 2]), bands([1, 2])),
    priceCell('A4_PLAIN', 'color', bands([1, 5]), bands([1, 5], [10, 3])),
    priceCell('A3_GLOSSY', 'bw', bands([1, 0]).map((b) => ({ ...b, price: '' })), bands([1, 4.5])),
  ]);
  assert.deepEqual(result, {
    ok: true,
    rates: [
      { paperType: 'A4_PLAIN', colorMode: 'color', printSides: 'single', minUnits: 1, pricePerPage: 5 },
      { paperType: 'A4_PLAIN', colorMode: 'color', printSides: 'single', minUnits: 10, pricePerPage: 3 },
      { paperType: 'A3_GLOSSY', colorMode: 'bw', printSides: 'single', minUnits: 1, pricePerPage: 4.5 },
    ],
  });
});

test('collectRateChanges with nothing changed sends no rates', () => {
  assert.deepEqual(collectRateChanges([priceCell('A4_PLAIN', 'bw', bands([1, 2]), bands([1, 2]))]), {
    ok: true,
    rates: [],
  });
});

test('collectRateChanges stops the whole save on one bad changed set, and names it', () => {
  const result = collectRateChanges([
    priceCell('A4_PLAIN', 'bw', bands([1, 2]), bands([1, 3])),
    priceCell('A4_PLAIN', 'color', bands([1, 5]), bands([1, 'lots' as unknown as number])),
  ]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.cell.colorMode, 'color');
  assert.match(result.error, /^a4 plain colour, one-sided, per page, from 1: /);
});

test('an empty set left blank is not a change, so it cannot block a save', () => {
  const blank = [{ from: '1', price: '' }];
  assert.deepEqual(collectRateChanges([priceCell('A3_MATTE', 'color', blank, blank)]), { ok: true, rates: [] });
});

test('a set that was set cannot be cleared, and the save says so', () => {
  const result = collectRateChanges([priceCell('A4_PLAIN', 'bw', bands([1, 2]), [{ from: '1', price: '' }])]);
  assert.equal(result.ok, false);
});

test('countChanged counts sets that differ from what was loaded', () => {
  assert.equal(
    countChanged([
      priceCell('A4_PLAIN', 'bw', bands([1, 2]), bands([1, 2])),
      priceCell('A4_PLAIN', 'color', bands([1, 5]), bands([1, 7])),
      priceCell('A3_PLAIN', 'bw', [{ from: '1', price: '' }], bands([1, 1])),
    ]),
    2
  );
});
