'use client';

import React from 'react';
import { shopApi, type ShopProfile } from '@/lib/api';
import { useCan } from '@/lib/useProfile';
import { dateTime } from '@/lib/format';
import { Button, Card, CardHeader, Field, inputClass } from '@/components/ui';

/**
 * Whose Razorpay account takes this shop's payments. The owner connects the shop's own
 * account here when MPRNT has set the shop to use it. Refunds follow the same account.
 */
export function RazorpayAccountCard({
  data,
  loading,
  onSaved,
}: {
  data: ShopProfile | null | undefined;
  loading: boolean;
  onSaved: () => void;
}) {
  const canEdit = useCan('shop:profile:write');
  const [editing, setEditing] = React.useState(false);

  if (loading || !data) {
    return (
      <Card>
        <CardHeader title="Payments" subtitle="Whose Razorpay account takes your customers' money" />
        <p className="px-4 pb-4 sm:px-5 sm:pb-5 text-sm text-text-muted">Loading…</p>
      </Card>
    );
  }

  const { payment } = data;
  const onOwn = payment.mode === 'shop';

  return (
    <Card>
      <CardHeader
        title="Payments"
        subtitle="Whose Razorpay account takes your customers' money"
        action={
          canEdit && onOwn && !editing ? (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              {payment.keyId ? 'Change key' : 'Connect account'}
            </Button>
          ) : undefined
        }
      />

      {editing ? (
        <KeysForm onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onSaved(); }} />
      ) : (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5 space-y-3 text-sm">
          {onOwn ? (
            <>
              <p className="text-text">Payments go to your own Razorpay account. You issue refunds from this dashboard.</p>
              <dl className="grid gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-text-muted">Razorpay key ID</dt>
                  <dd className="font-mono text-text break-all">{payment.keyId ?? 'Not connected yet'}</dd>
                </div>
                {payment.connectedAt && (
                  <div>
                    <dt className="text-text-muted">Connected</dt>
                    <dd className="text-text">{dateTime(payment.connectedAt)}</dd>
                  </div>
                )}
              </dl>
              {!payment.keyId && (
                <p className="rounded-xl bg-warning/5 px-3 py-2.5 text-text">
                  Customers cannot pay until your Razorpay key is connected.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-text">Payments go to MPRNT’s Razorpay account. MPRNT issues any refund.</p>
              {payment.modeUntil && <p className="text-text-muted">Noted to stay on MPRNT’s account until {payment.modeUntil}.</p>}
            </>
          )}
          {!canEdit && onOwn && (
            <p className="text-xs text-text-muted">Only the owner of the shop can connect the Razorpay account.</p>
          )}
        </div>
      )}
    </Card>
  );
}

function KeysForm({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const [keyId, setKeyId] = React.useState('');
  const [keySecret, setKeySecret] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const id = keyId.trim();
    if (!/^rzp_(test|live)_[A-Za-z0-9]{8,64}$/.test(id)) {
      return setError('The key ID starts with rzp_test_ or rzp_live_, as Razorpay shows it.');
    }
    if (keySecret.length < 8) return setError('The key secret is at least 8 characters.');

    setBusy(true);
    setError(null);
    try {
      await shopApi.setRazorpayKeys(id, keySecret);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      setBusy(false);
    }
  }

  return (
    <form className="px-4 pb-4 sm:px-5 sm:pb-5 space-y-4" onSubmit={save}>
      <Field label="Key ID" htmlFor="razorpay-key-id" hint="From your Razorpay dashboard, under API keys">
        <input id="razorpay-key-id" className={inputClass} value={keyId} onChange={(e) => setKeyId(e.target.value)} maxLength={80} autoComplete="off" />
      </Field>
      <Field label="Key secret" htmlFor="razorpay-key-secret" hint="Stored encrypted. It is never shown again.">
        <input id="razorpay-key-secret" type="password" className={inputClass} value={keySecret} onChange={(e) => setKeySecret(e.target.value)} maxLength={128} autoComplete="new-password" />
      </Field>
      {error && <p className="text-sm text-error">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
