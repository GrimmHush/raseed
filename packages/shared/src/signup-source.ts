/** M26 (D-197): how the signup owner heard of Raseed. Optional; stored as text on `companies."signupSource"`, no CHECK. */
export const SIGNUP_SOURCES = ['SEARCH', 'SOCIAL', 'REFERRAL', 'SALES', 'OTHER'] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];
