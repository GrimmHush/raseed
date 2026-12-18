import { ArrowLeftRight, BellRing, Coins, FileBarChart, FileSpreadsheet, Target, Users, WifiOff, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui/Card';

const FEATURES: { key: string; Icon: LucideIcon }[] = [
  { key: 'offline', Icon: WifiOff },
  { key: 'transfers', Icon: ArrowLeftRight },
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
      <div className="mx-auto grid max-w-6xl gap-4 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        {FEATURES.map(({ key, Icon }) => (
          <Card key={key} className="!bg-surface !shadow-none">
            <span className="flex h-9 w-9 items-center justify-center rounded-control bg-brand-50 text-brand-700">
              <Icon aria-hidden className="h-5 w-5" />
            </span>
            {/* h2: the features follow the hero h1 directly, and a heading level may not be skipped (axe heading-order). */}
            <h2 className="mb-1.5 mt-3 text-base font-semibold text-ink">{t(`features.${key}.title`)}</h2>
            <p className="text-sm leading-relaxed text-ink-muted">{t(`features.${key}.body`)}</p>
          </Card>
        ))}
      </div>
    </section>
  );
}
