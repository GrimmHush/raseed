import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

/** The two steps to put the app on an iPhone or iPad home screen. Text only: the labels are the ones iOS shows.
 * Safari cannot tell whether the app is there already, so its user says so. */
export function IosInstallGuide({ onClose, onInstalled }: { onClose: () => void; onInstalled: () => void }) {
  const { t } = useTranslation('common');
  return (
    <Dialog open onClose={onClose} title={t('install.guide.title')} footer={(
      <>
        <Button variant="secondary" onClick={onClose}>{t('install.guide.later')}</Button>
        <Button onClick={onInstalled}>{t('install.guide.done')}</Button>
      </>
    )}>
      <IosInstallSteps />
    </Dialog>
  );
}

/** The steps alone, for Help & support, which is a dialog already. */
export function IosInstallSteps() {
  const { t } = useTranslation('common');
  return (
    <ol className="list-decimal space-y-2 ps-5 text-sm text-ink">
      <li>{t('install.guide.step1')}</li>
      <li>{t('install.guide.step2')}</li>
    </ol>
  );
}
