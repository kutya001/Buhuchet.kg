import type { YearMonth } from '../common/months';
import type { FirmMoney } from './money/ledger';

/*
 * Договорённости потоков «Учёта» (карточка этапа 0, «Общая основа», пункт 6): типы, по которым потоки читают
 * данные друг друга. Деньги — тыйыны, приход со знаком «+», расход со знаком «−».
 */

export const LEDGER_KINDS = [
  'fee',
  'svc',
  'proj',
  'expense',
  'move',
  'out',
  'tax',
  'bonus',
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** Запись, из которой получилась строка. */
export interface LedgerRef {
  kind: LedgerKind;
  /** Оплата услуги или проекта, расход, движение, выплата, налог, бонус; у выплат без имён — null. */
  id: string | null;
  contractorId: string | null;
  supplierId: string | null;
  /** Кому выплачено — только с `payView`. */
  personId: string | null;
}

export interface LedgerRow extends FirmMoney {
  /** Ключ строки: у перевода и стажёрских своя строка на ту же запись. */
  id: string;
  accountName: string;
  /** «За что»: обслуживание, статья, вид движения — словами. */
  groupName: string;
  /** Служебный код статьи (`pay`, `paytax`, `intern`, `bonus`, `bank`) — у расходов; иначе null. */
  categoryCode: string | null;
  title: string;
  /** Контрагент, поставщик или сотрудник; имя сотрудника — только с `payView`. */
  party: string;
  ref: LedgerRef;
  /** За какой месяц — у расходов, выплат и налога. */
  month: YearMonth | null;
  /** У перевода: счёт второй стороны. */
  otherAccount: string | null;
  otherAccountName: string | null;
  createdAt: string;
  createdBy: string | null;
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
