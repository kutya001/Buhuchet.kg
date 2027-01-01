'use client';

import { firmMoveTextKey, formatSomWithUnit, type FirmMoveKind } from '@buhuchet/domain';
import type {
  FirmAccountCard,
  FirmExpenseCard,
  FirmMoveCard,
  FirmOp,
  FirmPick,
} from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openContractorCard } from '../../contractors/card-store';
import { useFeeDialogs } from '../../fees/fee-dialogs';
import { ServicePayDialog } from '../../finance/service-dialogs';
import { BonusOutDialog } from '../../finance/staff-bonuses';
import { useT } from '../../l10n/provider';
import { ProjectPaymentActionDialog } from '../../projects/project-payments';
import { useShell } from '../../shell/context';
import { RecurringDialog, type RecurringPreset } from '../cal/recurring-dialog';
import { useMgmtRefresh, type CategoryListRow, type FirmPickWhat } from '../money-data';
import { usePayWindows } from '../pay/op-windows';
import {
  AccountDialog,
  NoAccountDialog,
  ReconcileDialog,
  SetAccountDialog,
} from './account-windows';
import {
  CategoryDialog,
  SupplierCardDialog,
  SupplierDialog,
  type SupplierDraft,
} from './dict-windows';
import {
  ExpenseCardDialog,
  ExpenseDialog,
  ExpensePayDialog,
  type ExpensePreset,
} from './expense-windows';
import {
  MoveCardDialog,
  MoveDialog,
  RemoveDialog,
  type MovePreset,
  type RemoveTarget,
} from './move-windows';
import { OpChoiceDialog, OpInfoDialog, PickDialog, type OpChoice } from './pick-windows';

/*
 * Окна денег фирмы для всех вкладок «Учёта»: `useMoneyWindows()` даёт действия и `dialogs` — в разметку
 * вкладки. Окно открывается поверх прежнего (счёт → операция → поставщик), поэтому это стопка.
 */

type Entry =
  | { k: 'expense'; pre: ExpensePreset }
  | { k: 'expense-edit'; card: FirmExpenseCard }
  | { k: 'expense-card'; id: string }
  | { k: 'expense-pay'; id: string }
  | { k: 'move'; kind: FirmMoveKind; pre: MovePreset }
  | { k: 'move-card'; id: string }
  | { k: 'remove'; target: RemoveTarget }
  | { k: 'supplier'; supplier?: SupplierDraft }
  | { k: 'supplier-card'; id: string }
  | { k: 'category'; category?: CategoryListRow }
  | { k: 'account'; key: string }
  | { k: 'reconcile'; account: FirmAccountCard }
  | { k: 'no-account' }
  | { k: 'set-account'; op: FirmOp }
  | { k: 'choice'; dir: 'in' | 'out' }
  | { k: 'pick'; what: FirmPickWhat }
  | { k: 'info'; op: FirmOp }
  | { k: 'pay-row'; row: FirmPick }
  | { k: 'recurring'; id?: string; pre?: RecurringPreset };
type Slot = { n: number; open: boolean; e: Entry };

/** Действия с деньгами фирмы: окна открывают все вкладки «Учёта». */
export interface MoneyWindows {
  /** «Расход» или, с `unpaid`, «Счёт поставщика». */
  expense: (pre?: ExpensePreset) => void;
  editExpense: (card: FirmExpenseCard) => void;
  expenseCard: (id: string) => void;
  /** «Оплачено» у счёта. */
  payExpense: (id: string) => void;
  /** «Повторять в календаре» из карточки. */
  repeatExpense: (card: FirmExpenseCard) => void;
  repeatMove: (card: FirmMoveCard) => void;
  move: (kind: FirmMoveKind, pre?: MovePreset) => void;
  moveCard: (id: string) => void;
  remove: (target: RemoveTarget) => void;
  newSupplier: () => void;
  editSupplier: (supplier: SupplierDraft) => void;
  supplierCard: (id: string) => void;
  category: (category?: CategoryListRow) => void;
  account: (key: string) => void;
  reconcile: (account: FirmAccountCard) => void;
  noAccount: () => void;
  /** «Приход: что это?» и «Расход: что это?». */
  choose: (dir: 'in' | 'out') => void;
  /** Открыть операцию: её карточку или карточку источника (прототип maOpenRow). */
  openOp: (op: FirmOp) => void;
}

const out = (kind: FirmMoveKind) => kind === 'own-' || kind === 'loan-';

export function useMoneyWindows(): MoneyWindows & { dialogs: ReactNode } {
  const t = useT();
  const toast = useToast();
  const { access } = useShell();
  const refresh = useMgmtRefresh();
  const pay = usePayWindows();
  const fee = useFeeDialogs();
  const [stack, setStack] = useState<Slot[]>([]);
  const count = useRef(0);
  const push = useCallback((e: Entry) => {
    const n = ++count.current;
    setStack((s) => [...s.filter((x) => x.open), { n, open: true, e }]);
  }, []);
  const close = useCallback(
    (n: number) => setStack((s) => s.map((x) => (x.n === n ? { ...x, open: false } : x))),
    [],
  );
  const canEdit = access.can('maEdit');
  const payView = access.can('payView');
  const outCard = useRef(pay.outCard);
  useEffect(() => {
    outCard.current = pay.outCard;
  }, [pay.outCard]);

  const windows = useMemo<MoneyWindows>(
    () => ({
      expense: (pre = {}) => push({ k: 'expense', pre }),
      editExpense: (card) => push({ k: 'expense-edit', card }),
      expenseCard: (id) => push({ k: 'expense-card', id }),
      payExpense: (id) => push({ k: 'expense-pay', id }),
      repeatExpense: (e) => {
        if (e.recurringId) return push({ k: 'recurring', id: e.recurringId });
        const last = e.payments.findLast((p) => p.accountKey);
        push({
          k: 'recurring',
          pre: {
            dir: 'out',
            amount: e.amount,
            categoryId: e.category.id,
            supplierId: e.supplier?.id ?? null,
            account: last?.accountKey ?? undefined,
            date: last?.date ?? e.dueOn ?? undefined,
            ...(e.supplier ? { note: e.note } : { name: e.note }),
            what: `${e.category.name} ${formatSomWithUnit(e.amount)}`,
            linkKind: 'expense',
            linkId: e.id,
          },
        });
      },
      repeatMove: (v) =>
        push(
          v.recurringId
            ? { k: 'recurring', id: v.recurringId }
            : {
                k: 'recurring',
                pre: {
                  dir: out(v.kind) ? 'out' : 'in',
                  amount: v.amount,
                  moveKind: v.kind,
                  account: v.accountKey,
                  date: v.date,
                  note: v.note,
                  what: `${t(firmMoveTextKey(v.kind))} ${formatSomWithUnit(v.amount)}`,
                  linkKind: 'move',
                  linkId: v.id,
                },
              },
        ),
      move: (kind, pre = {}) => push({ k: 'move', kind, pre }),
      moveCard: (id) => push({ k: 'move-card', id }),
      remove: (target) => push({ k: 'remove', target }),
      newSupplier: () => push({ k: 'supplier' }),
      editSupplier: (supplier) => push({ k: 'supplier', supplier }),
      supplierCard: (id) => push({ k: 'supplier-card', id }),
      category: (category) => push({ k: 'category', category }),
      account: (key) => push({ k: 'account', key }),
      reconcile: (account) => push({ k: 'reconcile', account }),
      noAccount: () => push({ k: 'no-account' }),
      choose: (dir) => push({ k: 'choice', dir }),
      openOp: (op) => {
        const { kind, id, contractorId } = op.target;
        switch (kind) {
          case 'expense':
            return id ? push({ k: 'expense-card', id }) : undefined;
          case 'move':
            return id ? push({ k: 'move-card', id }) : undefined;
          case 'fee':
            return contractorId ? openContractorCard({ id: contractorId }, 'fee') : undefined;
          case 'svc':
          case 'proj':
            return canEdit ? push({ k: 'set-account', op }) : toast(op.title, { icon: 'info' });
          case 'out':
            return payView && id
              ? outCard.current(id)
              : toast(t('ma.op.pay_closed'), { icon: 'lock' });
          case 'bonus':
            return toast(t('ma.op.bonus_note'), { icon: 'gift' });
          case 'tax':
            return push({ k: 'info', op });
        }
      },
    }),
    [push, canEdit, payView, t, toast],
  );

  const choice = (c: OpChoice) => {
    if (c === 'exp') return windows.expense();
    if (c === 'pay') return pay.pay();
    if (c === 'adv') return pay.advance();
    if (c === 'tax') return pay.tax();
    if (c === 'fee' || c === 'svc' || c === 'bill' || c === 'bon')
      return push({ k: 'pick', what: c });
    windows.move(c);
  };
  const picked = (row: FirmPick) => {
    if (row.kind === 'fee') return fee.accept(row.id);
    if (row.kind === 'bill') return windows.payExpense(row.id);
    push({ k: 'pay-row', row });
  };

  const render = ({ open, n, e }: Slot): ReactNode => {
    const p = {
      open,
      onClose: () => {
        close(n);
        // Окна чужих модулей обновляют свои данные, но не остатки «Учёта».
        if (e.k === 'pay-row') refresh();
      },
    };
    switch (e.k) {
      case 'expense':
        return <ExpenseDialog preset={e.pre} {...p} />;
      case 'expense-edit':
        return <ExpenseDialog preset={{}} card={e.card} {...p} />;
      case 'expense-card':
        return <ExpenseCardDialog id={e.id} windows={windows} {...p} />;
      case 'expense-pay':
        return <ExpensePayDialog id={e.id} {...p} />;
      case 'move':
        return <MoveDialog kind={e.kind} preset={e.pre} {...p} />;
      case 'move-card':
        return <MoveCardDialog id={e.id} windows={windows} {...p} />;
      case 'remove':
        return <RemoveDialog target={e.target} {...p} />;
      case 'supplier':
        return <SupplierDialog supplier={e.supplier} {...p} />;
      case 'supplier-card':
        return <SupplierCardDialog id={e.id} windows={windows} {...p} />;
      case 'category':
        return <CategoryDialog category={e.category} {...p} />;
      case 'account':
        return <AccountDialog accountKey={e.key} windows={windows} {...p} />;
      case 'reconcile':
        return <ReconcileDialog account={e.account} windows={windows} {...p} />;
      case 'no-account':
        return <NoAccountDialog {...p} />;
      case 'set-account':
        return <SetAccountDialog op={e.op} {...p} />;
      case 'choice':
        return <OpChoiceDialog dir={e.dir} onPick={choice} {...p} />;
      case 'pick':
        return <PickDialog what={e.what} onPick={picked} {...p} />;
      case 'info':
        return <OpInfoDialog op={e.op} {...p} />;
      case 'recurring':
        return <RecurringDialog id={e.id} pre={e.pre} {...p} />;
      case 'pay-row': {
        const { row } = e;
        if (row.kind === 'bon')
          return (
            <BonusOutDialog
              employee={{ id: row.id, fullName: row.title, bal: row.sum, firm: row.firm }}
              {...p}
            />
          );
        const target = {
          id: row.id,
          name: row.title,
          contractor: row.sub,
          contractorId: row.contractorId ?? '',
          left: row.sum,
        };
        return row.kind === 'proj' ? (
          <ProjectPaymentActionDialog action={{ act: 'pay', project: target }} {...p} />
        ) : (
          <ServicePayDialog service={target} onDone={refresh} {...p} />
        );
      }
    }
  };

  return {
    ...windows,
    dialogs: (
      <>
        {stack.map((s) => (
          <WindowSlot key={s.n}>{render(s)}</WindowSlot>
        ))}
        {pay.dialogs}
        {fee.dialogs}
      </>
    ),
  };
}

const WindowSlot = ({ children }: { children: ReactNode }) => children;
