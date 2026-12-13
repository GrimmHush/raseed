/**
 * The level of this web client (M13-e, advisory). The API sends the minimum level it wants in the
 * X-Raseed-Min-Client header; a client below it prompts the user to update, and no request is ever refused.
 * Bump it only with a breaking API change, together with MIN_CLIENT_LEVEL on the API after the web release.
 */
// 2: M14 O4 (D-107), GET /assets and /assets/:id send availableQty and value as null to a STOREKEEPER or ACCOUNTANT.
export const CLIENT_LEVEL = 2;

/** The response header carrying the minimum client level. */
export const MIN_CLIENT_HEADER = 'x-raseed-min-client';
