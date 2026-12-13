import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

/** The two steps to put the app on an iPhone or iPad home screen. Text only: the labels are the ones iOS shows. */
export function IosInstallGuide({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('common');
  return (
    <Dialog open onClose={onClose} title={t('install.guide.title')} footer={<Button className="min-h-11" onClick={onClose}>{t('install.guide.done')}</Button>}>
      <ol className="list-decimal space-y-2 ps-5 text-sm text-ink">
        <li>{t('install.guide.step1')}</li>
        <li>{t('install.guide.step2')}</li>
      </ol>
    </Dialog>
  );
}
