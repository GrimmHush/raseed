/** The tags a plan line can set, and an issue (or a return, through its source issue) carries. */
export interface PlanTags {
  block: string | null;
  element: string | null;
}

/**
 * D-026: a plan line matches an issue of the same project and item when each field the line sets
 * is equal, compared case-insensitively (ruling M3a-R14: with a project's lists empty, issues keep
 * their free-text spellings, and "Block A" and "block a" name one block). A line with no block
 * counts every block; one with no element, every element. Pure; `PlansService`'s SQL states the
 * same predicate over rows, with lower() on both sides.
 */
export function planLineMatches(line: PlanTags, tags: PlanTags): boolean {
  return fieldMatches(line.block, tags.block) && fieldMatches(line.element, tags.element);
}

function fieldMatches(lineValue: string | null, tagValue: string | null): boolean {
  return lineValue === null || (tagValue !== null && lineValue.toLowerCase() === tagValue.toLowerCase());
}
