import Link from 'next/link';

export const metadata = {
  title: 'Page not found - MPRNT Admin',
};

export default function NotFound() {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-surface px-6 py-12 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">404</p>
      <h1 className="text-4xl text-text" style={{ fontFamily: 'var(--font-display)' }}>
        Page not found
      </h1>
      <p className="max-w-sm text-sm text-text-muted">
        This page isn&apos;t part of the shop dashboard, or it has moved.
      </p>
      <Link
        href="/"
        className="rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-surface hover:bg-primary-dark"
      >
        Go to the dashboard
      </Link>
    </main>
  );
}
