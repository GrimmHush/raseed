// English resources, one object per namespace. i18n/index.ts imports this file dynamically, so each language is its
// own chunk and only the active one loads at start (M12).
import common from './common.json';
import auth from './auth.json';
import errors from './errors.json';
import settings from './settings.json';
import catalog from './catalog.json';
import movements from './movements.json';
import transfers from './transfers.json';
import counts from './counts.json';
import plan from './plan.json';
import assets from './assets.json';
import alerts from './alerts.json';
import reports from './reports.json';
import imports from './imports.json';
import guide from './guide.json';
import offline from './offline.json';
import billing from './billing.json';
import platform from './platform.json';
import landing from './landing.json';
import legal from './legal.json';

export default { common, auth, errors, settings, catalog, movements, transfers, counts, plan, assets, alerts, reports, imports, guide, offline, billing, platform, landing, legal };
