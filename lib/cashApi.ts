'use client';

/**
 * Cash at the counter: the shop's waiting orders, approvals and refusals, and
 * the shop's cash limit. Every call goes through the same proxy as the rest of
 * the dashboard, so the token never reaches this code.
 */

import { api } from '@/lib/api';

export interface CashOrder {
  orderId: string;
  orderCode: string;
  status: 'awaiting_approval' | 'captured' | 'rejected' | 'expired' | 'cancelled';
  amount: number;
  pages: number;
  copies: number;
  kioskId: string;
  kioskName: string | null;
  /** "N files" for a bundle, otherwise the file's own name. */
  fileLabel: string;
  createdAt: string;
  expiresAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  rejectReason: string | null;
}

export interface CashSettings {
  enabled: boolean;
  maxAmount: number;
}

export interface CashApprovalList {
  waiting: CashOrder[];
  recent: CashOrder[];
  settings: CashSettings;
}

/** The live event the backend sends per order change. */
export interface CashEvent {
  event: 'created' | 'approved' | 'rejected' | 'expired' | 'cancelled';
  orderId: string;
  orderCode: string;
  amount?: number;
  kioskId?: string;
}

export const cashApi = {
  list: () => api.get<CashApprovalList>('/shop/cash-approvals'),

  approve: (orderId: string) =>
    api.post<{ jobId: string; orderCode: string; status: string }>(
      `/shop/cash-approvals/${encodeURIComponent(orderId)}/approve`
    ),

  reject: (orderId: string, reason: string) =>
    api.post<{ orderCode: string; status: string }>(
      `/shop/cash-approvals/${encodeURIComponent(orderId)}/reject`,
      { reason }
    ),

  setSettings: (settings: CashSettings) => api.put<CashSettings>('/shop/cash-settings', settings),
};

/** Path of the live stream, through the dashboard proxy. */
export const CASH_STREAM_PATH = '/api/proxy/admin/shop/cash-approvals/stream';
