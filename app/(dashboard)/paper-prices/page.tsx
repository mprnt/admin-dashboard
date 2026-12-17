'use client';

import React from 'react';
import { useApi } from '@/lib/useApi';
import { useProfile } from '@/lib/useProfile';
import { shopApi, ApiError, type KioskRow, type PriceGridRow, type PriceSides } from '@/lib/api';
import {
  bandWarnings,
  bandsFromTiers,
  canSetPrices,
  collectRateChanges,
  countChanged,
  effectiveTiers,
  emptyBand,
  groupPriceGrid,
  priceCellKey,
  tiersFromBands,
  type BandDraft,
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

const SIDES: readonly PriceSides[] = ['single', 'double'];
const MODES = ['bw', 'color'] as const;
type Drafts = Record<string, BandDraft[]>;

/**
 * What a shop charges. Each paper type has four price sets: black and white or colour,
 * one side or two. A set is a list of bands. The first band starts at 1. A job is charged
 * at the band it reaches, for every page (or sheet, for two sides) in it, counted across
 * all its copies. Boxes start empty: nothing is priced until the shop types a price.
 */
export default function PaperPricesPage() {
  const profile = useProfile();
  const canEdit = canSetPrices(profile?.permissions);

  const kiosks = useApi<{ kiosks: KioskRow[] }>('/kiosks');
  const [kioskId, setKioskId] = React.useState('');
  const atKiosk = kioskId !== '';

  const grid = useApi<PriceGridRow[]>(`/shop/prices${kioskQuery(kioskId)}`, [kioskId]);
  const rows = React.useMemo(() => groupPriceGrid(grid.data ?? []), [grid.data]);

  const [drafts, setDrafts] = React.useState<Drafts>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  // Reload the drafts from the grid whenever a grid arrives or the QR point changes.
  React.useEffect(() => {
    if (!grid.data) return;
    setDrafts(initialDrafts(grid.data, atKiosk));
    setError(null);
    // atKiosk changes together with grid.data for a new selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid.data]);

  const original = React.useMemo(
    () => (grid.data ? initialDrafts(grid.data, atKiosk) : {}),
    [grid.data, atKiosk]
  );
  const cells: PriceCell[] = React.useMemo(
    () => buildCells(rows, original, drafts),
    [rows, original, drafts]
  );
  const changed = countChanged(cells);

  function chooseKiosk(next: string) {
    if (changed > 0 && !confirm('Discard the prices you have not saved?')) return;
    setKioskId(next);
    setError(null);
  }

  function setBand(key: string, index: number, patch: Partial<BandDraft>) {
    setDrafts((d) => ({
      ...d,
      [key]: (d[key] ?? []).map((b, i) => (i === index ? { ...b, ...patch } : b)),
    }));
  }

  function addBand(key: string) {
    setDrafts((d) => ({ ...d, [key]: [...(d[key] ?? []), emptyBand()] }));
  }

  function removeBand(key: string, index: number) {
    setDrafts((d) => ({ ...d, [key]: (d[key] ?? []).filter((_, i) => i !== index) }));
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
      <PageHeader title="Paper prices" subtitle="What customers pay, by paper type, colour and sides" />

      {!canEdit && profile && <ViewOnlyNote>Owners and managers can change these prices.</ViewOnlyNote>}

      <Card>
        <CardHeader
          title={atKiosk ? `Prices at ${selectedKiosk?.name ?? 'this QR point'}` : 'Shop-wide prices'}
          subtitle={
            atKiosk
              ? 'A price set here applies at this QR point only. A set left alone uses the shop-wide prices.'
              : 'Applies at every QR point, unless a QR point has its own prices.'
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

        <div className="border-t border-border/70 px-4 py-3 text-sm text-text-muted sm:px-5">
          <p>
            Each set is a list of bands. The first band starts at 1. A job is charged at the band
            it reaches, and that price applies to every page (or sheet, for two sides) in the job.
            Copies count: 5 pages for 2 copies is 10 pages.
          </p>
        </div>

        {grid.error ? (
          <ErrorState message={grid.error} onRetry={grid.reload} />
        ) : grid.loading || !grid.data ? (
          // Also while switching QR point: the last grid must not show under the new name.
          <SkeletonRows rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState title="No paper types yet" message="MPRNT sets up the paper your printers can use." />
        ) : (
          <div className="divide-y divide-border border-t border-border/70">
            {rows.map((row) => (
              <PaperSection
                key={row.paperType}
                row={row}
                atKiosk={atKiosk}
                drafts={drafts}
                canEdit={canEdit && !busy}
                onSetBand={setBand}
                onAddBand={addBand}
                onRemoveBand={removeBand}
              />
            ))}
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
                : `${changed} ${changed === 1 ? 'price set' : 'price sets'} changed. They apply straight away.`}
            </p>
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button
                variant="secondary"
                onClick={() => grid.data && setDrafts(initialDrafts(grid.data, atKiosk))}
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

/** The band rows for every set, as the grid has them at this level. */
function initialDrafts(grid: PriceGridRow[], atKiosk: boolean): Drafts {
  const next: Drafts = {};
  for (const row of grid) {
    for (const sides of SIDES) {
      next[priceCellKey(row.paperType, row.colorMode, sides)] = bandsFromTiers(effectiveTiers(row, atKiosk, sides));
    }
  }
  return next;
}

/** Pairs every set with what it held when loaded and what is typed now. */
function buildCells(rows: PaperPriceRow[], original: Drafts, drafts: Drafts): PriceCell[] {
  return rows.flatMap((row) =>
    MODES.flatMap((colorMode) =>
      SIDES.map((printSides) => {
        const key = priceCellKey(row.paperType, colorMode, printSides);
        return {
          paperType: row.paperType,
          label: row.label,
          colorMode,
          printSides,
          original: original[key] ?? [],
          draft: drafts[key] ?? [],
        };
      })
    )
  );
}

function PaperSection({
  row,
  atKiosk,
  drafts,
  canEdit,
  onSetBand,
  onAddBand,
  onRemoveBand,
}: {
  row: PaperPriceRow;
  atKiosk: boolean;
  drafts: Drafts;
  canEdit: boolean;
  onSetBand: (key: string, index: number, patch: Partial<BandDraft>) => void;
  onAddBand: (key: string) => void;
  onRemoveBand: (key: string, index: number) => void;
}) {
  return (
    <section className="p-4 sm:p-5" aria-labelledby={`paper-${row.paperType}`}>
      <h3 id={`paper-${row.paperType}`} className="font-medium text-text">
        {row.label}
      </h3>
      <p className="mb-4 text-xs text-text-muted">
        {row.paperSize.toUpperCase()} · {row.finish}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {MODES.flatMap((colorMode) =>
          SIDES.map((printSides) => (
            <BandSet
              key={priceCellKey(row.paperType, colorMode, printSides)}
              row={row}
              colorMode={colorMode}
              printSides={printSides}
              atKiosk={atKiosk}
              bands={drafts[priceCellKey(row.paperType, colorMode, printSides)] ?? []}
              canEdit={canEdit}
              onSetBand={onSetBand}
              onAddBand={onAddBand}
              onRemoveBand={onRemoveBand}
            />
          ))
        )}
      </div>
    </section>
  );
}

function BandSet({
  row,
  colorMode,
  printSides,
  atKiosk,
  bands,
  canEdit,
  onSetBand,
  onAddBand,
  onRemoveBand,
}: {
  row: PaperPriceRow;
  colorMode: 'bw' | 'color';
  printSides: PriceSides;
  atKiosk: boolean;
  bands: BandDraft[];
  canEdit: boolean;
  onSetBand: (key: string, index: number, patch: Partial<BandDraft>) => void;
  onAddBand: (key: string) => void;
  onRemoveBand: (key: string, index: number) => void;
}) {
  const key = priceCellKey(row.paperType, colorMode, printSides);
  const unit = printSides === 'double' ? 'sheet' : 'page';
  const title = `${colorMode === 'bw' ? 'Black and white' : 'Colour'}, ${printSides === 'double' ? 'two sides' : 'one side'}`;
  const source = colorMode === 'bw' ? row.bw : row.color;
  const inherits = atKiosk && source !== undefined && !hasOwnBands(source, printSides);
  const checked = bandsResult(bands, `${row.label} ${title.toLowerCase()}`);
  const warnings = checked.ok && checked.tiers ? bandWarnings(checked.tiers, unit) : [];

  return (
    <div className="rounded-[10px] border border-border/70 p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-text">{title}</p>
        <p className="text-xs text-text-muted">{printSides === 'double' ? 'Price per sheet' : 'Price per page'}</p>
      </div>

      {inherits && bands.length === 1 && bands[0].price === '' && (
        <p className="mb-3 text-xs text-text-muted">Not set here. The shop-wide prices apply.</p>
      )}

      <ul className="space-y-3">
        {bands.map((band, index) => (
          <li key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
            <div>
              {index === 0 ? (
                <p className="px-1 pb-1.5 text-xs text-text-muted">From 1 {unit}s</p>
              ) : (
                <label className="block">
                  <span className="mb-1 block px-1 text-xs text-text-muted">From ({unit}s)</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={2}
                    step={1}
                    className={`${inputClass} tabular`}
                    value={band.from}
                    placeholder="e.g. 10"
                    onChange={(e) => onSetBand(key, index, { from: e.target.value })}
                    disabled={!canEdit}
                    aria-label={`${row.label} ${title.toLowerCase()}: band ${index + 1} starts at`}
                  />
                </label>
              )}
            </div>
            <label className="block">
              <span className="mb-1 block px-1 text-xs text-text-muted">Price (₹)</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={1000}
                step="0.01"
                className={`${inputClass} tabular`}
                value={band.price}
                placeholder=""
                onChange={(e) => onSetBand(key, index, { price: e.target.value })}
                disabled={!canEdit}
                aria-label={`${row.label} ${title.toLowerCase()}: price for band ${index + 1}`}
              />
            </label>
            {index > 0 ? (
              <Button variant="secondary" onClick={() => onRemoveBand(key, index)} disabled={!canEdit}>
                Remove
              </Button>
            ) : (
              <span aria-hidden="true" />
            )}
          </li>
        ))}
      </ul>

      <div className="mt-3">
        <Button variant="secondary" onClick={() => onAddBand(key)} disabled={!canEdit}>
          Add a band
        </Button>
      </div>

      {!checked.ok && (
        <p role="alert" className="mt-3 text-xs text-error">
          {checked.error}
        </p>
      )}
      {warnings.map((w) => (
        <p key={w} className="mt-3 text-xs text-warning">
          Check: {w}
        </p>
      ))}
    </div>
  );
}

/** Whether a QR point has bands of its own for this set, so it does not inherit the shop's. */
function hasOwnBands(row: PriceGridRow, printSides: PriceSides): boolean {
  return printSides === 'double' ? row.kioskDoubleTiers.length > 0 : row.kioskTiers.length > 0;
}

function bandsResult(bands: BandDraft[], label: string) {
  return tiersFromBands(bands, label);
}
