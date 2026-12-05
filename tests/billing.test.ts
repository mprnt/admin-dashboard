import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BILLING_PATH,
  billingMessage,
  canPayBill,
  isPrintingPaused,
  needsBanner,
  paymentDoneMessage,
  popupKey,
  rupees,
  shouldShowPopup,
  subscriptionLockedRedirect,
  toPaise,
} from '../lib/billing.ts';
import type { Subscription, SubscriptionState } from '../lib/api.ts';

const sub = (state: SubscriptionState, overrides: Partial<Subscription> = {}): Subscription => ({
  state,
  billDate: '2026-12-15',
  graceEndsOn: state === 'grace' || state === 'locked' ? '2026-12-20' : null,
  printerCount: 2,
  amount: 599,
  lastPaidBillDate: '2026-11-15',
  showPopup: false,
  keyId: 'rzp_test_key',
  ...overrides,
});

// ---------------------------------------------------------------------------
// Locked shop: 402 sends it to the billing page
// ---------------------------------------------------------------------------

test('a 402 SUBSCRIPTION_LOCKED sends the shop to the billing page', () => {
  assert.equal(
    subscriptionLockedRedirect(402, { status: 'error', code: 'SUBSCRIPTION_LOCKED' }, '/printers'),
    BILLING_PATH
  );
});

test('a locked 402 on the billing page itself does not redirect into a loop', () => {
  assert.equal(
    subscriptionLockedRedirect(402, { code: 'SUBSCRIPTION_LOCKED' }, '/billing'),
    null
  );
});

test('other refusals are not treated as a lock', () => {
  assert.equal(subscriptionLockedRedirect(403, { code: 'SUBSCRIPTION_LOCKED' }, '/'), null, '403 is not a lock');
  assert.equal(subscriptionLockedRedirect(402, { code: 'SOMETHING_ELSE' }, '/'), null, 'other 402');
  assert.equal(subscriptionLockedRedirect(402, null, '/'), null, 'no body');
});

// ---------------------------------------------------------------------------
// Amounts: whole rupees in, paise to the checkout
// ---------------------------------------------------------------------------

test('toPaise turns whole rupees into paise', () => {
  assert.equal(toPaise(499), 49900);
  assert.equal(toPaise(799), 79900);
  assert.equal(toPaise(0), 0);
});

test('toPaise refuses fractions, negatives and non-numbers', () => {
  assert.throws(() => toPaise(499.5), RangeError);
  assert.throws(() => toPaise(-1), RangeError);
  assert.throws(() => toPaise(Number.NaN), RangeError);
});

test('rupees shows an Indian-formatted whole amount', () => {
  assert.equal(rupees(499), '₹499');
  assert.equal(rupees(1499), '₹1,499');
});

// ---------------------------------------------------------------------------
// Plain wording per state
// ---------------------------------------------------------------------------

test('each state has a plain title and body, with the amount and dates in it', () => {
  for (const state of ['active', 'reminder', 'due', 'grace', 'locked'] as const) {
    const msg = billingMessage(sub(state));
    assert.ok(msg.title.length > 0 && msg.body.length > 0, state);
    assert.ok(msg.body.includes('₹599'), `${state} body names the amount`);
  }
  assert.match(billingMessage(sub('reminder')).body, /15 December 2026/);
  assert.match(billingMessage(sub('grace')).body, /20 December 2026/, 'grace names the last day');
});

test('wording avoids system words the shop staff would not know', () => {
  for (const state of ['active', 'reminder', 'due', 'grace', 'locked'] as const) {
    const text = JSON.stringify(billingMessage(sub(state))).toLowerCase();
    for (const word of ['subscription', 'endpoint', 'webhook', 'api', 'order id', 'razorpay', 'json']) {
      assert.equal(text.includes(word), false, `${state} must not say "${word}"`);
    }
  }
});

test('payment done names the next bill date', () => {
  assert.equal(paymentDoneMessage('2027-01-15'), 'Thank you. Your next bill is on 15 January 2027.');
  assert.equal(paymentDoneMessage(null), 'Thank you. Your payment has been received.');
});

// ---------------------------------------------------------------------------
// Banner and lock flags
// ---------------------------------------------------------------------------

test('the banner is for reminder, due and grace only', () => {
  assert.equal(needsBanner('active'), false);
  assert.equal(needsBanner('reminder'), true);
  assert.equal(needsBanner('due'), true);
  assert.equal(needsBanner('grace'), true);
  assert.equal(needsBanner('locked'), false, 'locked has its own page state, not a banner');
});

test('only locked pauses printing', () => {
  for (const state of ['active', 'reminder', 'due', 'grace'] as const) {
    assert.equal(isPrintingPaused(state), false, state);
  }
  assert.equal(isPrintingPaused('locked'), true);
});

// ---------------------------------------------------------------------------
// Pay permission: owner only
// ---------------------------------------------------------------------------

test('only an account with billing:pay can pay', () => {
  assert.equal(canPayBill(['billing:pay']), true, 'owner');
  assert.equal(canPayBill(['reports:read', 'pricing:read']), false, 'viewer');
  assert.equal(canPayBill(undefined), false, 'no profile yet');
});

// ---------------------------------------------------------------------------
// Popup: only when the backend asks, and once per visit per bill cycle
// ---------------------------------------------------------------------------

test('the popup shows when the backend asks and this visit has not shown it', () => {
  assert.equal(shouldShowPopup(sub('reminder', { showPopup: true }), null), true);
});

test('the popup does not show when the backend does not ask', () => {
  assert.equal(shouldShowPopup(sub('reminder', { showPopup: false }), null), false);
});

test('the popup is not repeated in the same visit for the same bill cycle', () => {
  const s = sub('due', { showPopup: true });
  assert.equal(shouldShowPopup(s, popupKey(s)), false);
});

test('a new bill cycle or a new state shows the popup again', () => {
  const seen = popupKey(sub('reminder', { showPopup: true }));
  assert.equal(shouldShowPopup(sub('due', { showPopup: true }), seen), true, 'new state');
  assert.equal(
    shouldShowPopup(sub('reminder', { showPopup: true, billDate: '2027-01-15' }), seen),
    true,
    'new bill date'
  );
});
