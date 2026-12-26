import { formatSomWithUnit } from '@buhuchet/domain';
import type { ActionEntry } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';

/** Контрагент глазами пунктов платы за обслуживание. */
export interface FeeMenuContractor {
  archived: boolean;
  /** Долг за обслуживание (в архиве — всё неоплаченное); null — плата не видна. */
  feeDebt: number | null;
  /** Есть начисление больше 0 (сервер: `feeCharged` строки списка, прототип `feeAccOk`). */
  charged: boolean;
}

/** «Вернуть аванс» (прототип `feeBackOk`): оба права и есть аванс, и у архивного (версия 223, П8). */
export function feeRefundEntries({
  advance,
  rights,
  t,
  run,
}: {
  advance: number | null | undefined;
  rights: FeeRights;
  t: Translate;
  run: () => void;
}): ActionEntry[] {
  return advance && rights.fee && rights.tariff
    ? [
        {
          id: 'fee-refund',
          label: t('fin.back.fee'),
          icon: 'refresh',
          sub: formatSomWithUnit(advance),
          run,
        },
      ]
    : [];
}

/** Плата за обслуживание включена и права «Видеть плату» и «Менять журнал тарифов». */
export interface FeeRights {
  fee: boolean;
  tariff: boolean;
}

/**
 * Пункты меню «…» контрагента о плате за обслуживание (прототип modules/contractors.js, `cpActions`):
 * «Принять оплату за обслуживание» с «Долг N» под названием (`feeAccOk`: оба права,
 * есть начисления, в архиве — пока есть долг) и «Напомнить о долге в WhatsApp» (право «Видеть плату», есть долг).
 */
export function feeMenuEntries({
  c,
  rights,
  t,
  run,
}: {
  c: FeeMenuContractor;
  rights: FeeRights;
  t: Translate;
  run: { accept: () => void; remind: () => void };
}): ActionEntry[] {
  if (!rights.fee) return [];
  const debt = c.feeDebt ?? 0;
  const items: ActionEntry[] = [];
  // В архиве — пока есть долг (версия 223, П1).
  if (rights.tariff && c.charged && (!c.archived || debt > 0)) {
    items.push({
      id: 'fee-accept',
      label: t('cp.menu.fee_accept'),
      icon: 'coins',
      ...(debt > 0 ? { sub: t('cp.menu.fee_debt', { amount: formatSomWithUnit(debt) }) } : {}),
      run: run.accept,
    });
  }
  if (debt > 0) {
    items.push({ id: 'fee-remind', label: t('cp.menu.fee_remind'), icon: 'chat', run: run.remind });
  }
  return items;
}
