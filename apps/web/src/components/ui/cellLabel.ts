/**
 * The `data-label` of a stacked table's cell (STACK_LABEL draws it above the value below `sm`). It is an attribute,
 * not a text node, so the cell's own text stays the value alone at every width.
 */
export function cellLabel(label: string): { 'data-label': string } {
  return { 'data-label': label };
}
