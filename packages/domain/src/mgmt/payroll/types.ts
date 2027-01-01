import type { IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import type { YearMonth } from '../../common/months';
import type { PayAbsenceKind, PayTermMethods, PayWorkKind } from '../constants';

/*
 * Зарплата своей фирмы (ТЗ «Доработки 01.01.2027: управленческий учёт и зарплата», П5–П11; прототип
 * modules/mgmt-core.js от «Ставки» до «Налог и взносы»). Суммы — целые тыйыны, проценты — числа.
 */

/** Вид оформления: трудовой договор, совместитель, ИП или патент, стажёр (прототип `MA_KINDS`). */
export type PayKind = PayWorkKind;

/** Условия оплаты с датой «Действует с» (прототип `MA.terms`). */
export interface PayTerm {
  from: IsoDate;
  kind: PayKind;
  post: string;
  hired: IsoDate;
  /** Доля ставки: 1 — полная. */
  rate: number;
  /** Вычет сверх обычного, тыйыны в месяц. */
  extraDeduction: Tyiyn;
  methods: PayTermMethods;
  /** Стажировка до. */
  trialUntil: IsoDate | null;
  /** Есть ученический договор. */
  hasContract: boolean;
  /** «Средняя не применяется» (НК ст. 187 ч. 4): инвалид, младший обслуживающий персонал. */
  noAvg: boolean;
}

export interface PayAbsence {
  kind: PayAbsenceKind;
  from: IsoDate;
  to: IsoDate;
  /** Сумма больничного; null — ещё не введена. */
  sum: Tyiyn | null;
}

/** Премия (`corr` — корректировка начисленного): разовая или каждый месяц. */
export interface PayPremium {
  month: YearMonth;
  sum: Tyiyn;
  reason: string;
  monthly: boolean;
  /** Последний месяц ежемесячной премии; null — без конца. */
  until: YearMonth | null;
  correction: boolean;
}

export interface PayDismissal {
  date: IsoDate;
  /** Дни компенсации отпуска. */
  days: number;
}

/** Человек в расчёте: сотрудник организации или работник без входа. */
export interface PayPerson {
  id: string;
  name: string;
  terms: readonly PayTerm[];
  absences: readonly PayAbsence[];
  premiums: readonly PayPremium[];
  dismissal: PayDismissal | null;
  /** Поправки табеля: день → часы. */
  hours: Readonly<Record<IsoDate, number>>;
  /** Средний заработок в месяц, введённый вручную; 0 — нет. */
  avgManual: Tyiyn;
  /** Начислено по утверждённым документам без больничного: месяц → сумма. */
  approvedGross: Readonly<Record<YearMonth, Tyiyn>>;
  /** Утверждённые документы этого года до расчётного месяца: для доплаты налога нарастающим итогом. */
  yearBefore: PayYearBefore;
}

/** Суммы прошлых месяцев года, где средняя применялась. */
export interface PayYearBefore {
  avg: Tyiyn;
  base: Tyiyn;
  top: Tyiyn;
}

/** Откуда взят средний заработок. */
export type PayAvgSource =
  { src: 'months'; total: Tyiyn } | { src: 'manual'; avg: Tyiyn } | { src: 'salary' };

/** Строка «Как посчитано»: числа без слов, слова собирает `payLineTitle` и `payLineHow` из словаря. */
export type PayRowLine = { sum: Tyiyn } & (
  | {
      k: 'salary';
      /** Начисленный оклад за полный месяц. */
      base: Tyiyn;
      /** Оклад «на руки», если он задан так. */
      net: Tyiyn | null;
      rate: number;
      worked: number;
      workdays: number;
      intern: boolean;
    }
  | { k: 'fee'; percent: number; base: Tyiyn; count: number }
  | { k: 'cp'; each: Tyiyn; count: number; part: number }
  | { k: 'rep'; each: Tyiyn; count: number; mixed: boolean }
  | { k: 'repBack'; count: number }
  | { k: 'corr'; reason: string }
  | { k: 'prem'; reason: string }
  | { k: 'premFloor' }
  | { k: 'vac'; days: number; perDay: Tyiyn; avg: PayAvgSource }
  | { k: 'sick'; from: IsoDate; to: IsoDate }
  | { k: 'comp'; days: number; perDay: Tyiyn; avg: PayAvgSource }
);

/** За какой отчёт и сколько: за один отчёт одному человеку платим один раз; `back` — возврат. */
export interface PayReportItem {
  reportId: string;
  value: Tyiyn;
  back: boolean;
}

/** Удержания и стоимость для фирмы (ТЗ П8, правила Т1–Т5; прототип `maHold`). */
export interface PayHold {
  /** Средняя зарплата месяца по ставке и отработанным дням: с неё взнос фирмы, если начислено меньше. */
  wage: Tyiyn;
  /** Она же — основа доплаты налога; у совместителя и при «средняя не применяется» — нет. */
  wageForTax: boolean;
  /** Применённый вычет. */
  deduction: Tyiyn;
  /** База подоходного налога. */
  base: Tyiyn;
  /** Взносы с работника. */
  soc: Tyiyn;
  /** Подоходный налог с работника. */
  tax: Tyiyn;
  /** На руки. */
  net: Tyiyn;
  /** Взносы фирмы. */
  firm: Tyiyn;
  /** «Доплата налога за счёт фирмы». */
  top: Tyiyn;
  /** Стоит фирме. */
  cost: Tyiyn;
}

/** Строка документа начисления — один человек. */
export interface PayRow extends PayHold {
  personId: string;
  name: string;
  kind: PayKind;
  post: string;
  lines: PayRowLine[];
  /** Всего начислено вместе с больничным. */
  gross: Tyiyn;
  /** Больничный: налог и взносы с него не удерживаются. */
  sick: Tyiyn;
  reports: PayReportItem[];
  /** Стажёр без ученического договора: предупреждение, расчёт не останавливается. */
  noContract: boolean;
}
