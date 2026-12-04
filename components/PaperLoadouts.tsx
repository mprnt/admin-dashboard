'use client';

import React from 'react';
import { shopApi, ApiError, type PrinterLoadout } from '@/lib/api';

/**
 * Loadouts for several printers at once, keyed by printer id.
 *
 * Each printer's loadout is its own request, so one printer that fails does not
 * blank the rest of the list. A failed entry carries its message.
 */
export interface LoadoutState {
  loadouts?: PrinterLoadout[];
  error?: string;
}

export function usePrinterLoadouts(printerIds: string[]) {
  const key = printerIds.join(',');
  const [state, setState] = React.useState<Record<string, LoadoutState>>({});
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    if (!key) {
      setState({});
      return;
    }
    let cancelled = false;
    const ids = key.split(',');

    Promise.allSettled(ids.map((id) => shopApi.loadouts(id))).then((results) => {
      if (cancelled) return;
      const next: Record<string, LoadoutState> = {};
      results.forEach((r, i) => {
        const id = ids[i]!;
        next[id] =
          r.status === 'fulfilled'
            ? { loadouts: r.value }
            : { error: r.reason instanceof ApiError ? r.reason.message : 'Could not load paper' };
      });
      setState(next);
    });

    return () => {
      cancelled = true;
    };
  }, [key, nonce]);

  return { state, reload: () => setNonce((n) => n + 1) };
}

/**
 * The paper types a printer has, each marked on or off. Off paper is shown as
 * well as on, so a missing type is visible at a glance rather than implied.
 */
export function LoadoutChips({ loadouts }: { loadouts: PrinterLoadout[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Paper loaded">
      {loadouts.map((l) => (
        <li
          key={l.paperTypeCode}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
            l.enabled
              ? 'border-success/40 bg-success/10 text-text'
              : 'border-border bg-transparent text-text-muted'
          }`}
        >
          <span>{l.label}</span>
          <span className={l.enabled ? 'font-semibold text-success' : 'text-text-muted'}>
            {l.enabled ? 'On' : 'Off'}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Shown above a screen whose controls are disabled for this account. */
export function ViewOnlyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm text-text-muted">
      <span className="font-semibold text-text">View only. </span>
      {children}
    </p>
  );
}
