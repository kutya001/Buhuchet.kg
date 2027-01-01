'use client';

import {
  addMonths,
  formatDateRu,
  formatSomWithUnit,
  monthOf,
  type IsoDate,
} from '@buhuchet/domain';
import type { MgmtPay, MgmtPlanRow, MgmtTarget } from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { openContractorCard, useContractorCardOn } from '../../contractors/card-store';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { BonusEmployeeDialog } from '../../finance/staff-bonuses';
import { useFeeDialogs } from '../../fees/fee-dialogs';
import { ServicePayDialog } from '../../finance/service-dialogs';
import { useT } from '../../l10n/provider';
import { todayBishkek } from '../../money/payment-dialog';
import { ProjectPayDialog } from '../../projects/project-payments';
import { useShell } from '../../shell/context';
import { tabHref } from '../../shell/modules';
import { useMoneyWindows } from '../ops/windows';
import { LoansDialog, TaxOverDialog } from '../debt/windows';
import { usePayWindows } from '../pay/windows';
import { RecurringDialog, type RecurringPreset } from './recurring-dialog';

type PayRow = Pick<MgmtPlanRow, 'title' | 'note' | 'left' | 'pay' | 'date'>;
type Slot =
  | { kind: 'service' | 'project'; id: string; contractorId: string; row: PayRow }
  | { kind: 'recurring'; id?: string; pre?: RecurringPreset }
  | { kind: 'taxover'; target: Extract<MgmtTarget, { kind: 'taxover' }> }
  | { kind: 'loans' }
  | { kind: 'bonus'; id: string };

/**
 * Что открывает строка календаря, долга и отчёта (прототип `maPlOpen`, `maPlPay`, `maOpenRow`): карточка
 * контрагента, расход, операция, поставщик, документ начисления, плановый платёж — и «Оплачено» тем же
 * окном, что в своём модуле.
 */
export function useMgmtOpen(): {
  open: (target: MgmtTarget | null) => void;
  canOpen: (target: MgmtTarget | null) => boolean;
  /** Есть ли право записать оплату этой строки (сервер проверяет его в своём методе). */
  canPay: (pay: MgmtPay | null) => boolean;
  pay: (row: PayRow) => void;
  recurring: (o: { id?: string; pre?: RecurringPreset }) => void;
  /** Карточка счёта фирмы. */
  account: (key: string) => void;
  /** «+ Добавить» календаря и долгов; чужой способ — false. */
  add: (actionId: string) => boolean;
  dialogs: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const { access } = useShell();
  const cards = useContractorCardOn();
  const fee = useFeeDialogs();
  const money = useMoneyWindows();
  const payroll = usePayWindows();
  const [slot, setSlot] = useState<DialogSlot<Slot> | null>(null);
  const close = () => setSlot(closeSlot);

  const open = (target: MgmtTarget | null) => {
    if (!target) return;
    switch (target.kind) {
      case 'contractor':
        return openContractorCard({ id: target.id }, target.tab);
      case 'expense':
        return money.expenseCard(target.id);
      case 'move':
        return money.moveCard(target.id);
      case 'supplier':
        return money.supplierCard(target.id);
      case 'recurring':
        return setSlot(openSlot<Slot>({ kind: 'recurring', id: target.id }));
      case 'paytax':
        if (canPay({ ...target }))
          return payroll.payTax({ tax: target.tax, month: target.month, left: target.left });
        return void toast(t('mar.cal.sheet_closed'), { icon: 'lock' });
      case 'sheet':
        if (!access.can('payView')) return void toast(t('mar.cal.sheet_closed'), { icon: 'lock' });
        return payroll.sheet(target.month);
      case 'over':
        return access.can('payRun')
          ? payroll.over({ personId: target.id, month: target.month })
          : payroll.sheet(target.month);
      case 'person':
        return router.push(tabHref('ma', 'pay'));
      case 'bonus':
        return setSlot(openSlot<Slot>({ kind: 'bonus', id: target.id }));
      case 'loans':
        return setSlot(openSlot<Slot>({ kind: 'loans' }));
      case 'taxover':
        return setSlot(openSlot<Slot>({ kind: 'taxover', target }));
    }
  };
  const canOpen = (target: MgmtTarget | null) =>
    !!target && (target.kind !== 'contractor' || cards);

  const canPay = (p: MgmtPay | null) => {
    if (!p) return false;
    if (p.kind === 'fee') return access.can('fee') && access.can('tariff') && access.feature('fee');
    if (p.kind === 'service' || p.kind === 'project') return access.can('projects');
    if (p.kind === 'sheet') return access.can('payRun');
    if (p.kind === 'paytax') return access.can('maEdit') || access.can('payRun');
    return access.can('maEdit');
  };
  // «Оплачено» у планового платежа (прототип `maRecPay`): месяц расхода — месяц срока, а не сегодняшний.
  const payRecurring = (p: Extract<MgmtPay, { kind: 'recurring' }>, due: IsoDate) => {
    const now = monthOf(todayBishkek());
    const pre = {
      title: t(p.move && !p.move.endsWith('-') ? 'mar.rec.got_title' : 'mar.rec.paid_title'),
      sub: t('mar.rec.pay_sub', { name: p.name, date: formatDateRu(due) }),
      hint:
        p.estimated && p.amount
          ? t('mar.rec.pay_hint', { amount: formatSomWithUnit(p.amount) })
          : undefined,
      amount: p.estimated ? undefined : p.amount,
      account: p.account ?? undefined,
      note: p.note,
      recurring: { id: p.id, key: p.key },
    };
    if (p.move) return money.move(p.move, pre);
    money.expense({
      ...pre,
      month: monthOf(due) > addMonths(now, 2) ? now : monthOf(due),
      categoryId: p.categoryId ?? undefined,
      supplierId: p.supplierId ?? undefined,
    });
  };
  const pay = (row: PayRow) => {
    const p = row.pay;
    if (!p) return;
    switch (p.kind) {
      case 'fee':
        return fee.accept(p.contractorId);
      case 'service':
        return setSlot(
          openSlot<Slot>({ kind: 'service', id: p.serviceId, contractorId: p.contractorId, row }),
        );
      case 'project':
        return setSlot(
          openSlot<Slot>({ kind: 'project', id: p.projectId, contractorId: p.contractorId, row }),
        );
      case 'sheet':
        return payroll.payOut(p.month);
      case 'paytax':
        return payroll.payTax({ tax: p.tax, month: p.month, left: p.left });
      case 'expense':
        return money.payExpense(p.id);
      case 'recurring':
        return payRecurring(p, row.date);
    }
  };

  const add = (actionId: string) => {
    if (actionId === 'plan') setSlot(openSlot<Slot>({ kind: 'recurring' }));
    else if (actionId === 'bill') money.expense({ unpaid: true });
    else if (actionId === 'loan') money.move('loan+');
    else return false;
    return true;
  };

  const d = slot?.data;
  const record =
    d?.kind === 'service' || d?.kind === 'project'
      ? {
          id: d.id,
          name: d.row.note,
          contractor: d.row.title,
          contractorId: d.contractorId,
          left: d.row.left,
        }
      : null;
  return {
    open,
    canOpen,
    canPay,
    pay,
    add,
    account: money.account,
    recurring: (o) => setSlot(openSlot<Slot>({ kind: 'recurring', ...o })),
    dialogs: (
      <>
        {fee.dialogs}
        {money.dialogs}
        {payroll.dialogs}
        {slot && record && d?.kind === 'service' ? (
          <ServicePayDialog
            key={slot.n}
            service={record}
            open={slot.open}
            onClose={close}
            onDone={close}
          />
        ) : null}
        {slot && record && d?.kind === 'project' ? (
          <ProjectPayDialog
            key={slot.n}
            project={record}
            open={slot.open}
            onClose={close}
            onDone={close}
          />
        ) : null}
        {slot && d?.kind === 'recurring' ? (
          <RecurringDialog key={slot.n} open={slot.open} onClose={close} id={d.id} pre={d.pre} />
        ) : null}
        {slot && d?.kind === 'bonus' ? (
          <BonusEmployeeDialog key={slot.n} employeeId={d.id} open={slot.open} onClose={close} />
        ) : null}
        {slot && d?.kind === 'loans' ? (
          <LoansDialog key={slot.n} open={slot.open} onClose={close} onMove={money.moveCard} />
        ) : null}
        {slot && d?.kind === 'taxover' ? (
          <TaxOverDialog key={slot.n} target={d.target} open={slot.open} onClose={close} />
        ) : null}
      </>
    ),
  };
}
export type MgmtOpen = ReturnType<typeof useMgmtOpen>;
