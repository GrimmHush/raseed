# Raseed glossary, Arabic and English

**Status:** Draft, pending native review (M18, checklist 19). Built by an agent from the shipped locale files on 2026-12-17; the business partner's read is owed. Where this file and a locale file disagree, the locale file is what users see: fix this file, or raise the wording change.

**How to use it.** When you write new copy, use the term in this file, in both languages, so a word means the same thing on every screen. Domain meanings come from HANDOVER.md §3 (Glossary) and §4 (Roles). Numbers use Western digits (0-9) in both languages, with thousands separators (HANDOVER.md §12). Locale files are in `apps/web/src/locales/en/` and `apps/web/src/locales/ar/`; the source key below names the file and the key inside it. Where a term has two Arabic renderings, both are listed and marked "inconsistent: pick one"; the full list is in the last section.

## Company, people and roles

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Company | الشركة | The subscribing organisation (tenant). All data belongs to one company. | `common.json` `nav.company` |
| Company settings | إعدادات الشركة | Timezone, currency, back-dating limit and alert days for the whole company. | `settings.json` `company.title` |
| User | المستخدمون (plural) | A person with a sign-in, assigned one role. | `settings.json` `users.title` |
| Role | الدور | What a user may see and do. | `settings.json` `users.roleLabel` |
| Storekeeper | أمين مخزن | Records receipts, issues, returns and transfers for their own project only. | `settings.json` `users.roles.STOREKEEPER` |
| Accountant | محاسب | Sees assigned projects, enters and fixes unit prices; cannot change quantities. | `settings.json` `users.roles.ACCOUNTANT` |
| Stores manager | مدير مخازن / مدير المخزن | Controls the item catalog, approves edit requests, manages plans and assets, sees all projects. Inconsistent: pick one (see last section). | `settings.json` `users.roles.STORES_MANAGER`; `movements.json` `entry.overPlan.intro` |
| Management | الإدارة | Sees everything, manages users, billing and company settings. | `settings.json` `users.roles.MANAGEMENT` |
| Platform admin | مسؤول المنصة / المشرف | A Raseed operator who signs in to the platform console, not a company user. Inconsistent: pick one. | `settings.json` `audit.platformAdmin`; `platform.json` `audit.col.admin` |
| Seat | مقعد | One user account. Each project includes a set number of seats. | `billing.json` `summary.seats` |
| Home project | المشروع الرئيسي | The project a project-scoped user belongs to. | `settings.json` `audit.actions.USER_HOME_PROJECT_ASSIGNED` |
| Temporary password | كلمة المرور المؤقتة | A password Management gives a new or reset user; changed at next sign-in. | `settings.json` `users.password.title` |
| Two-step sign-in | تسجيل الدخول بخطوتين / التحقق بخطوتين | A code from an authenticator app, asked for after the password. Inconsistent: pick one. | `settings.json` `users.mfaReset.action`; `settings.json` `audit.actions.USER_MFA_ENROLLED` |
| Recovery code | رمز الاسترداد | A one-time code to sign in without the authenticator app. | `platform.json` `mfa.verify.recoveryCode` |
| Audit log | سجل التدقيق | The record of who did what, and when. | `common.json` `nav.audit` |
| Deactivate | إيقاف / تعطيل | Stop a user (or asset) from being used, keeping its history. Inconsistent: pick one. | `settings.json` `users.deactivate`; `assets.json` `deactivate`; `settings.json` `audit.actions.USER_DEACTIVATED` |
| Inactive | غير نشط / معطّل / غير فعّال | State after deactivation. Inconsistent: pick one. | `catalog.json` `inactive`; `assets.json` `inactive`; `imports.json` `issues.ITEM_INACTIVE` |

## Projects and stores

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Project | المشروع | A construction site or factory line. Has exactly one store in v1. | `common.json` `nav.project` |
| Store / warehouse | مخزن (plural المخازن) | The stock-holding place of a project. | `landing.json` `features.transfers.body`; `common.json` `app.tagline` |
| Archive (a project) | أرشفة | Close a project; its history stays, it takes no new movements. | `settings.json` `projects.archive` |
| Restore (a project) | استعادة | Bring an archived project back into use. | `settings.json` `projects.restore` |
| Archived | مؤرشف | State of a closed project. | `settings.json` `projects.archived` |
| Block | المبنى (plural المباني) | Optional location tag on an issue: a building on site. | `movements.json` `entry.tags.block` |
| Floor | الدور (plural الأدوار) | Optional location tag on an issue. | `movements.json` `entry.tags.floor` |
| Apartment | الشقة | Optional location tag on an issue. | `movements.json` `entry.tags.apartment` |
| Element | العنصر (plural العناصر) | Optional tag for the work the material is for (slab, columns, plaster). | `movements.json` `entry.tags.element` |
| Supervisor | المشرف | Optional tag on an issue: who on site took the material. Note: the same Arabic word is used for the platform admin. | `movements.json` `entry.tags.supervisor` |
| Project lists | القوائم | The allowed values for block, floor and element in one project. | `settings.json` `projects.manageLists` |
| Custom field | حقل مخصص (plural الحقول المخصصة) | An extra field the company adds to items or movements. | `common.json` `nav.customFields` |

## Items and catalog

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Item | الصنف (plural الأصناف) | A catalog entry (material). Company-wide. | `catalog.json` `title`; `movements.json` `picker.selected` |
| Catalog | قائمة الأصناف | The list of all items, controlled by the stores manager. | `movements.json` `editRequests.openCatalog` |
| Item code | رمز الصنف | The unique code of an item. | `catalog.json` `form.code` |
| Category | الفئة (plural الفئات) | A group of items. | `catalog.json` `form.category` |
| Unit | الوحدة | The unit an item is counted in. | `catalog.json` `form.unit` |
| Minimum quantity | الحد الأدنى للكمية | Stock level below which an alert opens; can be set per project. | `catalog.json` `form.minQty` |
| Tracks expiry | يتتبع تاريخ الانتهاء | The item's receipts carry an expiry date. | `catalog.json` `form.tracksExpiry` |
| Expiry date | تاريخ الانتهاء | The date a received batch expires. | `movements.json` `entry.expiry` |
| Item card | بطاقة الصنف | One item's ledger in a project: every movement and the running balance. | `movements.json` `card.title` |

## Movements

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Movement | حركة (plural الحركات) | An immutable ledger row that changes stock in one project. | `movements.json` `card.ledger` |
| Record movement | تسجيل حركة | The action and screen for entering a movement. | `common.json` `nav.movements` |
| Movement type | نوع الحركة | Which kind of movement it is (below). | `movements.json` `entry.type` |
| Opening balance | رصيد افتتاحي | Stock already on hand when the project starts using Raseed. | `movements.json` `types.OPENING_BALANCE` |
| Receipt | استلام / إيصال | Goods coming into the store from a supplier. Inconsistent: pick one (إيصال is also the payment receipt). | `movements.json` `types.RECEIPT`; `movements.json` `card.goToPending` |
| Issue | صرف / إصدار | Goods leaving the store for use on site. Inconsistent: pick one. | `movements.json` `types.ISSUE`; `assets.json` `issueNotes` |
| Return from site | مرتجع من الموقع | Unused goods coming back to the store from site. | `movements.json` `types.RETURN_FROM_SITE` |
| Return to supplier | مرتجع إلى المورد | Goods sent back to the supplier. | `movements.json` `types.RETURN_TO_SUPPLIER` |
| Transfer out | تحويل صادر | Goods leaving this project's store for another project. | `movements.json` `types.TRANSFER_OUT` |
| Transfer in | تحويل وارد | Goods arriving from another project's store. | `movements.json` `types.TRANSFER_IN` |
| Adjustment | تسوية | A correction to stock after a count, in or out, with a reason. Note: تسوية also means "resolve" on the platform console. | `movements.json` `types.ADJUSTMENT` |
| In / Out (direction) | وارد / صادر | Whether a movement adds or removes stock. | `movements.json` `card.in`; `movements.json` `card.out` |
| Void | إلغاء | Cancel a movement so it no longer counts; the row stays visible. Note: إلغاء is also "Cancel". | `movements.json` `types.VOID` |
| Voided | ملغاة | State of a voided movement. | `movements.json` `card.voided` |
| Correct (a movement) | تصحيح | Replace a movement's quantity, price or date, with a reason. | `movements.json` `card.rowActions.correct` |
| Edit request | طلب تعديل (plural طلبات التعديل) | A request to correct or void an older movement, or to issue beyond plan, waiting for approval. | `common.json` `nav.editRequests` |
| Approve | موافقة | Accept an edit request. | `movements.json` `editRequests.approve` |
| Reject | رفض | Refuse an edit request. | `movements.json` `editRequests.reject` |
| Pending | معلق | Waiting for a decision. | `movements.json` `editRequests.status.PENDING` |
| Reason | السبب | Required explanation on voids, adjustments, corrections and cancellations. | `movements.json` `void.reason` |
| Balance | الرصيد | Quantity (and value) on hand after a movement. | `movements.json` `card.balance` |
| Available | المتاح | Quantity that can be issued or sent now. | `movements.json` `entry.available` |

## Transfers

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Transfer | تحويل (plural التحويلات) | Moving goods from one project's store to another. | `common.json` `nav.transfers` |
| Dispatch | إرسال | Send a transfer; stock leaves the source project. | `transfers.json` `new.submit` |
| In transit | قيد الشحن | Dispatched but not yet received. | `transfers.json` `status.DISPATCHED` |
| Receive | استلام | Confirm what arrived; stock enters the destination project. | `transfers.json` `receive.title` |
| Received | تم الاستلام | All lines arrived in full. | `transfers.json` `status.RECEIVED` |
| Short | ناقص | Received less than was sent. | `transfers.json` `status.PARTIALLY_RECEIVED` |
| Shortfall value | قيمة النقص | Value of what was sent but not received. | `transfers.json` `detail.shortValue` |
| Incoming / Outgoing | الوارد / الصادر | Transfers into or out of a project. | `transfers.json` `tabs.incoming`; `transfers.json` `tabs.outgoing` |
| Source project | المشروع المرسل | The project that sends. | `transfers.json` `new.sourcePlaceholder` |
| Destination project | المشروع المستلم | The project that receives. | `transfers.json` `new.destinationPlaceholder` |
| Document number | رقم المستند | Optional paper reference for the transfer. | `transfers.json` `new.docNo` |
| Line | البند | One item and quantity within a transfer. | `transfers.json` `new.line` |

## Valuation and prices

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Unit price | سعر الوحدة | Price per unit entered on a receipt. | `movements.json` `editRequests.fields.unitPrice` |
| Unit cost | تكلفة الوحدة | Cost per unit carried on a movement after valuation. | `movements.json` `card.unitCost` |
| Average cost | متوسط التكلفة | Weighted average cost of stock on hand. | `movements.json` `card.avgCost` |
| Value | القيمة | Quantity times cost. | `movements.json` `card.value` |
| Price pending | سعر معلق / السعر معلق | A receipt recorded without a price, waiting for one. Minor wording difference (with and without the article). | `alerts.json` `types.PRICE_PENDING`; `movements.json` `card.pricePending` |
| Provisional | مؤقت | A value or report that may change because a receipt is still price-pending. | `common.json` `dashboard.provisional`; `reports.json` `provisional` |
| Total stock value | إجمالي قيمة المخزون | Value of all stock on hand. | `common.json` `dashboard.stockValue` |
| Currency (KES) | شلن / شلن كيني | Kenyan shilling, the billing and default company currency. Inconsistent: pick one (HANDOVER §12 says شلن). | `common.json` `currency.KES`; `billing.json` `kes` |

## Plans vs actual

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Plan (project) | الخطة | The planned quantities of items for a project, from the bill of quantities. Not the subscription plan. | `common.json` `nav.plan` |
| Plan line | بند خطة (plural بنود الخطة) | Planned quantity of one item, optionally per block and/or element. | `plan.json` `addTitle` |
| Plan vs actual | الخطة مقابل الفعلي | Planned quantity compared with what was issued less returned. | `plan.json` `title` |
| Planned | المخطط | The planned quantity. | `plan.json` `planned` |
| Actual | الفعلي | Issued minus returned. | `plan.json` `actual` |
| Remaining | المتبقي | Planned minus actual. | `plan.json` `remaining` |
| Over plan | تجاوز الخطة | Actual is above planned. | `plan.json` `overrun` |

## Assets

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Asset | الأصل (plural الأصول) | Company tools and equipment tracked by quantity and custody. | `assets.json` `name` |
| Assign | تخصيص | Hand asset units to a project or a person. | `assets.json` `assign.open` |
| Asset assignments | عهد الأصول | Report of who holds which asset units. Inconsistent with "Assign" (تخصيص) and with سُلّم in imports: pick one. | `reports.json` `names.ASSET_ASSIGNMENTS` |
| Return (asset) | إرجاع | Asset units coming back, with a condition. | `assets.json` `return.open` |
| Condition | الحالة | Good, needs maintenance, damaged or lost. | `assets.json` `condition` |
| Asset register | سجل الأصول | Report listing all assets. | `reports.json` `names.ASSETS` |

## Reports and exports

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Report | التقرير (plural التقارير) | A filtered table you can download as PDF or Excel. | `common.json` `nav.reports` |
| Dashboard | لوحة المعلومات | The home screen with totals and alerts. | `common.json` `nav.dashboard` |
| Stock on hand | المخزون الحالي | Quantity of each item in stock now. | `reports.json` `names.STOCK_ON_HAND` |
| Stock valuation | تقييم المخزون | Value of stock on hand. | `reports.json` `names.STOCK_VALUATION` |
| Fast and slow movers | الأصناف الأسرع والأبطأ حركة | Items issued most and least often. | `reports.json` `names.MOVERS` |
| Consumption | الاستهلاك | What was issued and used, per item. | `reports.json` `names.CONSUMPTION` |
| Returns | المرتجعات | Report of returns from site and to supplier. | `reports.json` `names.RETURNS` |
| Purchases by supplier | المشتريات حسب المورد | Receipts added up by supplier and item. | `reports.json` `names.PURCHASES` |
| All projects (consolidated) | كل المشاريع (مجمّع) | One report across every project. | `reports.json` `allProjects` |
| Data export | تصدير البيانات | A full copy of the company's data, requested by Management. | `billing.json` `export.title` |

## Imports

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Import centre | مركز الاستيراد | Where Excel files are uploaded to bring in data. | `imports.json` `title` |
| Template | القالب | The Excel file to fill in for an import. | `imports.json` `downloadTemplate` |
| Historical movements | الحركات السابقة | Past movements brought in from an earlier system. | `imports.json` `kinds.MOVEMENTS` |
| Preview | معاينة | What an import will do, before it is confirmed. | `imports.json` `preview.title` |
| Confirm import | تأكيد الاستيراد | Apply the previewed file. | `imports.json` `preview.confirm` |
| Undo import | تراجع عن الاستيراد | Reverse a confirmed import. | `imports.json` `undo.button` |
| Issue report | تقرير المشاكل / تقرير مشكلات | Download listing the problems found in a file. Minor spelling variant (المشاكل and مشكلات). | `imports.json` `preview.downloadIssues`; `settings.json` `audit.actions.IMPORT_ISSUES_EXPORTED` |

## Offline and sync

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Offline | غير متصل | No connection; entries are saved on the phone. | `offline.json` `indicator.offline` |
| Online | متصل | Connected. | `offline.json` `indicator.online` |
| Sync | المزامنة | Sending saved entries to the server. | `offline.json` `sync.title` |
| Waiting to sync | بانتظار المزامنة | Saved on the phone, not yet sent. | `offline.json` `sync.pendingTitle` |
| Entry | قيد (plural القيود) | One saved movement waiting to sync. | `offline.json` `signOut.title` |
| Refused by the server | رفضها الخادم | An entry the server would not accept; it needs editing or discarding. | `offline.json` `sync.issuesTitle` |
| Discard | تجاهل | Drop a refused entry. | `offline.json` `sync.discard` |
| Offline queue | طابور عدم الاتصال | The list of entries saved while offline. | `platform.json` `metrics.col.viaQueueShare` |

## Billing and subscription

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Billing | الفوترة | The page for the subscription, invoices and payments. | `common.json` `nav.billing` |
| Subscription | الاشتراك | The company's paid use of Raseed. | `billing.json` `summary.title` |
| Plan (subscription) | الباقة / الخطة | Basic, Professional or Enterprise. Inconsistent: pick one; الخطة is also the project plan. | `billing.json` `summary.plan`; `settings.json` `audit.actions.SUBSCRIPTION_PLAN_CHANGED` |
| Billing period | مدة الفوترة | Monthly or annual. | `billing.json` `summary.interval` |
| Trial | فترة تجريبية / تجربة | Free first period, before the first payment. Inconsistent: pick one. | `billing.json` `status.TRIALING`; `platform.json` `status.TRIALING` |
| Grace period | الدفع متأخر / فترة سماح | Payment is overdue but the app still works, until read-only. The tenant screen says "Payment overdue", the console says "Grace period". Pick one Arabic term. | `billing.json` `status.GRACE`; `platform.json` `status.GRACE` |
| Read-only | للقراءة فقط | Data can be viewed and exported but not changed, until payment. | `billing.json` `status.READ_ONLY` |
| Cancel subscription | إلغاء الاشتراك | End the subscription at the end of the period. | `billing.json` `cancel.title` |
| Renew | التجديد | Pay for the next period. | `billing.json` `actions.renewNow` |
| Upgrade / Downgrade | ترقية / تخفيض | Move to a larger or smaller plan. | `billing.json` `actions.upgrade`; `billing.json` `actions.downgrade` |
| Extra seat | المقعد الإضافي | A seat bought beyond the plan's allowance. | `billing.json` `table.extraSeat` |
| Extra project | المشروع الإضافي | A project bought beyond the plan's allowance. | `billing.json` `table.extraProject` |
| Invoice | الفاتورة (plural الفواتير) | A bill for an amount owed. | `billing.json` `invoices.number` |
| Open / Paid / Void (invoice) | مفتوحة / مدفوعة / ملغاة | Invoice states. | `billing.json` `invoices.status_OPEN` |
| Payment | دفعة (plural المدفوعات) | Money received against an invoice. | `platform.json` `detail.payments` |
| Payment receipt | إيصال | Proof of payment sent by email. | `billing.json` `pay.email` |
| Refund | استرداد | Money paid back to the company. | `settings.json` `audit.actions.SUBSCRIPTION_REFUND_RECORDED` |
| Setup fee | رسوم الإعداد | One-off fee for onboarding, with or without data migration. | `platform.json` `detail.setupFee.title` |
| M-Pesa | إم-بيسا | Mobile money payment method. | `billing.json` `pay.mpesa` |

## Alerts

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Alert | التنبيهات (plural) | A condition that needs someone's attention. | `alerts.json` `title` |
| Below minimum quantity | أقل من الحد الأدنى للكمية | Stock fell under the item's minimum. | `alerts.json` `types.MIN_QTY` |
| Expiring soon | ينتهي قريبا | Stock will expire within the company's alert days. | `alerts.json` `types.EXPIRY_SOON` |
| Expired | منتهي الصلاحية | Stock past its expiry date. | `alerts.json` `types.EXPIRED` |
| Plan fully issued | تم صرف الخطة بالكامل | Everything planned has been issued. | `alerts.json` `types.PLAN_REACHED` |
| Plan exceeded | تجاوز الخطة | More issued than planned. | `alerts.json` `types.PLAN_EXCEEDED` |
| Transfer not received | تحويل لم يُستلم | A transfer stayed in transit past the overdue days. | `alerts.json` `types.TRANSFER_OVERDUE` |
| Transfer received short | تحويل استُلم ناقصا | A transfer arrived with less than was sent. | `alerts.json` `types.TRANSFER_SHORT` |

## Platform console

| English | Arabic | Meaning | Source key |
|---|---|---|---|
| Platform console | لوحة المنصة | The operators' screens across all companies. | `platform.json` `nav.title` |
| Companies | الشركات | List of all tenant companies. | `platform.json` `nav.companies` |
| Metrics | المؤشرات | Weekly sign-ups, activation, revenue and cancellations. | `platform.json` `nav.metrics` |
| Unmatched payment event | أحداث دفع غير مطابقة | A payment provider message that matched no invoice. | `platform.json` `events.title` |
| Unapplied payment | دفعة غير مطبّقة | A payment not applied to an invoice; resolved by hand. | `settings.json` `audit.actions.PAYMENT_UNAPPLIED` |
| Resolve | تسوية | Mark an unapplied payment as handled. Note: same word as Adjustment. | `platform.json` `detail.resolve.button` |

## Inconsistencies found

Each row is one English term that ships with more than one Arabic rendering, or one Arabic word used for two different terms. None is changed here; the business partner picks, then the locale files are fixed.

| English | Arabic renderings | Keys |
|---|---|---|
| Plan (subscription) | الباقة; الخطة | الباقة: `billing.json` `summary.plan`, `table.plan`, `table.current`; `platform.json` `companies.col.plan`. الخطة: `settings.json` `audit.actions.SUBSCRIPTION_PLAN_CHANGED`; `billing.json` `refundRule`, `cancel.warning` (خطتك); `errors.json` `SUBSCRIPTION_RENEWAL_DUE`, `PLAN_DOWNGRADE_BLOCKED`; also the ar emails in `apps/api/src/email/templates.ts` (الخطة الشهرية, سعر الخطة). الخطة is also the project plan (`common.json` `nav.plan`). |
| Receipt (goods in) | استلام; إيصال | استلام: `movements.json` `types.RECEIPT`, `reports.json` `provisional`. إيصال: `movements.json` `card.provisional_one`, `card.provisional_other`, `card.goToPending`. إيصال is also the payment receipt (`billing.json` `pay.email`). |
| Issue (goods out) | صرف; إصدار | صرف: `movements.json` `types.ISSUE`. إصدار: `assets.json` `issueNotes` (ملاحظات الإصدار), while the same screen uses صرف for `issued`. |
| Stores manager | مدير مخازن / مدير المخازن; مدير المخزن | `settings.json` `users.roles.STORES_MANAGER`, `common.json` `dashboard.setup.items.other`; vs `movements.json` `entry.overPlan.intro` (مدير المخزن). |
| Platform admin | مسؤول المنصة; المشرف | `settings.json` `audit.platformAdmin`, `platform.json` `audit.actions.PLATFORM_ADMIN_DEACTIVATED`; vs `platform.json` `audit.col.admin`, `audit.unknownAdmin`. المشرف is also the site supervisor tag (`movements.json` `entry.tags.supervisor`). |
| Two-step sign-in | تسجيل الدخول بخطوتين; التحقق بخطوتين | `settings.json` `users.mfaReset.*`; vs `settings.json` `audit.actions.USER_MFA_*`, `platform.json` `mfa.verify.title`. Reset is also إعادة تعيين (`settings.json` `audit.actions.USER_MFA_RESET`) vs إعادة ضبط (`platform.json` `audit.actions.PLATFORM_MFA_RESET`). |
| Deactivate | إيقاف; تعطيل | `settings.json` `users.deactivate`, `users.deactivateFor`; vs `assets.json` `deactivate`, `settings.json` `audit.actions.USER_DEACTIVATED`, `imports.json` `undo.deactivate`. |
| Inactive | غير نشط; معطّل; غير فعّال | `catalog.json` `inactive`, `settings.json` `users.inactive`; vs `assets.json` `inactive`; vs `imports.json` `issues.ITEM_INACTIVE`. |
| Trial | فترة تجريبية; تجربة | `billing.json` `status.TRIALING`; vs `platform.json` `status.TRIALING`, `billing.json` `banner.trialing_*` (التجربة). |
| Grace (payment overdue) | الدفع متأخر; فترة سماح | `billing.json` `status.GRACE`; vs `platform.json` `status.GRACE`, `detail.graceEnds`. The English differs too (Payment overdue vs Grace period). |
| KES | شلن; شلن كيني | `common.json` `currency.KES`; vs `billing.json` `kes`, `platform.json` `kes`, `platform.json` `detail.record.amount`. HANDOVER §12 says شلن. |
| Asset assignment | تخصيص; عهد; سُلّم | `assets.json` `assign.open`, `settings.json` `audit.actions.ASSET_ASSIGNED`; vs `reports.json` `names.ASSET_ASSIGNMENTS`; vs `imports.json` `undo.reasons.ASSET_ASSIGNED`. |
| Asset return | إرجاع; إعادة | `assets.json` `return.open`; vs `settings.json` `audit.actions.ASSET_RETURNED` (تمت إعادة أصل). |
| Price pending | سعر معلق; السعر معلق | `alerts.json` `types.PRICE_PENDING`; vs `movements.json` `card.pricePending`. Minor. |
| Import issue report | تقرير المشاكل; تقرير مشكلات | `imports.json` `preview.downloadIssues`; vs `settings.json` `audit.actions.IMPORT_ISSUES_EXPORTED`. Minor. |
| Void / Cancel (collision) | إلغاء for both | `movements.json` `types.VOID`, `card.rowActions.void`; and `common.json` `actions.cancel`, `transfers.json` `cancel.open`, `billing.json` `cancel.title`. One Arabic word, two actions: confirm this reads clearly, or pick a distinct word for Void. |
| Adjustment / Resolve (collision) | تسوية for both | `movements.json` `types.ADJUSTMENT`; and `platform.json` `detail.resolve.button`. The console is operator-only, so this is low risk. |
