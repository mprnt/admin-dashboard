import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canManageLoadouts,
  canSetPrices,
  collectRateChanges,
  countChanged,
  effectivePrice,
  enabledCodes,
  groupPriceGrid,
  MAX_PRICE_PER_PAGE,
  parsePrice,
  priceToInput,
  sameCodes,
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
  shopPrice,
  kioskPrice,
});

test('groupPriceGrid puts both colour modes of a paper type on one row, in API order', () => {
  const rows = groupPriceGrid([
    cell('A4_PLAIN', 'bw', 2),
    cell('A4_PLAIN', 'color', 5),
    cell('A3_PLAIN', 'bw', 4),
    cell('A3_PLAIN', 'color', null),
  ]);
  assert.deepEqual(
    rows.map((r) => r.paperType),
    ['A4_PLAIN', 'A3_PLAIN']
  );
  assert.equal(rows[0]!.bw?.shopPrice, 2);
  assert.equal(rows[0]!.color?.shopPrice, 5);
  assert.equal(rows[1]!.color?.shopPrice, null);
});

test('effectivePrice: a kiosk override wins at that kiosk only', () => {
  const overridden = { ...cell('A4_PLAIN', 'bw', 2, 3) };
  const inherited = { ...cell('A4_PLAIN', 'color', 5, null) };

  assert.equal(effectivePrice(overridden, true), 3, 'override shown at the kiosk');
  assert.equal(effectivePrice(overridden, false), 2, 'shop-wide view ignores the override');
  assert.equal(effectivePrice(inherited, true), 5, 'no override: falls back to shop price');
  assert.equal(effectivePrice(cell('A4_PLAIN', 'bw', null), true), null, 'nothing set anywhere');
});

test('effectivePrice: two-sided prices are per sheet, with their own kiosk override', () => {
  const row = {
    ...cell('A4_PLAIN', 'bw', 5, null),
    shopDoublePrice: 8,
    kioskDoublePrice: null,
  };
  assert.equal(effectivePrice(row, false, 'double'), 8, 'shop two-sided price');
  assert.equal(effectivePrice(row, true, 'double'), 8, 'no kiosk override: shop two-sided price');
  assert.equal(effectivePrice({ ...row, kioskDoublePrice: 7 }, true, 'double'), 7, 'kiosk override');
  assert.equal(effectivePrice({ ...row, kioskDoublePrice: 7 }, false, 'double'), 8, 'shop view ignores it');
  assert.equal(effectivePrice(row, true, 'single'), 5, 'one-sided price is unchanged');
  assert.equal(effectivePrice({ ...row, shopDoublePrice: undefined }, false, 'double'), null, 'none set');
});

test('priceToInput shows an empty box for a missing price', () => {
  assert.equal(priceToInput(null), '');
  assert.equal(priceToInput(0), '0');
  assert.equal(priceToInput(1.5), '1.5');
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

const priceCell = (
  paperType: string,
  colorMode: 'bw' | 'color',
  original: string,
  draft: string,
  printSides: 'single' | 'double' = 'single'
): PriceCell => ({
  paperType,
  label: paperType.replace('_', ' ').toLowerCase(),
  colorMode,
  printSides,
  original,
  draft,
});

test('collectRateChanges sends only the cells that changed', () => {
  const result = collectRateChanges([
    priceCell('A4_PLAIN', 'bw', '2', '2'),
    priceCell('A4_PLAIN', 'color', '5', '6'),
    priceCell('A3_GLOSSY', 'bw', '', '4.5'),
  ]);
  assert.deepEqual(result, {
    ok: true,
    rates: [
      { paperType: 'A4_PLAIN', colorMode: 'color', printSides: 'single', pricePerPage: 6 },
      { paperType: 'A3_GLOSSY', colorMode: 'bw', printSides: 'single', pricePerPage: 4.5 },
    ],
  });
});

test('collectRateChanges with nothing changed sends no rates', () => {
  const result = collectRateChanges([priceCell('A4_PLAIN', 'bw', '2', '2')]);
  assert.deepEqual(result, { ok: true, rates: [] });
});

test('collectRateChanges stops the whole save on one bad changed cell, and names it', () => {
  const result = collectRateChanges([
    priceCell('A4_PLAIN', 'bw', '2', '3'),
    priceCell('A4_PLAIN', 'color', '5', 'lots'),
  ]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.cell.paperType, 'A4_PLAIN');
  assert.equal(result.cell.colorMode, 'color');
  assert.match(result.error, /^a4 plain colour, one-sided: /);
});

test('an unset cell left blank is not a change, so it cannot block a save', () => {
  const result = collectRateChanges([priceCell('A3_MATTE', 'color', '', '')]);
  assert.deepEqual(result, { ok: true, rates: [] });
});

test('countChanged counts cells that differ from what was loaded', () => {
  assert.equal(
    countChanged([
      priceCell('A4_PLAIN', 'bw', '2', '2'),
      priceCell('A4_PLAIN', 'color', '5', '7'),
      priceCell('A3_PLAIN', 'bw', '', '1'),
    ]),
    2
  );
});
