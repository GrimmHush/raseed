import { ArrowLeftRight, BellRing, Coins, FileBarChart, FileSpreadsheet, Target, Users, WifiOff, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const LARGE = 'mt-24 text-3xl font-semibold leading-tight tracking-tight rtl:leading-snug rtl:tracking-normal';
/** The two features a site buys Raseed Stock for are large panels; the others stay quiet beside them. */
const PANELS = {
  dark: { box: 'bg-brand-950 text-white lg:col-span-3 lg:p-10', icon: 'text-brand-300', title: LARGE, body: 'text-brand-100/80' },
  teal: { box: 'bg-brand-700 text-white lg:col-span-3 lg:p-10', icon: 'text-white', title: LARGE, body: 'text-brand-100' },
  quiet: { box: 'bg-surface lg:col-span-2', icon: 'text-brand-700', title: 'mt-5 text-xl font-semibold tracking-tight text-ink rtl:tracking-normal', body: 'text-ink-muted' },
} as const;

const FEATURES: { key: string; Icon: LucideIcon; panel?: keyof typeof PANELS }[] = [
  { key: 'offline', Icon: WifiOff, panel: 'dark' },
  { key: 'transfers', Icon: ArrowLeftRight, panel: 'teal' },
  { key: 'reports', Icon: FileBarChart },
  { key: 'alerts', Icon: BellRing },
  { key: 'imports', Icon: FileSpreadsheet },
  { key: 'roles', Icon: Users },
  { key: 'valuation', Icon: Coins },
  { key: 'planVsActual', Icon: Target },
];

export function LandingFeatures() {
  const { t } = useTranslation('landing');
  return (
    <section id="features" className="bg-white">
      <div className="mx-auto grid max-w-6xl gap-4 px-4 pb-20 sm:grid-cols-2 sm:px-6 lg:grid-cols-6">
        {FEATURES.map(({ key, Icon, panel = 'quiet' }) => {
          const look = PANELS[panel];
          return (
            <div key={key} className={`flex flex-col rounded-card p-7 ${look.box}`}>
              <Icon aria-hidden className={`h-7 w-7 ${look.icon}`} strokeWidth={1.75} />
              {/* h2: the features follow the hero h1 directly, and a heading level may not be skipped (axe heading-order). */}
              <h2 className={look.title}>{t(`features.${key}.title`)}</h2>
              <p className={`mt-2 text-md leading-relaxed ${look.body}`}>{t(`features.${key}.body`)}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
