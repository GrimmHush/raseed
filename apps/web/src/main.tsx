import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { initI18n } from './i18n';
import { registerInstallCapture } from './pwa/installStore';
import { registerUpdates } from './pwa/updateStore';
import { registerTheme } from './theme/themeStore';
import { initErrorTracking } from './observability/sentry';

// i18n resolves, and dir/lang are applied to <html>, before the first render so
// the Arabic UI never paints in the wrong direction. Rendering first and fixing
// the direction in an effect would flash LTR.
registerUpdates();
registerTheme();
// Early too: the browser can offer the install prompt before the first render.
registerInstallCapture();
// Not awaited: error tracking must never delay or break the first render. It never rejects.
void initErrorTracking();

const root = document.getElementById('root')!;

initI18n()
  .then(() => {
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    // Without this a failed init leaves a blank white page. No i18n here, so the
    // fallback is static text in both languages.
    console.error('Failed to initialise the app', error);
    root.textContent = 'Something went wrong. Reload the page. / حدث خطأ ما. أعد تحميل الصفحة.';
  });
