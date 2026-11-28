/** A plain status label, e.g. "failure" or "confirmed flaky". */
export function Badge({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span className="badge" title={title}>
      {children}
    </span>
  );
}
