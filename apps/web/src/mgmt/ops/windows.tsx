'use client';

import type { MgmtPay } from '@buhuchet/shared';
import type { ReactNode } from 'react';

/** Заглушка до слияния с потоком «Операции»: окна расхода, операции и поставщика. */
export interface MoneyPre {
  amount?: number | null;
  categoryId?: string | null;
  supplierId?: string | null;
  account?: string | null;
  note?: string;
  unpaid?: boolean;
  recurring?: { id: string; key: string };
}
type MoveKind = NonNullable<Extract<MgmtPay, { kind: 'recurring' }>['move']> | 'tr';
export function useMoneyWindows(): {
  expense: (pre?: MoneyPre) => void;
  expenseCard: (id: string) => void;
  payExpense: (id: string) => void;
  move: (kind: MoveKind, pre?: MoneyPre) => void;
  moveCard: (id: string) => void;
  supplierCard: (id: string) => void;
  account: (key: string) => void;
  dialogs: ReactNode;
} {
  const none = () => {};
  return {
    expense: none,
    expenseCard: none,
    payExpense: none,
    move: none,
    moveCard: none,
    supplierCard: none,
    account: none,
    dialogs: null,
  };
}
