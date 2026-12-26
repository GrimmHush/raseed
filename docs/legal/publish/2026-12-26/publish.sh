#!/bin/sh
# Run in the production api container, with the two bodies in /tmp. Without --execute it is a dry run.
exec node dist/scripts/legal-publish.js --version 2026-12-26 --effective-at 2027-01-26 --material \
  --summary-en "Changing your plan (Part A, section 11): a larger plan, more seats or more projects can start now or with your next payment, as you choose. A smaller plan, fewer seats or projects, and moving between monthly and annual billing start with your next payment, so you keep what you paid for until then. Nothing else has changed since the version of 23 December 2026." \
  --summary-ar "تغيير الباقة (الجزء أ، القسم 11): يمكن للباقة الأكبر والمقاعد والمشاريع الإضافية أن تبدأ الآن أو مع دفعتكم التالية، حسب اختياركم. أما الباقة الأصغر، والمقاعد أو المشاريع الأقل، والانتقال بين الفوترة الشهرية والسنوية، فتبدأ مع دفعتكم التالية، ويبقى لكم ما دفعتم مقابله حتى ذلك الحين. ولم يتغير شيء آخر منذ إصدار 23 ديسمبر 2026." \
  --body-en-file /tmp/terms.en.md --body-ar-file /tmp/terms.ar.md --by "agent for the owner" "$@"
