import { useTranslation } from 'react-i18next';
import { useCanWrite } from '../auth/useSubscription';

/**
 * D-054: the one-line reason beside a control that a read-only subscription turned off. Renders nothing
 * while the company can write. Pair it with `<Button writes>` (or `disabled={!useCanWrite()}`); the
 * server still refuses. `kind="download"` is for an export button (D-049 refuses exports too); "users" adds that people can still be deactivated (D-233).
 */
export function ReadOnlyReason({ kind = 'change', className = '' }: { kind?: 'change' | 'download' | 'users'; className?: string }) {
  const { t } = useTranslation('billing');
  if (useCanWrite()) return null;
  return (
    <p data-testid="read-only-reason" className={`text-sm text-ink-muted ${className}`}>
      {t(kind === 'change' ? 'readOnly.reason' : `readOnly.${kind}`)}
    </p>
  );
}
