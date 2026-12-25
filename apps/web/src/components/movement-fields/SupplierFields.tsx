import { useTranslation } from 'react-i18next';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';

interface SupplierFieldsProps {
  supplier: string;
  docNo: string;
  onSupplier: (value: string) => void;
  onDocNo: (value: string) => void;
}

/** Who a receipt came from or a return went to, and the number on their paper. Both optional; the lengths are the shared schema's. */
export function SupplierFields({ supplier, docNo, onSupplier, onDocNo }: SupplierFieldsProps) {
  const { t } = useTranslation('movements');
  return (
    <>
      <Field id="movement-supplier" label={t('entry.supplier')}>
        <Input className="min-h-11" maxLength={200} value={supplier} onChange={(event) => onSupplier(event.target.value)} />
      </Field>
      <Field id="movement-doc-no" label={t('entry.docNo')}>
        <Input className="min-h-11" maxLength={100} value={docNo} onChange={(event) => onDocNo(event.target.value)} />
      </Field>
    </>
  );
}
