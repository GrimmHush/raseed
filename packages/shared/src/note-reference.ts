/**
 * The reference of a receipt, an issue or a transfer (D-244): the first eight characters of its id, short enough to read
 * out. The printed note, the screens and the search share it, so that one can be found from the other. An entry of several
 * items goes by its `documentId`, and any other movement by its own id.
 */
export const noteReference = (id: string): string => id.slice(0, 8).toUpperCase();
