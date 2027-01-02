import { useTranslation } from 'react-i18next';
import { useSupplierNames } from '../../api/supplierNames';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';

interface SupplierFieldsProps {
  /** The project whose suppliers are suggested. */
  projectId: string;
  supplier: string;
  docNo: string;
  onSupplier: (value: string) => void;
  onDocNo: (value: string) => void;
}

const NAMES = 'movement-supplier-names';

/**
 * Who a receipt came from or a return went to, and the number on their paper. Both optional; the lengths are the shared schema's.
 * Names already used in the project are suggested, so one supplier keeps one spelling (D-242); any other may be typed.
 */
export function SupplierFields({ projectId, supplier, docNo, onSupplier, onDocNo }: SupplierFieldsProps) {
  const { t } = useTranslation('movements');
  const names = useSupplierNames(projectId);
  return (
    <>
      <Field id="movement-supplier" label={t('entry.supplier')}>
        <Input className="min-h-11" maxLength={200} list={names.length > 0 ? NAMES : undefined} value={supplier} onChange={(event) => onSupplier(event.target.value)} />
      </Field>
      {names.length > 0 && <datalist id={NAMES}>{names.map((name) => <option key={name} value={name} />)}</datalist>}
      <Field id="movement-doc-no" label={t('entry.docNo')}>
        <Input className="min-h-11" maxLength={100} value={docNo} onChange={(event) => onDocNo(event.target.value)} />
      </Field>
    </>
  );
}
