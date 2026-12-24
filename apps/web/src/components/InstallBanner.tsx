import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { dismiss, prompt, readInstall, subscribeInstall } from '../pwa/installStore';
import { readUpdate, subscribeUpdate } from '../pwa/updateStore';
import { IosInstallGuide } from './IosInstallGuide';

/**
 * "Install Raseed" (M13-g): after the first save or sync, on a device that can install and has not. Where the browser
 * offers a prompt the button calls it; on iOS the button opens the how-to. The update banner takes priority.
 */
export function InstallBanner() {
  const { t } = useTranslation('common');
  const { pathname } = useLocation();
  const { canPrompt, visible } = useSyncExternalStore(subscribeInstall, readInstall);
  const update = useSyncExternalStore(subscribeUpdate, readUpdate);
  const [guide, setGuide] = useState(false);
  const updateShowing = update.needRefresh || update.offlineReady || update.required;
  // Platform screens are a different realm (D-054); the shell is not mounted there, this is the belt to its braces.
  if (!visible || updateShowing || pathname.startsWith('/platform')) return null;

  // Final review M5: the guide is a sibling of the live region, not inside it (a screen reader would announce the whole
  // dialog as a status update), and the buttons wrap under the message on a narrow screen (320 px, Arabic).
  return (
    <>
      <div role="status" className="flex flex-wrap items-center justify-between gap-3 bg-brand-50 px-4 py-2 text-sm text-brand-700">
        <span>{t('install.message')}</span>
        <span className="flex items-center gap-2">
          {canPrompt ? (
            <button type="button" onClick={() => void prompt()} className="min-h-11 rounded-full bg-brand-700 px-4 font-semibold transition duration-150 hover:bg-brand-800 active:scale-[0.97] text-white">
              {t('install.install')}
            </button>
          ) : (
            <button type="button" onClick={() => setGuide(true)} className="min-h-11 rounded-full bg-brand-700 px-4 font-semibold transition duration-150 hover:bg-brand-800 active:scale-[0.97] text-white">
              {t('install.howTo')}
            </button>
          )}
          <button type="button" onClick={() => dismiss(Date.now())} className="min-h-11 px-3">
            {t('install.dismiss')}
          </button>
        </span>
      </div>
      {guide && <IosInstallGuide onClose={() => setGuide(false)} />}
    </>
  );
}
