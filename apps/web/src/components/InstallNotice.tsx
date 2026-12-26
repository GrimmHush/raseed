import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { dismissInstallAsk, markInstalled, mayAskToInstall, prompt, readInstall, subscribeInstall } from '../pwa/installStore';
import { readUpdate, subscribeUpdate } from '../pwa/updateStore';
import { IosInstallGuide } from './IosInstallGuide';
import { Notice } from './ui/Notice';

/** Asks to install the app (D-224; when is installStore's). An update to take comes first. */
export function InstallNotice() {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  // Every screen mounts its own shell, so this is decided once per screen.
  const [asking, setAsking] = useState(() => mayAskToInstall());
  const [guide, setGuide] = useState(false);
  const { available, canPrompt } = useSyncExternalStore(subscribeInstall, readInstall);
  const update = useSyncExternalStore(subscribeUpdate, readUpdate);
  if (!session || !asking || !available || update.needRefresh || update.required) return null;

  function dismiss() {
    dismissInstallAsk();
    setAsking(false);
  }
  return (
    <>
      <Notice data-testid="install-notice">
        <span>{t('install.message')}</span>
        <span className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => (canPrompt ? void prompt() : setGuide(true))} className="min-h-11 px-3 font-semibold text-brand-700 underline">
            {t(canPrompt ? 'install.install' : 'install.howTo')}
          </button>
          <button type="button" onClick={dismiss} className="min-h-11 px-3 text-ink-muted">{t('install.dismiss')}</button>
        </span>
      </Notice>
      {guide && <IosInstallGuide onClose={() => setGuide(false)} onInstalled={() => { markInstalled(); setGuide(false); setAsking(false); }} />}
    </>
  );
}
