'use client';

/**
 * Client-side API access.
 *
 * Everything goes through /api/proxy, which attaches the access token on the
 * server. No token is ever available to this code, by design.
 */

import { isSessionExpired, passwordChangeRedirect } from '@/lib/security';
import { subscriptionLockedRedirect } from '@/lib/billing';


export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** Backend's machine-readable reason, when it sent one. */
    public code?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/proxy/admin${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });

  if (isSessionExpired(res)) {
    // The proxy already tried to refresh and it failed, so the session is
    // genuinely over: send them to sign in rather than showing an error. Any
    // other 401 (e.g. a wrong current password) falls through to the error.
    if (typeof window !== 'undefined') window.location.href = '/login?expired=1';
    throw new ApiError('Session expired', 401);
  }

  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    const { message, code } = body as { message?: string; code?: string };
    // Signed in on a temporary password: the backend refuses everything but
    // the account page's own calls, so take them there instead of erroring.
    if (typeof window !== 'undefined') {
      const target = passwordChangeRedirect(res.status, body, window.location.pathname);
      if (target) window.location.href = target;
    }
    // Bill unpaid past the grace period: printing is paused, so every other
    // screen sends the shop to the billing page to pay.
    if (typeof window !== 'undefined') {
      const billing = subscriptionLockedRedirect(res.status, body, window.location.pathname);
      if (billing) window.location.href = billing;
    }
    throw new ApiError(message || `Request failed (${res.status})`, res.status, code);
  }

  return (body as { data: T }).data;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

/**
 * The shop's printers and prices. Every call is answered for the signed-in
 * shop; no organization is ever named from here.
 */
export const shopApi = {
  printers: () => api.get<ShopPrinter[]>('/shop/printers'),

  loadouts: (printerId: string) =>
    api.get<PrinterLoadout[]>(`/shop/printers/${encodeURIComponent(printerId)}/loadouts`),

  /** Replaces the printer's enabled paper types with exactly `paperTypeCodes`. */
  setLoadouts: (printerId: string, paperTypeCodes: string[]) =>
    api.put<PrinterLoadout[]>(`/shop/printers/${encodeURIComponent(printerId)}/loadouts`, {
      paperTypeCodes,
    }),

  /** The price grid: shop-wide, or as one QR point sees it when `kioskId` is given. */
  priceGrid: (kioskId: string | null) =>
    api.get<PriceGridRow[]>(`/shop/prices${buildQuery({ kioskId: kioskId || undefined })}`),

  /** Refunds a paid job whose money went to this shop's own account. */
  refundJob: (jobId: string, reason: string) =>
    api.post<unknown>(`/print-jobs/${encodeURIComponent(jobId)}/refund`, { reason }),

  /** Connects the shop's own Razorpay account. The secret is stored, never shown again. */
  setRazorpayKeys: (keyId: string, keySecret: string) =>
    api.put<unknown>('/shop/razorpay-keys', { keyId, keySecret }),

  /** Writes rates effective now. `kioskId` null sets the shop-wide price. */
  setPrices: (kioskId: string | null, rates: PriceRate[]) =>
    api.put<PriceGridRow[]>('/shop/prices', { kioskId: kioskId || null, rates }),
};

/** The shop's monthly plan and its bill. Open even while printing is paused. */
export const billingApi = {
  subscription: () => api.get<Subscription>('/billing/subscription'),

  /** Creates the order for this month's bill, to pay through the checkout. Owner only. */
  payBill: () => api.post<SubscriptionPayment>('/billing/subscription/pay'),
};

export function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

export type Period = 'day' | 'week' | 'month' | 'year';

export interface Range {
  from: string;
  to: string;
  timezone: string;
  period: Period;
}

export interface Summary {
  totalJobs: number;
  paidJobs: number;
  completedJobs: number;
  failedJobs: number;
  inProgressJobs: number;
  sessions: number;
  revenue: number;
  pagesCharged: number;
  pagesPrinted: number;
  colorPages: number;
  bwPages: number;
  avgPrintSeconds: number;
  fulfilmentRate: number | null;
  averageOrderValue: number;
}

export interface SeriesPoint {
  date: string;
  jobs: number;
  completed: number;
  failed: number;
  revenue: number;
  pages: number;
}

export interface SessionRow {
  jobId: string;
  sessionCode: string | null;
  kiosk: { code: string; name: string };
  printer: { id: string; name: string } | null;
  createdAt: string;
  completedAt: string | null;
  status: string;
  paymentStatus: string;
  settings: { colorMode: string; printSides: string; copies: number };
  pages: { charged: number; printed: number; sheets: number };
  amount: number;
  pricePerPage: number;
  durationSeconds: number | null;
  errorMessage: string | null;
}

export interface PrinterRow {
  printerId: string;
  name: string;
  /** 'revoked' overrides whatever the printer last reported. */
  status: string;
  kiosk: { id: string; code: string; name: string };
  organization: { id: string; name: string } | null;
  enrollment: {
    /** Non-secret fragment of the key, for matching a Pi's config to this row. */
    keyPrefix: string | null;
    keyIssuedAt: string | null;
    enrolled: boolean;
    revokedAt: string | null;
    lastSeenIp: string | null;
  };
  /**
   * Whether this printer is presented as an MPRNT station.
   *
   * A station contains exactly one printer, so there is no separate station
   * entity: this is a label on the printer, and every figure — revenue, jobs,
   * queue — belongs to the printer either way.
   */
  station: { isStation: boolean; name: string | null; label: string };
  /** No heartbeat for longer than the configured warning threshold. */
  silent: boolean;
  lastHeartbeat: string | null;
  secondsSinceHeartbeat: number | null;
  activeJobs: number;
  paperLevel: number | null;
  inkLevelBlack: number | null;
  capabilities: { color: boolean; doubleSided: boolean };
}

/** A printer at one of the shop's QR points, as GET /admin/shop/printers returns it. */
export interface ShopPrinter {
  id: string;
  name: string;
  status: string;
  kioskId: string;
  kioskCode: string;
  kioskName: string;
  supportsColor: boolean;
  supportsDoubleSided: boolean;
  maxCopies: number;
}

/** One active paper type and whether this printer has it loaded. */
export interface PrinterLoadout {
  paperTypeCode: string;
  label: string;
  paperSize: string;
  finish: string;
  enabled: boolean;
}

export type ColorMode = 'bw' | 'color';

/**
 * One row of the price grid: a paper type in one colour mode. `shopPrice` and
 * `kioskPrice` are per page, one side. `shopDoublePrice` and `kioskDoublePrice`
 * are per physical sheet, both sides, and null where none is set (a two-sided
 * sheet then costs the one-side page price).
 */
/**
 * One band of a price: from `minUnits` units onward, each unit costs `pricePerUnit`.
 * A unit is a page for one-sided work and a sheet for two-sided work, counted across
 * every copy. The whole job is charged at the band it reaches.
 */
export interface PriceTier {
  minUnits: number;
  pricePerUnit: number;
}

export interface PriceGridRow {
  paperType: string;
  label: string;
  paperSize: string;
  finish: string;
  colorMode: ColorMode;
  /** Shop-wide one-sided bands, cheapest first. Empty when not set. */
  shopTiers: PriceTier[];
  /** This QR point's one-sided bands, or empty when it uses the shop-wide bands. */
  kioskTiers: PriceTier[];
  /** Shop-wide two-sided bands, per sheet. Empty when not set. */
  shopDoubleTiers: PriceTier[];
  /** This QR point's two-sided bands, or empty. */
  kioskDoubleTiers: PriceTier[];
}

export type PriceSides = 'single' | 'double';

export interface PriceRate {
  paperType: string;
  colorMode: ColorMode;
  /** Defaults to single. A two-sided unit is a sheet. */
  printSides?: PriceSides;
  /** The band this price starts at. The first band is 1. Defaults to 1. */
  minUnits?: number;
  pricePerPage: number;
}

/**
 * Where the shop stands on its monthly plan. `reminder`, `due` and `grace` still
 * print; `locked` does not, until the bill is paid.
 */
export type SubscriptionState = 'active' | 'reminder' | 'due' | 'grace' | 'locked';

export interface Subscription {
  state: SubscriptionState;
  /** The next bill date, as YYYY-MM-DD. */
  billDate: string;
  /** Last day printing continues without payment, when the bill is overdue. */
  graceEndsOn: string | null;
  printerCount: number;
  /** Whole rupees per month. */
  amount: number;
  lastPaidBillDate: string | null;
  /** True once per bill cycle, when the shop should be told about its bill. */
  showPopup: boolean;
  keyId: string;
}

/** An order to pay the bill. `amount` is whole rupees; the checkout needs paise. */
export interface SubscriptionPayment {
  orderId: string;
  amount: number;
  currency: 'INR';
  keyId: string;
  billDate: string;
}

export interface AttentionRow {
  jobId: string;
  status: string;
  queueStatus: string | null;
  amount: number;
  kiosk: { code: string; name: string };
  createdAt: string;
  ageSeconds: number;
  retryCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  refundCandidate: boolean;
  /** Who refunds this job: MPRNT, or this shop when the money went to its own account. */
  refundBy: 'platform' | 'shop';
}

export interface KioskRow {
  id: string;
  kioskId: string;
  name: string;
  location: string;
  status: string;
  organizationId: string | null;
  organizationName: string | null;
  printersOnline: number;
  printersTotal: number;
}

export interface AdminUserRow {
  id: string;
  email: string;
  fullName: string | null;
  role: 'owner' | 'manager' | 'viewer';
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  deletedAt: string | null;
}

export interface AuditRow {
  id: string;
  action: string;
  /** Who acted: the platform (super admin / system) or the shop's own staff. */
  actorScope: 'platform' | 'shop';
  resourceType: string | null;
  resourceId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  organization: { id: string; name: string | null } | null;
  actor: { email: string; name: string | null; role: string } | null;
}

export interface WindowTotals {
  revenue: number;
  paidJobs: number;
  completedJobs: number;
  failedJobs: number;
  pages: number;
}

/** This period against the same span of the previous one. */
export interface Comparison {
  current: WindowTotals;
  previous: WindowTotals;
  /** null when the previous window was zero: growth from nothing is undefined. */
  change: { revenuePct: number | null; paidJobsPct: number | null; pagesPct: number | null };
}

export interface PriceListRow {
  id: string;
  scope: 'platform' | 'organization' | 'kiosk';
  organizationId: string | null;
  organizationName: string | null;
  kioskId: string | null;
  kioskCode: string | null;
  bwPerPage: number;
  colorPerPage: number;
  minCharge: number;
  effectiveFrom: string;
  createdAt: string;
  /** Who published the rate: MPRNT for the platform default, or the shop itself. */
  createdBy: 'platform' | 'shop' | null;
}

/** Who set a detail: the shop itself, or MPRNT on its behalf. */
export type DetailsSource = 'platform' | 'shop';

/**
 * The signed-in shop, as the shop itself may see it.
 *
 * Matches GET /admin/shop. There is no id, slug, commercial model or internal
 * note here: those belong to the platform's view of a partner, and the shop
 * endpoint does not return them.
 */
export interface ShopProfile {
  name: string;
  status: 'active' | 'suspended';
  timezone: string;
  contactEmail: string | null;
  contactPhone: string | null;
  contactUpdatedBy: DetailsSource | null;
  contactUpdatedAt: string | null;
  /** Bank and UPI. The account number is never sent: only its last four digits. */
  payout: {
    bankAccountHolder: string | null;
    bankName: string | null;
    bankIfsc: string | null;
    bankAccountLast4: string | null;
    upiId: string | null;
    updatedBy: DetailsSource | null;
    updatedAt: string | null;
  };
  /** Whose Razorpay account takes this shop's payments. */
  payment: {
    mode: 'platform' | 'shop';
    /** A note from MPRNT: until when the shop is on MPRNT's account. */
    modeUntil: string | null;
    /** The shop's own key ID (not the secret), or null when none is connected. */
    keyId: string | null;
    connectedAt: string | null;
  };
  /** When the shop joined, UTC ISO. */
  memberSince: string;
  fleet: { qrPoints: number; printers: number; stations: number };
  /** Everything since joining. */
  lifetime: {
    revenue: number;
    paidJobs: number;
    completedJobs: number;
    pagesPrinted: number;
    firstSaleAt: string | null;
  };
}
