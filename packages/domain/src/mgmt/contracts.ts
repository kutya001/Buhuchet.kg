import type { IsoDate } from '../common/dates';
import type { YearMonth } from '../common/months';
import type { FirmAccountRef, FirmMoveKind } from './constants';

/*
 * Договорённости потоков «Учёта» (карточка этапа 0, «Общая основа», пункт 6): типы, по которым потоки читают
 * данные друг друга. Деньги — тыйыны, приход со знаком «+», расход со знаком «−».
 */

/**
 * Группа строки денег (прототип `maLedger`, `g`): обслуживание, услуги, проекты, движения, которые не расход, и
 * расход — `exp:<id или код статьи>` (`exp:pay`, `exp:intern`, `exp:paytax`, `exp:bonus`, `exp:bank`).
 */
export type LedgerGroup = 'fee' | 'svc' | 'proj' | FirmMoveKind | `exp:${string}`;

/** Запись, из которой взята строка денег. */
export type LedgerRefKind =
  | 'fee_payment'
  | 'one_off_service_payment'
  | 'project_payment'
  | 'firm_expense_payment'
  | 'firm_move'
  | 'pay_out'
  | 'pay_tax_payment'
  | 'bonus_writeoff';

export interface LedgerRow {
  date: IsoDate;
  /** Счёт; null — «Без счёта» (старые записи). */
  account: FirmAccountRef | null;
  sum: number;
  group: LedgerGroup;
  title: string;
  ref: {
    kind: LedgerRefKind;
    /** null — строка собрана из нескольких выплат: без «Видеть зарплату всех» имён в ней нет. */
    id: string | null;
    contractorId?: string | null;
    expenseId?: string | null;
  };
}

/** Итоги зарплаты месяца без имён (`payTotals`): виден с «Видеть деньги и отчёты фирмы». */
export interface PayTotals {
  month: YearMonth;
  /** Начислено работникам (без стажёров) и стажёрские. */
  gross: number;
  intern: number;
  /** Сколько всё это стоит фирме: начисленное и взносы работодателя. */
  cost: number;
  /** Осталось выплатить на руки. */
  due: number;
  /** Взносы в Соцфонд и подоходный налог к уплате: начислено и уплачено. */
  soc: { due: number; paid: number };
  tax: { due: number; paid: number };
}

/** Человек в документе начисления (`payRows`): только с «Видеть зарплату всех». */
export interface PayPersonRow {
  /** Ключ человека: номер сотрудника или работника без входа. */
  person: { kind: 'employee' | 'worker'; id: string; name: string };
  gross: number;
  net: number;
  cost: number;
  paid: number;
  due: number;
}

/** Ответственный за контрагента на дату (`responsibleAt`); null — ответственного нет. */
export type ResponsibleAt = ReadonlyMap<string, string | null>;
