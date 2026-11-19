/** The tags a plan line can set, and an issue (or a return, through its source issue) carries. */
export interface PlanTags {
  block: string | null;
  element: string | null;
}

/**
 * D-026: a plan line matches an issue of the same project and item when each field the line sets
 * is equal. A line with no block counts every block; one with no element, every element. Pure, and
 * exact: both sides are already in the project list's canonical spelling (D-025), so normalising
 * here would be a second rule. `PlansService`'s SQL states the same predicate over rows.
 */
export function planLineMatches(line: PlanTags, tags: PlanTags): boolean {
  return (line.block === null || line.block === tags.block) && (line.element === null || line.element === tags.element);
}
