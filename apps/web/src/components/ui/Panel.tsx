/** A bordered box for notices and empty states. */
export function Panel({ children, role }: { children: React.ReactNode; role?: string }) {
  return (
    <div className="panel" role={role}>
      {children}
    </div>
  );
}
