import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Flakeprint — Same-commit flaky test detection for GitHub Actions',
  description: 'Evidence for tests that fail and then pass on unchanged code.',
};

/**
 * Root layout. Styles are loaded by the route groups: `(landing)` for `/`, `(app)` for the
 * dashboard. Pages link with plain <a>, so each page load carries only its own stylesheet.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
