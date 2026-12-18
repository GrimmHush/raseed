import type { LucideIcon } from 'lucide-react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Ban, CircleDot, Flag, Redo2, SlidersHorizontal, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MovementTypeValue } from '@raseed/shared';

/**
 * One colour per family of movement, from the theme's tokens only: a receipt, an issue, a return,
 * a transfer, an adjustment (the correction family), a void and an opening balance. The two halves
 * of a family (return from site / to supplier, transfer out / in) share it, so the colour says the
 * kind of movement and the icon and text say which. Each pair keeps 4.5:1 text contrast.
 */
const TONES = {
  receipt: 'bg-success-50 text-success-700',
  issue: 'bg-brand-50 text-brand-800',
  return: 'bg-warning-50 text-warning-700',
  transfer: 'bg-info-50 text-info-700',
  adjustment: 'bg-slate-100 text-navy',
  void: 'bg-danger-50 text-danger-700',
  opening: 'bg-surface text-ink-muted ring-1 ring-inset ring-slate-200',
  unknown: 'bg-slate-100 text-ink-muted',
} as const;

/** A voided movement's type: no family colour, struck label, muted ink (5:1 on white). */
const VOIDED_TONE = 'bg-white text-ink-subtle ring-1 ring-inset ring-slate-200';

/** `mirror`: the icon points along the reading direction (back, forward), so RTL flips it. */
type Style = { tone: keyof typeof TONES; icon: LucideIcon; mirror?: boolean };
const UNKNOWN: Style = { tone: 'unknown', icon: CircleDot };

/** A Record keyed by the enum, so a new movement type without a badge is a compile error. */
export const MOVEMENT_TYPE_TONE: Record<MovementTypeValue, Style> = {
  OPENING_BALANCE: { tone: 'opening', icon: Flag },
  RECEIPT: { tone: 'receipt', icon: ArrowDownToLine },
  ISSUE: { tone: 'issue', icon: ArrowUpFromLine },
  RETURN_FROM_SITE: { tone: 'return', icon: Undo2, mirror: true },
  RETURN_TO_SUPPLIER: { tone: 'return', icon: Redo2, mirror: true },
  TRANSFER_OUT: { tone: 'transfer', icon: ArrowLeftRight },
  TRANSFER_IN: { tone: 'transfer', icon: ArrowLeftRight },
  ADJUSTMENT: { tone: 'adjustment', icon: SlidersHorizontal },
  VOID: { tone: 'void', icon: Ban },
};

/**
 * A movement's type as a badge: the translated label, which is all a screen reader says, beside a
 * decorative icon. Inline-flex, so a voided row's line-through is not drawn through it.
 */
export function MovementTypeBadge({ type, voided = false }: { type: MovementTypeValue; /** The movement was voided: the label is struck through and muted, on a plain pill. */ voided?: boolean }) {
  const { t } = useTranslation('movements');
  // A type this build does not know (a newer server than the cached app) still renders, plainly.
  // Own keys only: a name like constructor would otherwise resolve through Object.prototype.
  const { tone, icon: Icon, mirror } = Object.prototype.hasOwnProperty.call(MOVEMENT_TYPE_TONE, type) ? MOVEMENT_TYPE_TONE[type] : UNKNOWN;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${voided ? VOIDED_TONE : TONES[tone]}`}>
      <Icon aria-hidden="true" className={`size-3.5 shrink-0${mirror ? ' rtl:-scale-x-100' : ''}`} />
      <span className={voided ? 'line-through' : undefined}>{t(`types.${type}`)}</span>
    </span>
  );
}
