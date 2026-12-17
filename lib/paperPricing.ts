/**
 * Pure logic for the printer-paper and paper-price screens. No React and no
 * API imports at runtime (types only), so it runs under `node --test` as well
 * as in the browser.
 *
 * The permission checks here only decide whether a control is enabled. The
 * backend checks the same permissions on every write.
 */

import type { ColorMode, PrinterLoadout, PriceGridRow, PriceRate, PriceSides, PriceTier } from './api';

/** Sanity ceiling per page, matching the backend. */
export const MAX_PRICE_PER_PAGE = 1000;

/** Managers and owners may change which paper a printer has loaded. */
export function canManageLoadouts(permissions: readonly string[] | undefined): boolean {
  return Boolean(permissions?.includes('printers:manage'));
}

/** Owners and managers may change the shop's prices. */
export function canSetPrices(permissions: readonly string[] | undefined): boolean {
  return Boolean(permissions?.includes('shop:pricing:write'));
}

/** Paper type codes that are on for this printer, in catalogue order. */
export function enabledCodes(loadouts: readonly PrinterLoadout[]): string[] {
  return loadouts.filter((l) => l.enabled).map((l) => l.paperTypeCode);
}

/** True when both lists hold the same codes, ignoring order. */
export function sameCodes(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((code) => set.has(code)) && set.size === new Set(b).size;
}

/** Adds or removes one code, returning a new list. */
export function toggleCode(selected: readonly string[], code: string): string[] {
  return selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code];
}

/** One paper type as one row of the grid, with its two colour modes side by side. */
export interface PaperPriceRow {
  paperType: string;
  label: string;
  paperSize: string;
  finish: string;
  bw: PriceGridRow | undefined;
  color: PriceGridRow | undefined;
}

/** Groups the flat grid from the API into one row per paper type, in API order. */
export function groupPriceGrid(rows: readonly PriceGridRow[]): PaperPriceRow[] {
  const byType = new Map<string, PaperPriceRow>();
  for (const row of rows) {
    let entry = byType.get(row.paperType);
    if (!entry) {
      entry = {
        paperType: row.paperType,
        label: row.label,
        paperSize: row.paperSize,
        finish: row.finish,
        bw: undefined,
        color: undefined,
      };
      byType.set(row.paperType, entry);
    }
    if (row.colorMode === 'bw') entry.bw = row;
    else entry.color = row;
  }
  return [...byType.values()];
}

/** Key for one editable set: paper type, colour mode and sides. */
export function priceCellKey(paperType: string, colorMode: ColorMode, sides: PriceSides): string {
  return `${paperType}:${colorMode}:${sides}`;
}

/**
 * The bands in force for one set, as the customer sees them. At a QR point, its own
 * bands win over the shop-wide ones, as a whole set. Empty when nothing is set.
 */
export function effectiveTiers(row: PriceGridRow, atKiosk: boolean, sides: PriceSides = 'single'): PriceTier[] {
  if (sides === 'double') {
    return atKiosk && row.kioskDoubleTiers.length > 0 ? row.kioskDoubleTiers : row.shopDoubleTiers;
  }
  return atKiosk && row.kioskTiers.length > 0 ? row.kioskTiers : row.shopTiers;
}

/** One row of bands as typed. The first row's "from" is always 1 and is not typed. */
export interface BandDraft {
  from: string;
  price: string;
}

/** The band rows to show for a set: its bands, or one empty row when nothing is set. */
export function bandsFromTiers(tiers: readonly PriceTier[]): BandDraft[] {
  if (tiers.length === 0) return [{ from: '1', price: '' }];
  return tiers.map((t) => ({ from: String(t.minUnits), price: String(t.pricePerUnit) }));
}

/** A new row for the shopkeeper to fill in: the band starts and the price are both blank. */
export function emptyBand(): BandDraft {
  return { from: '', price: '' };
}

/** Whether a set's band rows differ from what was loaded. */
export function bandsChanged(a: readonly BandDraft[], b: readonly BandDraft[]): boolean {
  return JSON.stringify(normalise(a)) !== JSON.stringify(normalise(b));
}

function normalise(bands: readonly BandDraft[]) {
  return bands.map((b) => ({ from: b.from.trim(), price: b.price.trim() }));
}

export type BandsResult =
  | { ok: true; tiers: PriceTier[] | null }
  | { ok: false; error: string };

/**
 * Reads the typed band rows into bands to save. Nothing typed at all means the set is
 * not being set, and returns null. Otherwise the first band needs a price, and each
 * further band needs a start above the one before it and a price. Any problem is named.
 */
export function tiersFromBands(bands: readonly BandDraft[], label = 'This price'): BandsResult {
  // The first row's start is fixed at 1, so only its price says whether anything is typed.
  const typed = bands.some((b, i) => (i === 0 ? b.price.trim() !== '' : b.from.trim() !== '' || b.price.trim() !== ''));
  if (!typed) return { ok: true, tiers: null };

  const tiers: PriceTier[] = [];
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i];
    const priceText = band.price.trim();
    const fromText = band.from.trim();

    if (i === 0) {
      if (priceText === '') return { ok: false, error: `${label}: enter the price from 1.` };
    } else if (fromText === '' && priceText === '') {
      continue; // an empty spare row: nothing to save
    }

    const price = parsePrice(priceText);
    if (!price.ok) return { ok: false, error: `${label}, from ${i === 0 ? 1 : fromText || '?'}: ${price.error}` };

    let minUnits = 1;
    if (i > 0) {
      if (!/^\d+$/.test(fromText)) {
        return { ok: false, error: `${label}: the band start must be a whole number, such as 10.` };
      }
      minUnits = Number(fromText);
      const previous = tiers[tiers.length - 1]?.minUnits ?? 1;
      if (minUnits <= previous) {
        return { ok: false, error: `${label}: each band must start higher than the one before (${minUnits} is not above ${previous}).` };
      }
    }
    tiers.push({ minUnits, pricePerUnit: price.value });
  }
  return { ok: true, tiers };
}

/**
 * Notes about a band set that the shopkeeper may want to check. They never stop a save:
 * the shop sets the prices it wants. The one worth flagging is when a bigger job would
 * cost less than the job just under it, under the cliff rule.
 */
export function bandWarnings(tiers: readonly PriceTier[], unit: 'page' | 'sheet'): string[] {
  const warnings: string[] = [];
  for (let i = 1; i < tiers.length; i++) {
    const before = tiers[i - 1];
    const after = tiers[i];
    const justUnder = after.minUnits - 1;
    const costBefore = justUnder * before.pricePerUnit;
    const costAfter = after.minUnits * after.pricePerUnit;
    if (costAfter < costBefore) {
      warnings.push(
        `A job of ${after.minUnits} ${unit}s costs ${money(costAfter)}, less than a job of ${justUnder} ${unit}s at ${money(costBefore)}.`
      );
    }
  }
  return warnings;
}

function money(value: number): string {
  return `₹${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

/** One editable set: what it held when loaded, and what is typed now. */
export interface PriceCell {
  paperType: string;
  label: string;
  colorMode: ColorMode;
  printSides: PriceSides;
  original: BandDraft[];
  draft: BandDraft[];
}

export type RateChanges =
  | { ok: true; rates: PriceRate[] }
  | { ok: false; error: string; cell: { paperType: string; colorMode: ColorMode; printSides: PriceSides } };

/**
 * The rates to send for the sets that changed. A changed set is sent whole, every band
 * of it, so the set replaces the one in force. Unchanged sets are left out. A set that
 * was set and is now emptied cannot be cleared, so it is refused and named.
 */
export function collectRateChanges(cells: readonly PriceCell[]): RateChanges {
  const rates: PriceRate[] = [];
  for (const cell of cells) {
    if (!bandsChanged(cell.original, cell.draft)) continue;
    const name = `${cell.label} ${cell.colorMode === 'bw' ? 'black and white' : 'colour'}, ${
      cell.printSides === 'double' ? 'two-sided, per sheet' : 'one-sided, per page'
    }`;
    const result = tiersFromBands(cell.draft, name);
    if (!result.ok) {
      return { ok: false, error: result.error, cell: { paperType: cell.paperType, colorMode: cell.colorMode, printSides: cell.printSides } };
    }
    if (result.tiers === null) {
      return {
        ok: false,
        error: `${name}: a price set cannot be cleared. Enter a new price instead.`,
        cell: { paperType: cell.paperType, colorMode: cell.colorMode, printSides: cell.printSides },
      };
    }
    for (const tier of result.tiers) {
      rates.push({
        paperType: cell.paperType,
        colorMode: cell.colorMode,
        printSides: cell.printSides,
        minUnits: tier.minUnits,
        pricePerPage: tier.pricePerUnit,
      });
    }
  }
  return { ok: true, rates };
}

/** How many sets differ from what was loaded. */
export function countChanged(cells: readonly PriceCell[]): number {
  return cells.filter((c) => bandsChanged(c.original, c.draft)).length;
}

/** A value as it sits in a price input. Empty when nothing is set. */
export function priceToInput(value: number | null): string {
  return value === null ? '' : String(value);
}

export type PriceParse = { ok: true; value: number } | { ok: false; error: string };

/**
 * Reads a price typed by a person. Accepts whole rupees and up to two decimal
 * places, from 0 to MAX_PRICE_PER_PAGE. Anything else is refused with a reason
 * that can be shown beside the field.
 */
export function parsePrice(raw: string): PriceParse {
  const text = raw.trim();
  if (text === '') return { ok: false, error: 'Enter a price.' };
  if (!/^(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(text)) {
    return { ok: false, error: 'Use a number with at most two decimal places, such as 2 or 1.50.' };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value > MAX_PRICE_PER_PAGE) {
    return { ok: false, error: `Keep each price at ${MAX_PRICE_PER_PAGE} or less.` };
  }
  return { ok: true, value };
}
