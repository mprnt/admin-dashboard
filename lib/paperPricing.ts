/**
 * Pure logic for the printer-paper and paper-price screens. No React and no
 * API imports at runtime (types only), so it runs under `node --test` as well
 * as in the browser.
 *
 * The permission checks here only decide whether a control is enabled. The
 * backend checks the same permissions on every write.
 */

import type { ColorMode, PrinterLoadout, PriceGridRow, PriceRate, PriceSides } from './api';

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

/** Key for one editable cell: paper type, colour mode and sides. */
export function priceCellKey(paperType: string, colorMode: ColorMode, sides: PriceSides): string {
  return `${paperType}:${colorMode}:${sides}`;
}

/**
 * The price a customer is quoted for one cell. At a QR point, its override
 * wins over the shop-wide rule; shop-wide, only the shop rule applies.
 */
export function effectivePrice(row: PriceGridRow, atKiosk: boolean, sides: PriceSides = 'single'): number | null {
  if (sides === 'double') {
    if (atKiosk) return row.kioskDoublePrice ?? row.shopDoublePrice ?? null;
    return row.shopDoublePrice ?? null;
  }
  if (atKiosk) return row.kioskPrice ?? row.shopPrice;
  return row.shopPrice;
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

/** One editable cell: what it held when loaded, and what is typed now. */
export interface PriceCell {
  paperType: string;
  label: string;
  colorMode: ColorMode;
  printSides: PriceSides;
  original: string;
  draft: string;
}

export type RateChanges =
  | { ok: true; rates: PriceRate[] }
  | { ok: false; error: string; cell: { paperType: string; colorMode: ColorMode; printSides: PriceSides } };

/**
 * The rates to send for the cells that changed. Unchanged cells are left out,
 * so saving one price does not write the others again. Any invalid changed
 * cell stops the whole save, so nothing is half-written.
 */
export function collectRateChanges(cells: readonly PriceCell[]): RateChanges {
  const rates: PriceRate[] = [];
  for (const cell of cells) {
    if (cell.draft.trim() === cell.original.trim()) continue;
    const parsed = parsePrice(cell.draft);
    if (!parsed.ok) {
      const name = `${cell.label} ${cell.colorMode === 'bw' ? 'black and white' : 'colour'}, ${
        cell.printSides === 'double' ? 'two-sided' : 'one-sided'
      }`;
      return {
        ok: false,
        error: `${name}: ${parsed.error}`,
        cell: { paperType: cell.paperType, colorMode: cell.colorMode, printSides: cell.printSides },
      };
    }
    rates.push({
      paperType: cell.paperType,
      colorMode: cell.colorMode,
      printSides: cell.printSides,
      pricePerPage: parsed.value,
    });
  }
  return { ok: true, rates };
}

/** How many cells differ from what was loaded. */
export function countChanged(cells: readonly PriceCell[]): number {
  return cells.filter((c) => c.draft.trim() !== c.original.trim()).length;
}
