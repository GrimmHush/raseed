import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { recentRequestIds } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useOffline } from '../offline/OfflineProvider';
import { buildDiagnostic } from '../support/diagnostic';
import { displayWhatsapp, mailtoLink, supportConfig, whatsappLink } from '../support/supportConfig';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

type Mode = 'support' | 'report' | 'suggest';

const LINK = 'font-medium text-brand-700 underline-offset-2 hover:underline';
/** A link styled as the secondary button, for the `mailto:` actions. */
const LINK_BUTTON =
  'inline-flex min-h-11 items-center rounded-control border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2';

/**
 * Help & support (M18 Task 10, owner answers O3 and Q4, D-167): the support channels, "Report a problem" and "Suggest
 * an improvement". It reads nothing from the network, so it works signed out (the sign-in screens) and offline.
 * WhatsApp is the owner's number unless the build names another (M27, D-198), its link never carries text (D-147), and
 * the support hours follow it. The problem report is a
 * plain-text block the user copies or emails themselves (`buildDiagnostic`); nothing is sent from here.
 */
export function SupportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation('common');
  const { session } = useAuth();
  const offline = useOffline();
  const [mode, setMode] = useState<Mode>('support');
  const [report, setReport] = useState('');
  const [copied, setCopied] = useState<'done' | 'manual' | null>(null);
  const { email, whatsapp, statusUrl } = supportConfig();

  // T10 review I1 (WCAG 2.4.3): a mode switch unmounts the button that had focus. Focus moves to the new mode's title,
  // so it is announced and the next Tab starts inside the dialog, never from <body>. Not on open: Dialog handles that.
  const titleRef = useRef<HTMLSpanElement>(null);
  const shownMode = useRef(mode);
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    titleRef.current?.focus();
  }, [mode]);

  function showReport() {
    // A snapshot, taken when the user asks: what they copy is what they see.
    setReport(buildDiagnostic({
      release: import.meta.env.VITE_RELEASE,
      now: new Date(),
      session,
      locale: i18n.language,
      online: offline ? offline.online : navigator.onLine,
      pending: offline ? offline.pending : null,
      lastSyncError: offline?.lastError?.code ?? null,
      requestIds: recentRequestIds(),
    }));
    setCopied(null);
    setMode('report');
  }

  /** As SyncIssues' "Copy details": without a clipboard the block stays on screen to copy by hand. */
  async function copyReport() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(report);
      setCopied('done');
    } catch {
      setCopied('manual');
    }
  }

  function close() {
    setMode('support');
    onClose();
  }

  const titleText = mode === 'report' ? t('support.reportTitle') : mode === 'suggest' ? t('support.suggestTitle') : t('support.title');
  const title = <span ref={titleRef} tabIndex={-1} data-testid="support-dialog-title">{titleText}</span>;
  const back = mode !== 'support' && (
    <Button variant="ghost" onClick={() => setMode('support')}>{t('support.back')}</Button>
  );

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      describedBy="support-dialog-intro"
      footer={<>{back}<Button variant="secondary" onClick={close}>{t('support.close')}</Button></>}
    >
      {mode === 'support' && (
        <div className="space-y-4 text-sm">
          <p id="support-dialog-intro" className="text-ink-muted">{t('support.intro')}</p>
          <ul className="space-y-1">
            <li><Link to="/help" onClick={close} className={LINK}>{t('support.helpCentre')}</Link></li>
            <li><Link to="/help/whats-new" onClick={close} className={LINK}>{t('support.whatsNew')}</Link></li>
          </ul>
          <dl className="space-y-2">
            <div>
              <dt className="font-semibold text-ink">{t('support.email')}</dt>
              <dd>
                <a href={`mailto:${email}`} dir="ltr" /* logical-css-ignore: an email address is direction-fixed content */ className={LINK}>
                  {email}
                </a>
              </dd>
            </div>
            {statusUrl && (
              <div>
                <dt className="font-semibold text-ink">{t('support.status')}</dt>
                <dd>
                  <a href={statusUrl} target="_blank" rel="noopener noreferrer" className={LINK}>{t('support.statusLink')}</a>
                </dd>
              </div>
            )}
            <div>
              <dt className="font-semibold text-ink">{t('support.whatsapp')}</dt>
              <dd className="space-y-1">
                <a href={whatsappLink(whatsapp)} target="_blank" rel="noopener noreferrer" dir="ltr" /* logical-css-ignore: a phone number is direction-fixed content */ className={LINK}>
                  {displayWhatsapp(whatsapp)}
                </a>
                <p className="text-ink-muted">{t('support.whatsappHint')}</p>
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-ink">{t('support.hours')}</dt>
              <dd>{t('support.hoursValue')}</dd>
              <dd className="text-ink-muted">{t('support.replyTime')}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={showReport}>{t('support.report')}</Button>
            <Button variant="secondary" onClick={() => setMode('suggest')}>{t('support.suggest')}</Button>
          </div>
        </div>
      )}

      {mode === 'report' && (
        <div className="space-y-3 text-sm">
          <p id="support-dialog-intro" className="text-ink-muted">{t('support.reportIntro')}</p>
          {/* A figure and its visible caption name the block: a <pre> (role generic) may not carry a name itself. */}
          <figure className="space-y-1">
            <figcaption className="font-semibold text-ink">{t('support.diagnosticLabel')}</figcaption>
            <pre
              data-testid="support-diagnostic"
              dir="ltr" // logical-css-ignore: ids and codes are direction-fixed content
              className="select-all whitespace-pre-wrap break-all rounded-control bg-slate-100 p-3 font-mono text-xs text-ink"
            >
              {report}
            </pre>
          </figure>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => void copyReport()}>{t('support.copy')}</Button>
            <a
              href={mailtoLink(email, t('support.reportSubject'), `${t('support.reportPrompt')}\n\n\n\n${report}`)}
              className={LINK_BUTTON}
            >
              {t('support.sendEmail')}
            </a>
          </div>
          <p role="status" className="text-ink-muted">
            {copied === 'done' && t('support.copied')}
            {copied === 'manual' && t('support.copyManual')}
          </p>
        </div>
      )}

      {mode === 'suggest' && (
        <div className="space-y-3 text-sm">
          <p id="support-dialog-intro" className="text-ink-muted">{t('support.suggestIntro')}</p>
          <a href={mailtoLink(email, t('support.suggestSubject'))} className={LINK_BUTTON}>
            {t('support.sendEmail')}
          </a>
        </div>
      )}
    </Dialog>
  );
}
