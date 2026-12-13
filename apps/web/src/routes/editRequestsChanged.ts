/**
 * Told to the nav so its pending badge follows a decision without a reload. A module of its own so the
 * nav, which is in the entry chunk, does not pull the EditRequests screen in with it (M12).
 */
export const EDIT_REQUESTS_CHANGED = 'raseed:edit-requests-changed';
