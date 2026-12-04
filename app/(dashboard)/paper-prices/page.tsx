'use client';

import React from 'react';
import { useApi } from '@/lib/useApi';
import { useProfile } from '@/lib/useProfile';
import { shopApi, ApiError, type KioskRow, type PriceGridRow } from '@/lib/api';
import { currency } from '@/lib/format';
import {
  canSetPrices,
  collectRateChanges,
  countChanged,
  effectivePrice,
  groupPriceGrid,
  priceToInput,
  type PaperPriceRow,
  type PriceCell,
} from '@/lib/paperPricing';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  inputClass,
  PageHeader,
  SkeletonRows,
  Toast,
} from '@/components/ui';
import { ViewOnlyNote } from '@/components/PaperLoadouts';

/** Key for one editable cell: its paper type and colour mode. */
const cellKey = (paperType: string, colorMode: 'bw' | 'color') => `${paperType}:${colorMode}`;

/**
 * What a shop charges per page, for each paper type in black and white and in
 * colour.
 *
 * The shop-wide prices apply everywhere. A QR point can have its own price for
 * a cell: pick it from the list and the grid shows what that point charges.
 * Changes apply straight away to new jobs; a price already quoted to a customer
 * does not move.
 */
export default function PaperPricesPage() {
  const profile = useProfile();
  const canEdit = canSetPrices(profile?.permissions);

  const kiosks = useApi<{ kiosks: KioskRow[] }>('/kiosks');
  const [kioskId, setKioskId] = React.useState('');
  const atKiosk = kioskId !== '';

  const grid = useApi<PriceGridRow[]>(`/shop/prices${kioskQuery(kioskId)}`, [kioskId]);
  const rows = React.useMemo(() => groupPriceGrid(grid.data ?? []), [grid.data]);

  // The editable values, keyed by cell. Rebuilt whenever a grid arrives.
  const [draft, setDraft] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  React.useEffect(() => {
    if (!grid.data) return;
    const next: Record<string, string> = {};
    for (const row of grid.data) {
      next[cellKey(row.paperType, row.colorMode)] = priceToInput(effectivePrice(row, atKiosk));
    }
    setDraft(next);
    setError(null);
    // `atKiosk` changes together with `grid.data` for a new selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid.data]);

  const cells: PriceCell[] = React.useMemo(() => buildCells(rows, grid.data ?? [], atKiosk, draft), [rows, grid.data, atKiosk, draft]);
  const changed = countChanged(cells);

  function chooseKiosk(next: string) {
    if (changed > 0 && !confirm('Discard the prices you have not saved?')) return;
    setKioskId(next);
    setError(null);
  }

  async function save() {
    const result = collectRateChanges(cells);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await shopApi.setPrices(kioskId || null, result.rates);
      setToast({ message: 'Prices saved. They apply to new jobs from now.', tone: 'success' });
      grid.reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the prices. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const kioskList = kiosks.data?.kiosks ?? [];
  const selectedKiosk = kioskList.find((k) => k.id === kioskId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paper prices"
        subtitle="What customers pay per page, by paper type and colour"
      />

      {!canEdit && profile && (
        <ViewOnlyNote>Owners and managers can change these prices.</ViewOnlyNote>
      )}

      <Card>
        <CardHeader
          title={atKiosk ? `Prices at ${selectedKiosk?.name ?? 'this QR point'}` : 'Shop-wide prices'}
          subtitle={
            atKiosk
              ? 'A price set here applies at this QR point only. Blank cells use the shop-wide price.'
              : 'Applies at every QR point, unless a QR point has its own price.'
          }
          action={
            kioskList.length > 0 ? (
              <div className="w-48">
                <Field label="Show prices for" htmlFor="kiosk-select">
                  <select
                    id="kiosk-select"
                    value={kioskId}
                    onChange={(e) => chooseKiosk(e.target.value)}
                    className={`${inputClass} text-sm`}
                  >
                    <option value="">Shop-wide</option>
                    {kioskList.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            ) : undefined
          }
        />

        {grid.error ? (
          <ErrorState message={grid.error} onRetry={grid.reload} />
        ) : grid.loading || !grid.data ? (
          // Also while switching QR point: the last grid must not show under the new name.
          <SkeletonRows rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState title="No paper types yet" message="MPRNT sets up the paper your printers can use." />
        ) : (
          <div className="border-t border-border/70 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-text-muted">
                  <th scope="col" className="px-4 py-3 sm:px-5">Paper</th>
                  <th scope="col" className="px-4 py-3 sm:px-5">Black &amp; white, per page</th>
                  <th scope="col" className="px-4 py-3 sm:px-5">Colour, per page</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <PaperRowCells
                    key={row.paperType}
                    row={row}
                    atKiosk={atKiosk}
                    draft={draft}
                    canEdit={canEdit && !busy}
                    onChange={(key, value) => setDraft((d) => ({ ...d, [key]: value }))}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {error && (
          <p role="alert" className="border-t border-border/70 px-4 py-3 text-sm text-error sm:px-5">
            {error}
          </p>
        )}

        {canEdit && !grid.loading && rows.length > 0 && !grid.error && (
          <div className="flex flex-col-reverse gap-3 border-t border-border/70 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <p className="text-sm text-text-muted" aria-live="polite">
              {changed === 0
                ? 'No changes to save.'
                : `${changed} ${changed === 1 ? 'price' : 'prices'} changed. They apply straight away.`}
            </p>
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button
                variant="secondary"
                onClick={() => grid.data && setDraft(initialDraft(grid.data, atKiosk))}
                disabled={changed === 0 || busy}
              >
                Undo changes
              </Button>
              <Button variant="primary" onClick={save} disabled={changed === 0 || busy}>
                {busy ? 'Saving…' : 'Save prices'}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {toast && <Toast message={toast.message} tone={toast.tone} onDismiss={() => setToast(null)} />}
    </div>
  );
}

function kioskQuery(kioskId: string): string {
  return kioskId ? `?kioskId=${encodeURIComponent(kioskId)}` : '';
}

function initialDraft(grid: PriceGridRow[], atKiosk: boolean): Record<string, string> {
  const next: Record<string, string> = {};
  for (const row of grid) next[cellKey(row.paperType, row.colorMode)] = priceToInput(effectivePrice(row, atKiosk));
  return next;
}

/** Pairs every grid cell with what it held when loaded and what is typed now. */
function buildCells(
  rows: PaperPriceRow[],
  grid: PriceGridRow[],
  atKiosk: boolean,
  draft: Record<string, string>
): PriceCell[] {
  const original = initialDraft(grid, atKiosk);
  return rows.flatMap((row) =>
    (['bw', 'color'] as const).map((colorMode) => {
      const key = cellKey(row.paperType, colorMode);
      return {
        paperType: row.paperType,
        label: row.label,
        colorMode,
        original: original[key] ?? '',
        draft: draft[key] ?? '',
      };
    })
  );
}

function PaperRowCells({
  row,
  atKiosk,
  draft,
  canEdit,
  onChange,
}: {
  row: PaperPriceRow;
  atKiosk: boolean;
  draft: Record<string, string>;
  canEdit: boolean;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <tr>
      <th scope="row" className="px-4 py-3 text-left align-top sm:px-5">
        <p className="font-medium text-text">{row.label}</p>
        <p className="text-xs font-normal text-text-muted">
          {row.paperSize.toUpperCase()} · {row.finish}
        </p>
      </th>
      {(['bw', 'color'] as const).map((colorMode) => {
        const source = colorMode === 'bw' ? row.bw : row.color;
        const key = cellKey(row.paperType, colorMode);
        const label = `${row.label}, ${colorMode === 'bw' ? 'black and white' : 'colour'}`;
        const overridden = atKiosk && source?.kioskPrice != null;
        return (
          <td key={colorMode} className="px-4 py-3 align-top sm:px-5">
            <label htmlFor={`price-${key}`} className="sr-only">
              {label} price per page
            </label>
            <div className="relative w-32">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-text-muted" aria-hidden="true">
                ₹
              </span>
              <input
                id={`price-${key}`}
                type="number"
                inputMode="decimal"
                min={0}
                max={1000}
                step="0.01"
                className={`${inputClass} pl-7 tabular`}
                value={draft[key] ?? ''}
                placeholder={atKiosk ? 'Shop price' : 'Not set'}
                onChange={(e) => onChange(key, e.target.value)}
                disabled={!canEdit}
              />
            </div>
            {atKiosk && source && (
              <p className="mt-1 text-xs text-text-muted">
                Shop: {source.shopPrice === null ? 'not set' : currency(source.shopPrice)}
                {overridden && <span className="font-semibold text-accent"> · set here</span>}
              </p>
            )}
          </td>
        );
      })}
    </tr>
  );
}
