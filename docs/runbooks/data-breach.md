# Runbook: a personal-data breach

Owner: the owner (Saif) decides; the platform operator does the steps. Written in M16 (2026-12-15, Task 8; checklist
15 lines 34 to 36). Use it together with `incident.md`: that runbook declares the incident, keeps customers informed
and runs the postmortem; this one adds what a breach of personal data needs: containment, assessment, notification
and the evidence kept.

**Not legal advice.** On 2026-12-15 the owner adopted a working position from legal research that is not a lawyer's
opinion (D-147, `docs/legal/legal-answers-2026-12-15.md`, answer 11); no lawyer has reviewed it. Raseed tells an
affected customer of a breach within 48 hours of becoming aware (contract wording: "without undue delay and in any
event within 48 hours of becoming aware, with updates as facts emerge"; do not promise 24 hours). The customer, as
controller, notifies the ODPC within 72 hours; a notice after 72 hours states the reasons for the delay. For Raseed's
own controller data (billing, support, sign-in credentials and security data), Raseed notifies the ODPC directly, within
72 hours. Affected people are told in writing within a reasonable time (s43). A breach is notifiable where there is a
real risk of harm to the people concerned (s43(1)) or it falls in a category reg 37 deems notifiable. **[counsel]**:
the exact reg 37 categories (the official copy is a poor scan; until read, use the real-risk-of-harm test and record the
decision). The figure's source is quoted below: checklist 15 says "ODPC notification within 72 hours of
becoming aware of a qualifying breach; affected tenants notified without undue delay"
(`docs/raseed-checklists/15-privacy-legal-and-compliance.md`, "Breach response"), and `incident.md` §4 says the same
72 hours. The source of the figure: the Data Protection Act 2019 s43(1)(a) requires notifying the Data Commissioner
without delay and within 72 hours of becoming aware, where there is a real risk of harm; a late notice gives reasons
(s43(2)); a processor tells the controller without delay, ideally within 48 hours (s43(3)). (Read from snippets of the
Act, not the full text: **[counsel]** reads s43 itself.) The Data Protection (General) Regulations 2021 (LN 263) reg 37
defines "real risk of harm" and reg 38 sets what the notification must contain; the template below is to be checked
against reg 38 by **[counsel]** (it now follows the reg 38 contents from the research: description of the breach;
categories and approximate number of people and records; likely consequences; measures taken or proposed; a contact
point; reasons for any delay). Source:
https://www.odpc.go.ke/wp-content/uploads/2024/03/THE-DATA-PROTECTION-GENERAL-REGULATIONS-2021-1.pdf (checked
2026-12-15). **[counsel]** may still confirm the deadlines and what makes a breach "qualifying". Treat the 48 hours (to
the customer) and the 72 hours (to the ODPC) as running **from the moment you become aware**, and write that moment
down.

## Contacts

| Who | Contact |
|---|---|
| Decision maker | The owner (2026-12-15) |
| Backup if the owner cannot be reached | Mr Eid (owner, 2026-12-15), who has account access (`access-review.md`) |
| Counsel | None retained (owner, 2026-12-15). The **[counsel]** questions in this runbook stay open |
| ODPC (Office of the Data Protection Commissioner, Kenya) | The "Report a Data Breach" page: https://www.odpc.go.ke/report-a-data-breach/ ; phone 0207 801 800, 0796 954 269 or 0752 896 867 (from the ODPC site, checked 2026-12-15). Email address: not readable on the site, **[owner]** to take it from the ODPC itself |
| Tenants | The company's owner and MANAGEMENT users, from the platform console company page (`incident.md` §2) |
| Security reports come in at | `security@raseedstock.com` (`apps/web/public/.well-known/security.txt`), and the WhatsApp line +254 795 029 950 |

## 0. What counts

A personal-data breach is any loss of control over personal data Raseed holds: someone reads, copies, changes or
deletes it without the right to, or it becomes unavailable. Examples: one company sees another's rows; a database
dump or a backup key leaks; a credential with database or console access leaks; an operator's account is taken over;
personal data is found in a log or error report that others can read. What data Raseed holds and where:
`docs/privacy/data-inventory.md`.

## 1. Detect and declare

Sources that can show a breach:
- Sentry (errors in the EU project; a spike or a new issue emails the owner): `monitoring.md`;
- Better Stack monitors and heartbeats: `monitoring.md`;
- the platform audit trail (`GET /platform/audit` in the console; D-087): an operator action nobody remembers doing;
- `USER_LOGIN_LOCKED` emails and audit rows (D-109): many lockouts at once suggest password guessing;
- gitleaks in CI (D-092, `.gitleaks.toml`): a secret committed to the repository;
- a report to `security@`, the support line or a tenant.

Then:
1. Write down **when you became aware** (UTC) and how. This starts the clock.
2. Declare a Sev 1 incident (`incident.md` §1) and open the incident note `docs/incidents/YYYY-MM-DD-short-name.md`.
   Name tenants by company id only.
3. Tell the owner at once, whatever the hour.

## 2. Contain

Stop the leak before you study it. Pick what fits:
- **A leaked secret:** rotate it (`credential-rotation.md`, one section per secret: database roles, JWT secrets,
  `PLATFORM_MFA_KEY`, `TENANT_MFA_KEY`, Paystack, Resend, Sentry, the bucket keys, the age key).
- **Sign everyone out:** rotate the JWT secrets (`credential-rotation.md` "JWT secrets"): every session signed with the
  old secret ends.
- **One user's account:** a manager deactivates the user in Users; the session check re-reads `active` and
  `sessionVersion` on every request, so it takes effect at once (`docs/THREAT-MODEL.md` §1).
- **An operator's account:** deactivate the platform admin (`platform-mfa.md`, "Listing and deactivating admins"),
  then rotate `PLATFORM_JWT_SECRET` (`credential-rotation.md` "JWT secrets").
- **A bug that exposes data:** roll back (`rollback.md`) or take the route out of service, then fix forward.
- Keep the evidence: do not delete log lines, Sentry events or audit rows you are reading. Copy what you need into
  the incident note (ids and times, not the personal data itself).

## 3. Assess

Answer these in the incident note:
- **Which tenants:** company ids from Sentry's `companyId` tag, the API log lines' `companyId`, the audit rows.
- **Which people:** tenant users, the people named in free text (supervisors, suppliers, holders of equipment),
  platform operators, signup owners.
- **Which data:** the categories, using `docs/privacy/data-inventory.md` (identity and contact, credentials, sign-in
  IPs and devices, operational free text, billing).
- **How many** records and people, as an estimate with how you got it.
- **Raseed's role** for that data: controller (account, billing, security) or processor (what the tenant entered)
  (`docs/privacy/data-inventory.md` "Roles"). It decides who notifies whom.
- **Likely harm** to the people, and whether the data was encrypted or hashed (passwords are argon2id hashes; TOTP
  secrets are AES-256-GCM, D-110; backups are `age`-encrypted, D-082).
- **Is it "qualifying"?** The owner decides (no counsel is retained; the reg 37 categories stay **[counsel]**). Record the decision, who made it and when,
  even when the answer is "no notification".

## 4. Notify

The owner decides. The split (D-147; **[counsel]** may still confirm it):
- **Raseed as controller** (billing, support, sign-in credentials and security data): Raseed notifies the ODPC itself,
  within 72 hours of becoming aware, and tells the affected people in writing within a reasonable time.
- **Raseed as processor** (data the tenant entered, including the user account as it exists in the tenant): Raseed
  tells each affected tenant without undue delay and in any event within 48 hours of becoming aware, with updates as
  facts emerge, and with what the tenant needs for its own notification. The tenant, as controller, notifies the ODPC
  within 72 hours and tells its people.

Send the notices from the owner's mailbox, keep a copy of each in the incident note's folder, and record the time
sent. If not everything is known yet, send what is known and say when the rest will follow.

### ODPC notification (template, English)

The fields below are the facts to have ready. The ODPC has a "Report a Data Breach" page (https://www.odpc.go.ke/report-a-data-breach/); the form, channel and
required fields are **[owner]**: use the ODPC's own form. The template carries the reg 38 contents (description,
categories and approximate number of people and records, likely consequences, measures taken or proposed, contact
point, reasons for any delay). The customer, as controller, uses it for data Raseed processes for it; Raseed uses it for
its own controller data.

```text
To: Office of the Data Protection Commissioner, Kenya       [the Report a Data Breach page; email: owner]
From: the owner, trading as Raseed Stock (no registered business)  ODPC registration no.: none (exempt, `docs/privacy/dpia-screening.md`)
Contact: [name, role, email, phone]

1. When the breach happened (or the window):        [UTC]
2. When we became aware, and how:                    [UTC; source]
3. What happened:                                    [plain description]
4. Categories of data:                               [from docs/privacy/data-inventory.md]
5. Categories and approximate number of people:      [e.g. tenant users, about N]
6. Approximate number of records:                    [N, and how estimated]
7. Likely consequences for the people:               [...]
8. Measures taken to contain it:                     [...]
9. Measures taken or proposed to reduce the harm:    [...]
10. Whether the people have been or will be told:    [yes/no, when, how]
11. If this notice is late, why (reg 38):            [reasons; the notice is due within 72 hours]
12. What is still unknown, and when we will update:  [...]
```

### Tenant notification

Sent to each affected company's owner and MANAGEMENT users by email from `info@raseedstock.com`, and in short by
WhatsApp from the support line (the style of `incident.md` §2). Never name another tenant.

**English**

```text
Subject: Raseed: a security incident affecting your company's data

Dear [name],

On [date, time UTC] we became aware of a security incident at Raseed that affects data your company keeps in Raseed.

What happened: [plain description]
What data: [categories; for your company: number of users / records]
What we have done: [containment]
What you may want to do: [e.g. ask your users to change their password; check the audit log for ...]
What we still do not know: [...], and we will update you by [date, time].

You hold this data as the controller of your staff's and records' data. If you need to notify anyone yourselves,
this message gives the facts we have; ask us for anything else you need.

Contact: [owner name], [email], [phone].
Raseed
```

**Arabic (for native review, D-029)**

```text
الموضوع: رصيد: حادث أمني يخص بيانات شركتكم

السيد/السيدة [الاسم]،

في [التاريخ، الوقت بالتوقيت العالمي] علمنا بحادث أمني في رصيد يخص بيانات تحفظها شركتكم في رصيد.

ما الذي حدث: [وصف مبسط]
البيانات المعنية: [الفئات؛ لشركتكم: عدد المستخدمين / السجلات]
ما قمنا به: [إجراءات الاحتواء]
ما قد ترغبون في فعله: [مثلًا: الطلب من المستخدمين تغيير كلمة المرور؛ مراجعة سجل التدقيق بخصوص ...]
ما لا نعرفه بعد: [...]، وسنوافيكم بالمستجدات قبل [التاريخ، الوقت].

تحتفظون بهذه البيانات بصفتكم المتحكم في بيانات موظفيكم وسجلاتكم. إذا احتجتم إلى إبلاغ أي جهة بأنفسكم، فهذه الرسالة
تتضمن المعلومات المتوفرة لدينا؛ واطلبوا منا أي معلومات أخرى تحتاجونها.

للتواصل: [اسم المالك]، [البريد الإلكتروني]، [الهاتف].
رصيد
```

**WhatsApp (short), English**

> Raseed: we have found a security incident that affects your company's data in Raseed. We have [contained it / are
> containing it]. We are emailing the details to your managers now. Next update by [time].

**WhatsApp (short), Arabic (for native review, D-029)**

> رصيد: اكتشفنا حادثًا أمنيًا يخص بيانات شركتكم في رصيد. [تم احتواؤه / نعمل على احتوائه]. نرسل التفاصيل الآن بالبريد
> الإلكتروني إلى مديري شركتكم. التحديث القادم قبل [الوقت].

## 5. Keep the evidence

In the incident note (`incident.md` §5 template), add:
- the moment you became aware, and the source;
- the assessment (section 3) and the "qualifying" decision with who decided and when;
- every notice: to whom, when, the text sent;
- counsel's advice, with the date;
- the action items (`incident.md` §4).

The note names tenants by company id and people not at all. Keep copies of notices outside the repository if they
name people.

## 6. Afterwards

- Postmortem within 3 working days (`incident.md` §4).
- Update `docs/privacy/data-inventory.md`, `docs/THREAT-MODEL.md` or this runbook if the breach showed them wrong.
