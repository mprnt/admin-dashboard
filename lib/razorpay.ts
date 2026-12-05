'use client';

/**
 * Loads the payment checkout on demand and opens it for one order.
 *
 * The checkout script is fetched only when the shop pays, so the rest of the
 * dashboard does not load it. Nothing about the shop or the person is passed to
 * it beyond the order itself.
 */

const SCRIPT_ID = 'razorpay-checkout-js';
const SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

export interface CheckoutSuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface CheckoutOptions {
  key: string;
  /** Paise. */
  amount: number;
  currency: 'INR';
  order_id: string;
  name: string;
  description: string;
  handler: (response: CheckoutSuccess) => void;
  modal?: { ondismiss?: () => void };
}

interface CheckoutInstance {
  open(): void;
  on(event: 'payment.failed', cb: () => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => CheckoutInstance;
  }
}

/** Resolves once the checkout script is available. Loads it at most once. */
export function loadCheckout(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Checkout needs a browser'));
  if (window.Razorpay) return Promise.resolve();

  const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  return new Promise<void>((resolve, reject) => {
    const script = existing ?? document.createElement('script');
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener(
      'error',
      () => {
        script.remove();
        reject(new Error('The payment page could not load. Check the connection and try again.'));
      },
      { once: true }
    );
    if (!existing) {
      script.id = SCRIPT_ID;
      script.src = SCRIPT_SRC;
      script.async = true;
      document.body.appendChild(script);
    }
  });
}

/**
 * Opens the checkout for one order. `onPaid` runs when the payment goes through,
 * `onFailed` when it is refused or the person closes the window without paying.
 */
export function openCheckout(
  options: Omit<CheckoutOptions, 'handler' | 'modal'> & {
    onPaid: (response: CheckoutSuccess) => void;
    onFailed: (message: string) => void;
  }
): void {
  if (!window.Razorpay) {
    options.onFailed('The payment page is not ready. Try again.');
    return;
  }
  const checkout = new window.Razorpay({
    key: options.key,
    amount: options.amount,
    currency: options.currency,
    order_id: options.order_id,
    name: options.name,
    description: options.description,
    handler: options.onPaid,
    modal: { ondismiss: () => options.onFailed('Payment was not completed. Nothing has been charged.') },
  });
  checkout.on('payment.failed', () =>
    options.onFailed('The payment did not go through. Try again, or use another payment method.')
  );
  checkout.open();
}
