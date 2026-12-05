'use client';

import React from 'react';
import { useApi } from '@/lib/useApi';
import { useProfile } from '@/lib/useProfile';
import { billingApi, ApiError, type Subscription } from '@/lib/api';
import {
  billingMessage,
  canPayBill,
  longDate,
  paymentDoneMessage,
  rupees,
  toPaise,
  type BillingTone,
} from '@/lib/billing';
import { loadCheckout, openCheckout } from '@/lib/razorpay';
import { Button, Card, CardHeader, ErrorState, PageHeader, SkeletonRows } from '@/components/ui';
import { StateBadge } from '@/components/Plain';
import type { Tone } from '@/lib/plain';

const TONE_TO_BADGE: Record<BillingTone, Tone> = {
  good: 'good',
  info: 'info',
  warn: 'warn',
  bad: 'bad',
};

/**
 * The shop's monthly bill: what it costs, when it is due, and a button to pay.
 *
 * Open to every signed-in shop account, because a shop that has been paused
 * must still be able to see why and pay. Only the owner can pay.
 */
export default function BillingPage() {
  const profile = useProfile();
  const canPay = canPayBill(profile?.permissions);

  const bill = useApi<Subscription>('/billing/subscription');
  const [paying, setPaying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  async function pay() {
    setError(null);
    setPaying(true);
    try {
      await loadCheckout();
      const order = await billingApi.payBill();
      openCheckout({
        key: order.keyId,
        amount: toPaise(order.amount),
        currency: order.currency,
        order_id: order.orderId,
        name: 'MPRNT',
        description: 'Monthly bill',
        onPaid: () => {
          setPaying(false);
          setDone('');
          // Fetch the bill again: the next bill date is what the shop needs to see.
          bill.reload();
        },
        onFailed: (message) => {
          setPaying(false);
          setError(message);
        },
      });
    } catch (e) {
      setPaying(false);
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Could not start the payment. Try again.');
    }
  }

  const sub = bill.data;

  return (
    <div className="space-y-6">
      <PageHeader title="Your bill" subtitle="What you pay each month for your printers, and when it is due" />

      {bill.error ? (
        <Card>
          <ErrorState message={bill.error} onRetry={bill.reload} />
        </Card>
      ) : bill.loading && !sub ? (
        <Card>
          <SkeletonRows rows={4} />
        </Card>
      ) : sub ? (
        <>
          <Card>
            <CardHeader
              title={billingMessage(sub).title}
              action={<StateBadge label={stateLabel(sub.state)} tone={TONE_TO_BADGE[billingMessage(sub).tone]} />}
            />
            <div className="space-y-4 p-4 sm:p-5">
              <p className="text-sm text-text">{billingMessage(sub).body}</p>

              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Fact label="Printers" value={String(sub.printerCount)} />
                <Fact label="Per month" value={rupees(sub.amount)} />
                <Fact label="Next bill" value={longDate(sub.billDate)} />
                <Fact label="Last paid" value={longDate(sub.lastPaidBillDate)} />
              </dl>

              {sub.graceEndsOn && (sub.state === 'due' || sub.state === 'grace') && (
                <p className="text-sm text-text-muted">
                  Printing carries on until <span className="font-semibold text-text">{longDate(sub.graceEndsOn)}</span>.
                </p>
              )}

              {done !== null && (
                <div role="status" className="flex items-center gap-3 rounded-xl border border-success/40 bg-success/10 p-4">
                  <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" className="flex-shrink-0">
                    <circle cx="24" cy="24" r="22" fill="none" stroke="currentColor" strokeWidth="3" className="text-success" />
                    <path
                      d="M14 25 L21 32 L34 17"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pathLength={40}
                      className="bill-done-tick text-success"
                    />
                  </svg>
                  <p className="bill-done-rise text-sm font-semibold text-text">
                    {paymentDoneMessage(sub.billDate)}
                  </p>
                </div>
              )}

              {error && (
                <p role="alert" className="text-sm text-error">
                  {error}
                </p>
              )}

              {sub.state !== 'active' && (
                <div className="flex flex-col gap-2">
                  {canPay ? (
                    <Button variant="primary" onClick={pay} disabled={paying} className="self-start">
                      {paying ? 'Opening payment…' : `Pay ${rupees(sub.amount)} now`}
                    </Button>
                  ) : (
                    <p className="text-sm text-text-muted">Only the shop owner can pay the bill.</p>
                  )}
                </div>
              )}
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-text tabular">{value}</dd>
    </div>
  );
}

function stateLabel(state: Subscription['state']): string {
  switch (state) {
    case 'active':
      return 'Paid';
    case 'reminder':
      return 'Coming up';
    case 'due':
      return 'Due';
    case 'grace':
      return 'Overdue';
    case 'locked':
      return 'Paused';
  }
}
