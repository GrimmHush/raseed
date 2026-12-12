/**
 * D-100: the h1 of each role's home, in English. A guard that sends a role "home" (RequireRole's `/`) lands it here:
 * a storekeeper on Record, an accountant on Reports, management and the stores manager on the dashboard.
 */
export const HOME_H1: Readonly<Record<string, string>> = {
  STOREKEEPER: 'Record movement',
  ACCOUNTANT: 'Reports',
  STORES_MANAGER: 'Dashboard',
  MANAGEMENT: 'Dashboard',
};
