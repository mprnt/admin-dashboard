'use client';

import React from 'react';
import { ApiError } from '@/lib/api';
import { cashApi, type CashApprovalList, type CashOrder } from '@/lib/cashApi';
import { cashSoundEnabled, playCashChime, setCashSoundEnabled } from '@/lib/cashSound';
import { currency, dateTime } from '@/lib/format';
import { useCan } from '@/lib/useProfile';
import {
  Button, Card, CardHeader, EmptyState, ErrorState, Field, PageHeader, SkeletonRows, Toast, inputClass,
} from '@/components/ui';

const STATUS_LABEL: Record<CashOrder['status'], string> = {
  awaiting_approval: 'Waiting',
  captured: 'Approved',
  rejected: 'Refused',
  expired: 'Expired',
  cancelled: 'Cancelled by customer',
};

export default function CashPage() {
  const canApprove = useCan('cash:approve');
  const canSetLimit = useCan('shop:profile:write');

  const [data, setData] = React.useState<CashApprovalList | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{ message: string; tone: 'success' | 'error' } | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const [enabled, setEnabled] = React.useState(false);
  const [maxAmount, setMaxAmount] = React.useState('500');
  const [saving, setSaving] = React.useState(false);
  const [soundOn, setSoundOn] = React.useState(true);

  const load = React.useCallback(async () => {
    try {
      const result = await cashApi.list();
      setData(result);
      setError(null);
      setEnabled(result.settings.enabled);
      setMaxAmount(String(result.settings.maxAmount));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load cash payments.');
    }
  }, []);

  React.useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15000);
    return () => clearInterval(timer);
  }, [load]);

  React.useEffect(() => {
    setSoundOn(cashSoundEnabled());
  }, []);

  const decide = async (order: CashOrder, action: 'approve' | 'reject') => {
    setBusyId(order.orderId);
    try {
      if (action === 'approve') {
        const res = await cashApi.approve(order.orderId);
        setToast({ message: `${res.orderCode} approved. Printing now.`, tone: 'success' });
      } else {
        const res = await cashApi.reject(order.orderId, '');
        setToast({ message: `${res.orderCode} refused.`, tone: 'success' });
      }
    } catch (err) {
      const message =
        err instanceof ApiError && err.code === 'CASH_ALREADY_HANDLED'
          ? 'Another staff member already handled this order.'
          : err instanceof Error
            ? err.message
            : 'Something went wrong.';
      setToast({ message, tone: 'error' });
    } finally {
      setBusyId(null);
      await load();
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const limit = Number(maxAmount);
    if (!Number.isFinite(limit) || limit <= 0 || limit > 5000) {
      setToast({ message: 'The limit must be between ₹1 and ₹5,000.', tone: 'error' });
      return;
    }
    setSaving(true);
    try {
      const saved = await cashApi.setSettings({ enabled, maxAmount: limit });
      setEnabled(saved.enabled);
      setMaxAmount(String(saved.maxAmount));
      setToast({ message: 'Cash settings saved.', tone: 'success' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Could not save.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Payments"
        title="Cash at the counter"
        subtitle="Customers who choose cash get a code. Confirm the cash, then approve it here."
      />

      {canSetLimit && (
        <Card>
          <CardHeader title="Accept cash" subtitle="Off by default. Customers see the cash option only when it is on." />
          <form onSubmit={saveSettings} className="grid gap-4 sm:grid-cols-[auto_1fr_auto] sm:items-end p-5">
            <label className="flex items-center gap-3 text-sm font-medium text-text">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-5 w-5 accent-primary"
              />
              Accept cash at this shop
            </label>
            <Field label="Most one order may be for (₹)" htmlFor="cash-limit">
              <input
                id="cash-limit"
                className={inputClass}
                inputMode="decimal"
                value={maxAmount}
                onChange={(e) => setMaxAmount(e.target.value)}
                disabled={!enabled}
              />
            </Field>
            <Button type="submit" loading={saving}>Save</Button>
          </form>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Waiting for you"
          subtitle="A waiting code is valid for 10 minutes, then it closes."
          action={
            <label className="flex items-center gap-2 text-sm text-text-muted">
              <input
                type="checkbox"
                checked={soundOn}
                onChange={(e) => {
                  setSoundOn(e.target.checked);
                  setCashSoundEnabled(e.target.checked);
                  if (e.target.checked) playCashChime();
                }}
              />
              Sound on new order
            </label>
          }
        />
        {error && !data ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : !data ? (
          <SkeletonRows rows={3} />
        ) : data.waiting.length === 0 ? (
          <EmptyState title="No cash waiting" message="New cash orders appear here and as a popup." />
        ) : (
          <ul className="divide-y divide-border">
            {data.waiting.map((o) => (
              <li key={o.orderId} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="font-mono text-lg font-bold tracking-[0.1em] text-primary">{o.orderCode}</div>
                  <div className="text-sm text-text-muted">
                    {currency(o.amount)} · {o.pages} × {o.copies} · {o.kioskName || o.kioskId} · {o.fileLabel}
                  </div>
                  <div className="text-xs text-text-muted">Started {dateTime(o.createdAt)}</div>
                </div>
                {canApprove && (
                  <div className="flex gap-2">
                    <Button loading={busyId === o.orderId} onClick={() => decide(o, 'approve')}>Approve</Button>
                    <Button variant="secondary" disabled={busyId === o.orderId} onClick={() => decide(o, 'reject')}>
                      Refuse
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Decided in the last 24 hours" />
        {!data ? (
          <SkeletonRows rows={3} />
        ) : data.recent.length === 0 ? (
          <EmptyState title="Nothing decided yet" message="Approved, refused and expired orders show here." />
        ) : (
          <ul className="divide-y divide-border">
            {data.recent.map((o) => (
              <li key={o.orderId} className="flex items-center justify-between gap-4 p-5 text-sm">
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-text">{o.orderCode}</span>
                  <span className="text-text-muted"> · {currency(o.amount)} · {o.kioskName || o.kioskId}</span>
                  {o.rejectReason && <div className="text-xs text-text-muted">Reason: {o.rejectReason}</div>}
                </div>
                <div className="text-right whitespace-nowrap">
                  <div className="font-medium text-text">{STATUS_LABEL[o.status]}</div>
                  {o.decidedBy && <div className="text-xs text-text-muted">by staff</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {toast && <Toast message={toast.message} tone={toast.tone} onDismiss={() => setToast(null)} />}
    </div>
  );
}
