'use client';

import type { YearMonth } from '@buhuchet/domain';
import type { PayTaxes, PayTimesheetView } from '@buhuchet/shared';
import { createContext, useContext, type ReactNode } from 'react';

/* Окна вкладки «Зарплата»: одно поверх другого, как в прототипе (`openModal`). */

/** Строка окна со списком сумм (прототип `maListDlg`). */
export interface ListLine {
  id: string;
  title: string;
  hint?: string;
  sum: number;
  open?: PayWin;
}

export type PayWin =
  | { w: 'sheet'; id: string }
  | { w: 'sheetSet'; id: string }
  | { w: 'fix'; id: string; version: number; month: YearMonth }
  | { w: 'list'; id: string }
  | { w: 'out'; id: string }
  | { w: 'how'; personId: string; month: YearMonth; fix?: boolean }
  | { w: 'slip'; month: YearMonth }
  | { w: 'person'; id: string }
  | { w: 'terms'; id: string; hire?: boolean }
  | { w: 'prem'; personId?: string; month?: YearMonth }
  | { w: 'corr'; personId?: string; month?: YearMonth }
  | { w: 'absence'; personId?: string }
  | { w: 'sick'; items: PayTimesheetView['sick'] }
  | { w: 'vacation'; id: string }
  | { w: 'year'; id: string }
  | { w: 'extend'; id: string }
  | { w: 'dismiss'; id: string }
  | { w: 'worker'; id?: string }
  | { w: 'time'; month: YearMonth }
  | { w: 'history'; entity: 'pay_sheet' | 'pay_list' | 'pay_terms'; id: string; title: string }
  | { w: 'lines'; title: string; sub: string; lines: ListLine[]; note?: string; total?: boolean }
  | { w: 'taxPick' }
  | { w: 'tax'; item: PayTaxes['items'][number] }
  | { w: 'over'; personId: string; month: YearMonth }
  | { w: 'payDay' }
  | { w: 'example' }
  | {
      w: 'reason';
      title: string;
      sub: string;
      ok: string;
      path: string;
      done: string;
      close?: PayWin['w'];
    }
  | {
      w: 'ask';
      title: string;
      text: ReactNode;
      ok: string;
      cancel?: string;
      danger?: boolean;
      run: () => unknown;
    };

export interface PayWinApi {
  open: (win: PayWin) => void;
  /** Закрыть окна этого вида (документ удалён, ведомость удалена). */
  close: (w: PayWin['w']) => void;
}
export const PayWinContext = createContext<PayWinApi>({ open: () => {}, close: () => {} });
/** Открыть другое окно из окна зарплаты. */
export const usePayWin = () => useContext(PayWinContext);
