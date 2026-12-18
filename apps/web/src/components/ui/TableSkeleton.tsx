/**
 * Placeholder blocks for a list's first load: one header bar and `rows` row bars. Decorative, so hidden from
 * assistive technology (the sibling status text speaks); the blocks pulse only when the user allows motion.
 */
export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      data-testid="table-skeleton"
      aria-hidden="true"
      className="space-y-3 rounded-card border border-slate-200 bg-white p-4 motion-safe:animate-pulse"
    >
      <div className="h-4 w-1/3 rounded-control bg-slate-200" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} data-skeleton-row className="h-10 rounded-control bg-slate-200" />
      ))}
    </div>
  );
}
