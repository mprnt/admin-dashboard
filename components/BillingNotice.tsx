'use client';

import React from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/useApi';
import type { Subscription } from '@/lib/api';
import { BILLING_PATH, billingMessage, needsBanner, popupKey, shouldShowPopup } from '@/lib/billing';
import { Button, Modal } from '@/components/ui';
import { Callout } from '@/components/Plain';
import type { Tone } from '@/lib/plain';
import type { BillingTone } from '@/lib/billing';

const TONE: Record<BillingTone, Tone> = { good: 'good', info: 'info', warn: 'warn', bad: 'bad' };

/** Set once a popup has been shown this visit, so moving between pages does not repeat it. */
const SEEN_KEY = 'mprnt-billing-popup-seen';

function readSeen(): string | null {
  try {
    return window.sessionStorage.getItem(SEEN_KEY);
  } catch {
    // Storage can be blocked. Then the popup may show again on a page change, which is harmless.
    return null;
  }
}

function writeSeen(value: string) {
  try {
    window.sessionStorage.setItem(SEEN_KEY, value);
  } catch {
    // Nothing to do: see readSeen.
  }
}

/**
 * The bill, as the dashboard tells it: a banner while the bill is open, and a
 * popup the first time this visit that the backend asks for one.
 *
 * Both use the same wording as the billing page. If the bill cannot be read,
 * nothing is shown: the dashboard itself still works.
 */
export function BillingNotice() {
  const bill = useApi<Subscription>('/billing/subscription');
  const [popupOpen, setPopupOpen] = React.useState(false);

  const sub = bill.data ?? null;

  React.useEffect(() => {
    if (!sub) return;
    if (shouldShowPopup(sub, readSeen())) {
      writeSeen(popupKey(sub));
      setPopupOpen(true);
    }
  }, [sub]);

  if (!sub) return null;

  const message = billingMessage(sub);

  return (
    <>
      {needsBanner(sub.state) && (
        <Callout tone={TONE[message.tone]} title={message.title}>
          <p>{message.body}</p>
          <Link href={BILLING_PATH} className="mt-2 inline-flex min-h-[44px] items-center font-semibold underline sm:min-h-0">
            See your bill
          </Link>
        </Callout>
      )}

      <Modal open={popupOpen} title={message.title} onClose={() => setPopupOpen(false)}>
        <div className="space-y-4">
          <p className="text-sm text-text">{message.body}</p>
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setPopupOpen(false)}>
              Not now
            </Button>
            <Link
              href={BILLING_PATH}
              onClick={() => setPopupOpen(false)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark sm:min-h-[38px]"
            >
              See your bill
            </Link>
          </div>
        </div>
      </Modal>
    </>
  );
}
