import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { initI18n } from './i18n';

// i18n resolves, and dir/lang are applied to <html>, before the first render so
// the Arabic UI never paints in the wrong direction. Task 11 replaces the placeholder
// with the router and screens.
void initI18n().then((i18n) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <div className="p-4">{i18n.t('app.name')}</div>
    </StrictMode>,
  );
});
