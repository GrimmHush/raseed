import { useTranslation } from 'react-i18next';
import { useCanWrite } from '../auth/useSubscription';

/**
 * D-054: the one-line reason beside a control that a read-only subscription turned off. Renders nothing
 * while the company can write. Pair it with `<Button writes>` (or `disabled={!useCanWrite()}`); the
 * server still refuses. `kind="download"` is for an export button (D-049 refuses exports too).
 */
export function ReadOnlyReason({ kind = 'change', className = '' }: { kind?: 'change' | 'download'; className?: string }) {
  const { t } = useTranslation('billing');
  if (useCanWrite()) return null;
  return (
    <p data-testid="read-only-reason" className={`text-sm text-slate-600 ${className}`}>
      {t(kind === 'download' ? 'readOnly.download' : 'readOnly.reason')}
    </p>
  );
}
