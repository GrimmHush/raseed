import { useTranslation } from 'react-i18next';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useErrorText } from '../auth/formErrors';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';

/** M15 (O8, D-128): the save was refused because someone changed the row since this screen loaded it. */
export const isStaleWrite = (error: unknown): boolean => error instanceof ApiError && error.code === ERROR_CODES.STALE_WRITE;

/**
 * What a STALE_WRITE shows: the message and a Reload action, which reads the row again (the user's own edits are
 * replaced by what is saved now; saving again from there is their call).
 */
export function StaleWriteAlert({ onReload }: { onReload: () => void }) {
  const { t } = useTranslation('common');
  const { forCode } = useErrorText();
  return (
    <Alert>
      <p>{forCode(ERROR_CODES.STALE_WRITE)}</p>
      <Button variant="secondary" className="mt-1" onClick={onReload}>{t('common:actions.reload')}</Button>
    </Alert>
  );
}
