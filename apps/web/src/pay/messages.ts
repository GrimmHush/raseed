/** The checkout page's words. Not in src/locales: the page loads none of the app, i18next included. */
export const MESSAGES = {
  en: {
    title: 'Pay for Raseed Stock',
    loading: 'Opening the secure payment window…',
    open: 'Complete your payment in the window. Paddle takes the payment for Raseed Stock.',
    closed: 'You closed the payment window. If you did not finish, nothing was charged.',
    failed: 'The payment window could not open. Check your connection, turn off any ad blocker for this page, then try again.',
    missing: 'There is no payment to show here. Start from the billing page.',
    retry: 'Try again',
    back: 'Back to billing',
  },
  ar: {
    title: 'ادفع لاشتراك رصيد ستوك',
    loading: 'جارٍ فتح نافذة الدفع الآمنة…',
    open: 'أكمل الدفع في النافذة. تتولى Paddle تحصيل الدفعة لصالح رصيد ستوك.',
    closed: 'أغلقت نافذة الدفع. إذا لم تُكمل الدفع، فلم يُخصم أي مبلغ.',
    failed: 'تعذّر فتح نافذة الدفع. تحقق من اتصالك، وأوقف مانع الإعلانات في هذه الصفحة، ثم حاول مجددًا.',
    missing: 'لا توجد دفعة لعرضها هنا. ابدأ من صفحة الفوترة.',
    retry: 'حاول مجددًا',
    back: 'العودة إلى الفوترة',
  },
} as const;

export type PayState = 'loading' | 'open' | 'closed' | 'failed' | 'missing';
