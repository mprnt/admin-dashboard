'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useApi } from '@/lib/useApi';
import { useProfile } from '@/lib/useProfile';
import { shopApi, ApiError, type PrinterLoadout, type ShopPrinter } from '@/lib/api';
import {
  canManageLoadouts,
  enabledCodes,
  sameCodes,
  toggleCode,
} from '@/lib/paperPricing';
import { Button, Card, CardHeader, ErrorState, PageHeader, SkeletonRows, Toast } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { ViewOnlyNote } from '@/components/PaperLoadouts';

/**
 * Which paper types one printer has loaded. Each is switched on or off, and
 * nothing is written until Save. Saving replaces the whole set at once.
 *
 * Turning paper off does not cancel jobs already queued for it. They wait for
 * that paper to be loaded again, or are refunded at their deadline.
 */
export default function PrinterPaperEditPage() {
  const { printerId } = useParams<{ printerId: string }>();
  const profile = useProfile();
  const canEdit = canManageLoadouts(profile?.permissions);

  const printers = useApi<ShopPrinter[]>('/shop/printers');
  const loadouts = useApi<PrinterLoadout[]>(
    `/shop/printers/${encodeURIComponent(printerId)}/loadouts`,
    [printerId]
  );

  const printer = printers.data?.find((p) => p.id === printerId);

  // `saved` is what the printer has now; `draft` is what is switched on in the form.
  const [saved, setSaved] = React.useState<string[]>([]);
  const [draft, setDraft] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  React.useEffect(() => {
    if (!loadouts.data) return;
    const codes = enabledCodes(loadouts.data);
    setSaved(codes);
    setDraft(codes);
  }, [loadouts.data]);

  const dirty = !sameCodes(saved, draft);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const updated = await shopApi.setLoadouts(printerId, draft);
      const codes = enabledCodes(updated);
      setSaved(codes);
      setDraft(codes);
      setToast({ message: 'Paper saved', tone: 'success' });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the paper. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const missing = printers.data !== null && !printers.loading && !printer;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/printer-paper"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-text-muted hover:text-text sm:min-h-0"
        >
          <Icon name="chevronRight" className="h-4 w-4 rotate-180" />
          All printers
        </Link>
      </div>

      <PageHeader
        title={printer ? printer.name : 'Printer paper'}
        subtitle={printer ? `${printer.kioskName} · ${printer.supportsColor ? 'colour' : 'black and white only'}` : undefined}
      />

      {!canEdit && profile && (
        <ViewOnlyNote>Owners and managers can change the paper loaded in this printer.</ViewOnlyNote>
      )}

      <Card>
        <CardHeader
          title="Paper loaded"
          subtitle="Switch on the paper that is in this printer. Customers can only pick paper that is on."
        />

        {missing ? (
          <div className="p-4 sm:p-5">
            <ErrorState message="This printer is not at your shop." />
          </div>
        ) : loadouts.error ? (
          <ErrorState message={loadouts.error} onRetry={loadouts.reload} />
        ) : loadouts.loading && !loadouts.data ? (
          <SkeletonRows rows={4} />
        ) : loadouts.data ? (
          <ul className="divide-y divide-border border-t border-border/70">
            {loadouts.data.map((l) => {
              const on = draft.includes(l.paperTypeCode);
              return (
                <li key={l.paperTypeCode} className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <p id={`label-${l.paperTypeCode}`} className="font-medium text-text">
                      {l.label}
                    </p>
                    <p className="text-xs text-text-muted">
                      {l.paperSize.toUpperCase()} · {l.finish}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-labelledby={`label-${l.paperTypeCode}`}
                    disabled={!canEdit || busy}
                    onClick={() => setDraft((d) => toggleCode(d, l.paperTypeCode))}
                    className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      on ? 'border-success/60 bg-success' : 'border-border bg-surface-secondary'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        on ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                    <span className="sr-only">{on ? 'On' : 'Off'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        {canEdit && loadouts.data && (
          <div className="flex flex-col-reverse gap-3 border-t border-border/70 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <p className="text-sm text-text-muted" aria-live="polite">
              {dirty ? 'You have changes that are not saved yet.' : 'No changes to save.'}
            </p>
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button variant="secondary" onClick={() => setDraft(saved)} disabled={!dirty || busy}>
                Undo changes
              </Button>
              <Button variant="primary" onClick={save} disabled={!dirty || busy}>
                {busy ? 'Saving…' : 'Save paper'}
              </Button>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="border-t border-border/70 px-4 py-3 text-sm text-error sm:px-5">
            {error}
          </p>
        )}
      </Card>

      {toast && <Toast message={toast.message} tone={toast.tone} onDismiss={() => setToast(null)} />}
    </div>
  );
}
