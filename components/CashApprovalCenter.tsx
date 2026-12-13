'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { cashApi, CASH_STREAM_PATH, type CashApprovalList, type CashEvent, type CashOrder } from '@/lib/cashApi';
import { playCashChime } from '@/lib/cashSound';
import { useCan } from '@/lib/useProfile';
import { Button, Toast } from '@/components/ui';
import { currency } from '@/lib/format';

const POLL_MS = 15000;

function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, '0')}`;
}

/**
 * Cash orders waiting at the counter. A new one opens a popup with a chime;
 * staff approve or refuse it from there. Live updates come over a stream, with
 * a poll every 15 seconds as a backstop, so a dropped connection never leaves
 * an order unseen.
 */
export function CashApprovalCenter() {
  const canApprove = useCan('cash:approve');
  const [data, setData] = useState<CashApprovalList | null>(null);
  const [popupOpen, setPopupOpen] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      setData(await cashApi.list());
    } catch {
      // A failed refresh keeps what is on screen; the next poll retries.
    }
  }, []);

  // Initial load and the poll backstop.
  useEffect(() => {
    if (!canApprove) return;
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [canApprove, refresh]);

  // Live stream, reconnecting with a short backoff.
  const onEvent = useCallback(
    (evt: CashEvent) => {
      void refresh();
      if (evt.event === 'created') {
        playCashChime();
        setPopupOpen(true);
        setRejecting(false);
        setReason('');
      }
    },
    [refresh]
  );
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!canApprove) return;
    const controller = new AbortController();
    let stopped = false;
    let backoff = 2000;

    const run = async () => {
      while (!stopped) {
        try {
          const res = await fetch(CASH_STREAM_PATH, {
            headers: { Accept: 'text/event-stream' },
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
          backoff = 2000;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let end: number;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
              const block = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const lines = block.split('\n');
              const event = lines.find((l) => l.startsWith('event: '))?.slice(7);
              const data = lines.find((l) => l.startsWith('data: '))?.slice(6);
              if (event === 'cash' && data) {
                try {
                  onEventRef.current(JSON.parse(data) as CashEvent);
                } catch {
                  // A malformed event is ignored; the poll corrects the list.
                }
              }
            }
          }
        } catch {
          // Fall through to the retry below.
        }
        if (stopped) break;
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 15000);
      }
    };
    void run();
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [canApprove]);

  // Tick the countdown only while the popup is open.
  useEffect(() => {
    if (!popupOpen) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [popupOpen]);

  // Orders still open. "Later" hides one from the popup only; the badge still counts it.
  const pending: CashOrder[] = (data?.waiting ?? []).filter(
    (o) => o.status === 'awaiting_approval' && (!o.expiresAt || new Date(o.expiresAt).getTime() > now)
  );
  const queue = pending.filter((o) => !hidden.has(o.orderId));
  const current = popupOpen ? queue[0] : undefined;

  // Close the popup on its own when the order's window runs out.
  useEffect(() => {
    if (!popupOpen || !current?.expiresAt) return;
    if (new Date(current.expiresAt).getTime() <= now) {
      setPopupOpen(false);
      void refresh();
    }
  }, [now, popupOpen, current, refresh]);

  // Nothing to show until the list has loaded.
  if (!canApprove || !data) return null;

  const decide = async (order: CashOrder, action: 'approve' | 'reject') => {
    setBusy(true);
    try {
      if (action === 'approve') {
        const res = await cashApi.approve(order.orderId);
        setToast({ message: `${res.orderCode} approved. Printing now.`, tone: 'success' });
      } else {
        const res = await cashApi.reject(order.orderId, reason.trim());
        setToast({ message: `${res.orderCode} refused. The customer can pay online.`, tone: 'success' });
      }
      setRejecting(false);
      setReason('');
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      const message =
        code === 'CASH_ALREADY_HANDLED'
          ? 'Another staff member already handled this order.'
          : err instanceof Error
            ? err.message
            : 'Something went wrong. Please try again.';
      setToast({ message, tone: 'error' });
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <>
      <style>{`
        @keyframes mprntCashIn { from { opacity: 0; transform: translateY(16px) scale(.96); } to { opacity: 1; transform: none; } }
        @keyframes mprntCashRing { 0% { box-shadow: 0 0 0 0 rgb(34 109 69 / .45); } 100% { box-shadow: 0 0 0 22px rgb(34 109 69 / 0); } }
        @media (prefers-reduced-motion: reduce) { .mprnt-cash-pop, .mprnt-cash-ring { animation: none !important; } }
      `}</style>

      {current && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" role="presentation">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cash-popup-title"
            className="mprnt-cash-pop w-full max-w-md rounded-2xl bg-surface p-6 shadow-2xl"
            style={{ animation: 'mprntCashIn 280ms ease-out both' }}
          >
            <div className="flex items-center justify-between mb-4">
              <p id="cash-popup-title" className="eyebrow">Cash payment waiting</p>
              {queue.length > 1 && (
                <span className="text-xs font-semibold text-text-muted">+{queue.length - 1} more</span>
              )}
            </div>

            <div
              className="mprnt-cash-ring mx-auto mb-4 w-full rounded-xl border-2 border-primary/30 bg-primary/5 py-5 text-center"
              style={{ animation: 'mprntCashRing 1.6s ease-out 3' }}
            >
              <div className="font-mono text-4xl font-black tracking-[0.12em] text-primary">{current.orderCode}</div>
              <div className="mt-1 text-xs text-text-muted">Customer shows this code</div>
            </div>

            <div className="text-center mb-4">
              <div className="text-3xl font-black text-text tabular-nums">{currency(current.amount)}</div>
              <div className="text-sm text-text-muted">Collect this in cash</div>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm mb-4">
              <dt className="text-text-muted">Kiosk</dt>
              <dd className="text-right font-medium text-text">{current.kioskName || current.kioskId}</dd>
              <dt className="text-text-muted">Pages</dt>
              <dd className="text-right font-medium text-text">
                {current.pages} × {current.copies} {current.copies === 1 ? 'copy' : 'copies'}
              </dd>
              <dt className="text-text-muted">File</dt>
              <dd className="text-right font-medium text-text truncate" title={current.fileLabel}>{current.fileLabel}</dd>
              {current.expiresAt && (
                <>
                  <dt className="text-text-muted">Code expires in</dt>
                  <dd className="text-right font-semibold text-text tabular-nums">
                    {clock(new Date(current.expiresAt).getTime() - now)}
                  </dd>
                </>
              )}
            </dl>

            {rejecting ? (
              <div className="space-y-3">
                <label className="block text-sm text-text-muted">
                  Reason (optional, shown to the customer)
                  <input
                    value={reason}
                    maxLength={200}
                    onChange={(e) => setReason(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-text"
                    placeholder="e.g. Cash not received"
                  />
                </label>
                <div className="flex gap-2">
                  <Button variant="danger" className="flex-1" loading={busy} onClick={() => decide(current, 'reject')}>
                    Confirm refuse
                  </Button>
                  <Button variant="ghost" onClick={() => setRejecting(false)} disabled={busy}>
                    Back
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Button className="w-full py-3 text-base" loading={busy} onClick={() => decide(current, 'approve')}>
                  Cash received · Approve
                </Button>
                <div className="flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={() => setRejecting(true)} disabled={busy}>
                    Refuse
                  </Button>
                  <Button
                    variant="ghost"
                    className="flex-1"
                    onClick={() => {
                      setHidden((prev) => new Set(prev).add(current.orderId));
                      setPopupOpen(false);
                    }}
                    disabled={busy}
                  >
                    Later
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!current && pending.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setHidden(new Set());
            setPopupOpen(true);
          }}
          className="fixed bottom-5 right-5 z-[55] flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-primary-dark"
        >
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white/20 px-1.5 tabular-nums">
            {pending.length}
          </span>
          Cash waiting
        </button>
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onDismiss={() => setToast(null)} />}
    </>
  );
}
