/**
 * The level of this web client (M13-e, advisory). The API sends the minimum level it wants in the
 * X-Raseed-Min-Client header; a client below it prompts the user to update, and no request is ever refused.
 * Bump it only with a breaking API change, together with MIN_CLIENT_LEVEL on the API after the web release.
 */
export const CLIENT_LEVEL = 1;

/** The response header carrying the minimum client level. */
export const MIN_CLIENT_HEADER = 'x-raseed-min-client';
