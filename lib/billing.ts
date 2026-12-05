/**
 * Pure billing logic: what the shop is told about its bill, when to show it, and
 * the amounts the payment checkout needs. No React and no runtime imports (types
 * only), so it runs under `node --test` as well as in the browser.
 *
 * The words here are read by shop staff at a counter, so they stay plain: a
 * monthly plan and a bill, never the names of the systems behind them.
 */

import type { Subscription, SubscriptionState } from './api';

/** The backend's code for "printing is paused until the bill is paid". */
export const SUBSCRIPTION_LOCKED = 'SUBSCRIPTION_LOCKED';

/** The page where the shop pays. */
export const BILLING_PATH = '/billing';

/**
 * Where to send the shop when a request is refused because printing is paused,
 * or null. Already on the billing page, nothing is returned, so the page does
 * not reload into itself.
 */
export function subscriptionLockedRedirect(
  status: number,
  body: unknown,
  pathname: string
): string | null {
  const code = (body as { code?: unknown } | null)?.code;
  if (status !== 402 || code !== SUBSCRIPTION_LOCKED) return null;
  return pathname.startsWith(BILLING_PATH) ? null : BILLING_PATH;
}

/** Whole rupees to paise, as the checkout expects. Refuses anything that is not a whole, non-negative rupee amount. */
export function toPaise(rupees: number): number {
  if (!Number.isInteger(rupees) || rupees < 0) {
    throw new RangeError('A bill is a whole number of rupees');
  }
  return rupees * 100;
}

/** "₹499" for a whole-rupee amount. */
export function rupees(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

/** A calendar date as the shop reads it: "1 December 2026". Noon avoids any shift across midnight. */
export function longDate(ymd: string | null): string {
  if (!ymd) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${ymd}T12:00:00`)
  );
}

/** The states in which the shop is still printing but owes a bill. */
export function needsBanner(state: SubscriptionState): boolean {
  return state === 'reminder' || state === 'due' || state === 'grace';
}

/** Whether printing is paused because the bill is unpaid. */
export function isPrintingPaused(state: SubscriptionState): boolean {
  return state === 'locked';
}

export type BillingTone = 'info' | 'warn' | 'bad' | 'good';

export interface BillingMessage {
  tone: BillingTone;
  title: string;
  body: string;
}

/**
 * What to tell the shop about its bill. The same wording serves the banner, the
 * popup and the billing page, so the three never disagree.
 */
export function billingMessage(sub: Subscription): BillingMessage {
  const amount = rupees(sub.amount);
  const billDate = longDate(sub.billDate);
  const graceEnd = longDate(sub.graceEndsOn);

  switch (sub.state) {
    case 'active':
      return {
        tone: 'good',
        title: 'Your bill is paid',
        body: `Your next bill of ${amount} is on ${billDate}. Printing carries on as normal.`,
      };
    case 'reminder':
      return {
        tone: 'info',
        title: 'Your bill is coming up',
        body: `Your bill of ${amount} is due on ${billDate}. You can pay now. Printing carries on as normal.`,
      };
    case 'due':
      return {
        tone: 'warn',
        title: 'Your bill is due',
        body: `Your bill of ${amount} is due now. Pay it to keep printing without a break.`,
      };
    case 'grace':
      return {
        tone: 'warn',
        title: 'Your bill is overdue',
        body: `Your bill of ${amount} has not been paid. Printing carries on until ${graceEnd}. Pay before then to avoid a pause.`,
      };
    case 'locked':
      return {
        tone: 'bad',
        title: 'Printing is paused',
        body: `Printing has paused because the bill of ${amount} has not been paid. Pay it and printing starts again.`,
      };
  }
}

/** What the shop is told once the payment goes through. */
export function paymentDoneMessage(nextBillDate: string | null): string {
  return nextBillDate
    ? `Thank you. Your next bill is on ${longDate(nextBillDate)}.`
    : 'Thank you. Your payment has been received.';
}

/** Only the shop owner may pay the bill. */
export function canPayBill(permissions: readonly string[] | undefined): boolean {
  return Boolean(permissions?.includes('billing:pay'));
}

/** Identifies one bill cycle in one state, so a popup is not repeated for it. */
export function popupKey(sub: Subscription): string {
  return `${sub.state}:${sub.billDate}`;
}

/**
 * Whether to show the popup now: the backend asks for it, and this visit has not
 * already shown it for this bill cycle. `seen` is what was recorded earlier in
 * this visit, or null.
 */
export function shouldShowPopup(sub: Subscription, seen: string | null): boolean {
  return sub.showPopup && seen !== popupKey(sub);
}
