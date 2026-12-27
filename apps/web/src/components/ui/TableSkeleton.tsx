/** Uneven, as words are: a stack of equal bars reads as a pattern, not as a list about to come. */
const NAMES = ['w-1/2', 'w-2/5', 'w-3/5', 'w-1/3'] as const;

/**
 * The place of a list on its first load: `rows` rows of a name, a line under it and a figure at the end, ruled apart as
 * the lists are. Decorative, so hidden from assistive technology (the sibling status text speaks); the blocks pulse only
 * when the user allows motion.
 */
export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      data-testid="table-skeleton"
      aria-hidden="true"
      className="divide-y divide-slate-200 rounded-card bg-card px-5 shadow-card motion-safe:animate-pulse sm:px-7"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} data-skeleton-row className="flex min-h-16 items-center justify-between gap-6 py-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className={`h-3.5 rounded-full bg-slate-200 ${NAMES[i % NAMES.length]}`} />
            <div className="h-2.5 w-1/4 rounded-full bg-slate-200" />
          </div>
          <div className="h-3.5 w-14 rounded-full bg-slate-200" />
        </div>
      ))}
    </div>
  );
}
