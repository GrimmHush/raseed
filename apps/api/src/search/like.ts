/**
 * LIKE patterns for the global search (M23-b). Postgres's default escape character is the backslash, and `%`
 * and `_` are wildcards, so a term holding either would match more than it was typed to (item codes and
 * document numbers routinely hold underscores). Escape AFTER any folding: NFKC turns a full-width ％ into %.
 */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, '\\$&');

/**
 * A starts-with pattern: the term lower-cased (the column is read through `lower()`), escaped, then a trailing `%`.
 * Used for document numbers (transfers, movements) and for the items query's code-prefix ordering.
 */
export const likePrefix = (term: string): string => `${escapeLike(term.toLowerCase())}%`;

/** An item pattern: the already folded term, escaped and wrapped in `%`. */
export const likeContains = (folded: string): string => `%${escapeLike(folded)}%`;
