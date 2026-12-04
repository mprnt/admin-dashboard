'use client';

import React from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/useApi';
import { useProfile } from '@/lib/useProfile';
import type { ShopPrinter } from '@/lib/api';
import { canManageLoadouts } from '@/lib/paperPricing';
import { Card, CardHeader, EmptyState, ErrorState, PageHeader, SkeletonRows } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { Pagination } from '@/components/Pagination';
import { LIST_BODY, LIST_CARD, LIST_PAGE, scrollListToTop } from '@/components/ListLayout';
import {
  LoadoutChips,
  ViewOnlyNote,
  usePrinterLoadouts,
  type LoadoutState,
} from '@/components/PaperLoadouts';

const PAGE_SIZE = 10;

/**
 * Every printer at the shop, and the paper each has loaded. A printer with paper
 * switched off is flagged, since jobs queue for paper that is not loaded.
 *
 * Owners and managers open a printer to change its paper. Viewers see the same
 * list with no way to change it.
 */
export default function PrinterPaperPage() {
  const profile = useProfile();
  const canEdit = canManageLoadouts(profile?.permissions);

  const printers = useApi<ShopPrinter[]>('/shop/printers');
  const [page, setPage] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);

  const all = printers.data ?? [];
  const pageCount = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  // Keep the page in range if the list shrinks under us.
  const current = Math.min(page, pageCount - 1);
  const shown = all.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const loadouts = usePrinterLoadouts(shown.map((p) => p.id));

  const goTo = (next: number) => {
    setPage(next);
    scrollListToTop(listRef.current);
  };

  return (
    <div className={LIST_PAGE}>
      <PageHeader
        title="Printer paper"
        subtitle="Which paper each printer has loaded. A customer can only pick paper that is on."
      />

      {!canEdit && profile && (
        <ViewOnlyNote>Owners and managers can change the paper loaded in each printer.</ViewOnlyNote>
      )}

      <Card as="section" className={LIST_CARD}>
        <CardHeader
          title="Printers"
          subtitle={printers.data ? `${all.length} ${all.length === 1 ? 'printer' : 'printers'} at your QR points` : undefined}
        />

        <div ref={listRef} className={LIST_BODY}>
          {printers.error ? (
            <ErrorState message={printers.error} onRetry={printers.reload} />
          ) : printers.loading && !printers.data ? (
            <SkeletonRows rows={3} />
          ) : all.length === 0 ? (
            <EmptyState
              title="No printers yet"
              message="MPRNT adds your printers. Once one is set up, its paper appears here."
              icon={<Icon name="printer" className="h-6 w-6" />}
            />
          ) : (
            <ul className="divide-y divide-border border-t border-border/70">
              {shown.map((p) => (
                <PrinterRow
                  key={p.id}
                  printer={p}
                  canEdit={canEdit}
                  state={loadouts.state[p.id]}
                  onRetry={loadouts.reload}
                />
              ))}
            </ul>
          )}
        </div>

        {all.length > PAGE_SIZE && (
          <Pagination
            page={current}
            pageSize={PAGE_SIZE}
            total={all.length}
            onChange={goTo}
            label="Printer pages"
          />
        )}
      </Card>
    </div>
  );
}

function PrinterRow({
  printer: p,
  canEdit,
  state,
  onRetry,
}: {
  printer: ShopPrinter;
  canEdit: boolean;
  state: LoadoutState | undefined;
  onRetry: () => void;
}) {
  const offCount = state?.loadouts?.filter((l) => !l.enabled).length ?? 0;

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-text">{p.name}</p>
        <p className="text-xs text-text-muted">
          {p.kioskName}
          {' · '}
          {p.supportsColor ? 'Colour' : 'Black and white only'}
          {' · '}
          {p.supportsDoubleSided ? 'double-sided' : 'single-sided only'}
        </p>

        <div className="mt-2.5">
          {state?.error ? (
            <p className="text-sm text-error">
              {state.error}{' '}
              <button type="button" className="font-semibold underline" onClick={onRetry}>
                Try again
              </button>
            </p>
          ) : state?.loadouts ? (
            <>
              <LoadoutChips loadouts={state.loadouts} />
              {offCount > 0 && (
                <p className="mt-1.5 text-xs text-text-muted">
                  {offCount} paper {offCount === 1 ? 'type' : 'types'} off
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-text-muted">Loading paper…</p>
          )}
        </div>
      </div>

      <Link
        href={`/printer-paper/${encodeURIComponent(p.id)}`}
        className="inline-flex min-h-[44px] flex-shrink-0 items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-text shadow-card hover:bg-surface-secondary sm:min-h-[38px]"
        aria-label={`${canEdit ? 'Edit paper for' : 'View paper for'} ${p.name}`}
      >
        {canEdit ? 'Edit paper' : 'View paper'}
      </Link>
    </li>
  );
}
