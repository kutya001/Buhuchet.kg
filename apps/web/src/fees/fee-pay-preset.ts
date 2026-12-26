import { autoAllocate, formatSomWithUnit } from '@buhuchet/domain';
import type { FeePaymentForm } from '@buhuchet/shared';
import type { SentReceipt } from '../contractor-page/receipt-file';
import type { Translate } from '../l10n/translate';

/**
 * Что подставить в «Принять оплату за обслуживание» по чеку из Telegram: сумма и примечание, сам чек —
 * в поле «Файл» (прототип v119 `feePayDlg` с `pre.file`), прикрепляется после сохранения.
 */
export type FeePaymentPreset = { amount: number | null; note: string; receipt?: SentReceipt };

/** Подзаголовок окна о долге (прототип `feePayDlg`): у архивного — «в архиве · долг N» (версия 223, П1). */
export function feePaySub(
  t: Translate,
  form: Pick<FeePaymentForm, 'debt' | 'unpaid'> & { contractor: { archived: boolean } },
  editing = false,
): string {
  if (form.contractor.archived && !editing)
    return t('fee.pay.sub_archived', { amount: formatSomWithUnit(form.unpaid) });
  if (form.debt) return t('fee.pay.sub_debt', { amount: formatSomWithUnit(form.debt) });
  if (form.unpaid) return t('fee.pay.sub_unpaid', { amount: formatSomWithUnit(form.unpaid) });
  return t('fee.pay.sub_none');
}

/** Месяцы окна в порядке распределения суммы (от старых к новым, как прислал сервер). */
export function feeOrderedMonths(form: FeePaymentForm) {
  const byMonth = new Map(form.months.map((m) => [m.month, m]));
  return form.order.map((m) => byMonth.get(m)).filter((m): m is NonNullable<typeof m> => !!m);
}

/**
 * Сумма чека из Telegram (прототип v115 `feePayDlg` с `pre.sum`): только у новой оплаты и только больше
 * нуля; иначе — null, окно открывается как обычно.
 */
export function feePresetSum(preset: FeePaymentPreset | null, editing: boolean): number | null {
  return !editing && preset?.amount != null && preset.amount > 0 ? preset.amount : null;
}

/** Строки «За какие месяцы» по сумме чека — от старых к новым (прототип `feePayDlg`, как «От старых к новым»). */
export function feePresetAllocation(form: FeePaymentForm, sum: number) {
  return autoAllocate(feeOrderedMonths(form), sum);
}

/**
 * Подсказка у «Суммы»: по чеку — «Подставлена сумма из сообщения в Telegram: …» (прототип v115
 * `feePayDlg`, `pre`), иначе — долг.
 */
export function feePayAmountHint(
  t: Translate,
  presetSum: number | null,
  debt: number,
): string | undefined {
  if (presetSum != null)
    return t('fee.pay.amount_hint_tg', { amount: formatSomWithUnit(presetSum) });
  return debt ? t('fee.pay.amount_hint', { amount: formatSomWithUnit(debt) }) : undefined;
}
