import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { initI18n } from './i18n';

// i18n resolves, and dir/lang are applied to <html>, before the first render so
// the Arabic UI never paints in the wrong direction. Task 11 replaces the placeholder
// with the router and screens.
const root = document.getElementById('root')!;

initI18n()
  .then((i18n) => {
    createRoot(root).render(
      <StrictMode>
        <div className="p-4">{i18n.t('app.name')}</div>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    // Without this a failed init leaves a blank white page. No i18n here, so the
    // fallback is static text in both languages.
    console.error('Failed to initialise the app', error);
    root.textContent = 'Something went wrong. Reload the page. / حدث خطأ ما. أعد تحميل الصفحة.';
  });
