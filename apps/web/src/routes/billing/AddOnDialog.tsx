import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EXTRA_PROJECTS_MAX, EXTRA_PROJECTS_PURCHASE_MAX, EXTRA_SEATS_PURCHASE_MAX } from '@raseed/shared';
import { isolateName } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';
import { westernDigits } from '../../components/westernDigits';

/** What the user asked to change: buy seats for a project, buy projects, keep fewer, or set the number in the trial. */
export type AddOn = { kind: 'seats'; projectId: string; name: string } | { kind: 'projects' } | { kind: 'fewerSeats'; projectId: string; name: string; owned: number } | { kind: 'lower'; owned: number } | { kind: 'set' };

const FORM_ID = 'add-on-form';

/** The words and limits of each kind. */
function rulesOf(addOn: AddOn, owned: number) {
  switch (addOn.kind) {
    case 'seats': return { label: 'billing:usage.seatsQty', invalid: 'billing:seats.qtyInvalid', submit: 'billing:usage.continue', min: 1, max: EXTRA_SEATS_PURCHASE_MAX, start: 1 };
    case 'projects': return { label: 'billing:extraProjects.qty', invalid: 'billing:extraProjects.qtyInvalid', submit: 'billing:usage.continue', min: 1, max: EXTRA_PROJECTS_PURCHASE_MAX, start: 1 };
    case 'fewerSeats':
    case 'lower': return { label: `billing:usage.${addOn.kind === 'lower' ? 'keepProjects' : 'keepSeats'}`, invalid: 'billing:extraProjects.setInvalid', submit: 'billing:usage.continue', min: 0, max: addOn.owned - 1, start: addOn.owned - 1 };
    case 'set': return { label: 'billing:extraProjects.setLabel', invalid: 'billing:extraProjects.setInvalid', submit: 'billing:extraProjects.save', min: 0, max: EXTRA_PROJECTS_MAX, start: owned };
  }
}

/** Asks how many. A purchase goes on to its charge, which is confirmed on its own; the others are saved here. */
export function AddOnDialog({ addOn, owned, price, atOnce, busy, error, onSubmit, onClose }: {
  addOn: AddOn;
  /** Extra projects held now. */
  owned: number;
  price: ReactNode;
  /** Without a card subscription fewer projects apply at once; with one they wait for the next payment. */
  atOnce: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (count: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['billing', 'common']);
  const titleOf = useAddOnTitle();
  const rules = rulesOf(addOn, owned);
  const [text, setText] = useState(String(rules.start));
  const [invalid, setInvalid] = useState(false);
  const buying = addOn.kind === 'seats' || addOn.kind === 'projects';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const raw = westernDigits(text).trim();
    const count = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
    const ok = count >= rules.min && count <= rules.max;
    setInvalid(!ok);
    if (ok) onSubmit(count);
  };

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title={titleOf(addOn)}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t('billing:quote.dismiss')}</Button>
          <Button type="submit" form={FORM_ID} writes={buying} loading={busy}>{t(rules.submit)}</Button>
        </>
      )}
    >
      <form id={FORM_ID} noValidate onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-ink-muted">{price}</p>
        <Field id="add-on-count" label={t(rules.label)} error={invalid ? t(rules.invalid, { max: rules.max }) : undefined}>
          <Input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <p className="text-sm text-ink-muted">
          {t(buying ? 'billing:usage.nextStep' : addOn.kind === 'set' ? 'billing:extraProjects.trialNote' : atOnce ? 'billing:change.lowerNote' : 'billing:usage.fewerNote')}
        </p>
      </form>
    </Dialog>
  );
}

/** The title of an add-on's dialog, the project's name isolated. */
function useAddOnTitle(): (addOn: AddOn) => ReactNode {
  const { t } = useTranslation('billing');
  return (addOn) => {
    if (addOn.kind === 'seats') return isolateName(t, 'billing:usage.addSeatsLabel', addOn.name);
    if (addOn.kind === 'fewerSeats') return isolateName(t, 'billing:usage.fewerSeatsLabel', addOn.name);
    return t(addOn.kind === 'projects' ? 'billing:usage.addProjects' : addOn.kind === 'lower' ? 'billing:usage.fewerProjects' : 'billing:usage.setProjects');
  };
}
