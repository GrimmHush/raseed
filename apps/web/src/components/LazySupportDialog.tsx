import { useEffect, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from './ui/Alert';

type Props = { open: boolean; onClose: () => void };

let Loaded: ComponentType<Props> | undefined;
async function preload(): Promise<void> {
  Loaded = (await import('./SupportDialog')).SupportDialog;
}

/**
 * Help & support in a chunk of its own (the JS budget, M33): few open it, and none before the first paint. Fetched when
 * the browser is idle with the offline screens (preloadOfflineRoutes), because it must open without a connection. Not a
 * lazyRoute: that reloads the page on a failed chunk, and someone who asks for help halfway through a form would lose
 * what they typed. A failure is said instead, and the next press tries again.
 */
function LazySupportDialog(props: Props) {
  const { t } = useTranslation(['common', 'errors']);
  const [Dialog, setDialog] = useState(() => Loaded);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (Dialog) return undefined;
    let live = true;
    preload().then(() => { if (live) setDialog(() => Loaded); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [Dialog]);
  if (Dialog) return <Dialog {...props} />;
  if (!failed) return null;
  return (
    <div className="toast fixed inset-x-0 z-50 mx-auto w-fit max-w-full px-4">
      <Alert tone="warning">
        <span className="flex flex-wrap items-center gap-x-4">
          {t('errors:supportLoad')}
          <button type="button" onClick={props.onClose} className="min-h-11 font-semibold underline">{t('common:support.close')}</button>
        </span>
      </Alert>
    </div>
  );
}

export const SupportDialog = Object.assign(LazySupportDialog, { preload });
