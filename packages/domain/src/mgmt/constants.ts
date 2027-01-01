import { monthLabel, type YearMonth } from '../common/months';

/*
 * «Управленческий учёт» — деньги, расходы и зарплата самой фирмы (ТЗ «Доработки 01.01.2027: управленческий учёт
 * и зарплата»; прототип modules/mgmt-core.js). Списки ниже — значения столбцов базы (`schema/mgmt.ts`,
 * `schema/mgmt-pay.ts`, `schema/mgmt-closing.ts`); коды — как в прототипе, чтобы расчёты сверялись напрямую.
 */

/** Где лежат деньги фирмы: счёт из «Реквизитов организации», касса или на руках у владельца (П2, пункт 1). */
export const FIRM_ACCOUNT_KINDS = ['account', 'cash', 'owner'] as const;
export type FirmAccountKind = (typeof FIRM_ACCOUNT_KINDS)[number];

/** Ссылка на счёт: `id` — только у счёта из реквизитов; `label` — подпись, если счёт потом удалят. */
export interface FirmAccountRef {
  kind: FirmAccountKind;
  id: string | null;
  label: string;
}
/** Ключ счёта для сравнения и группировки: «cash», «owner» или id счёта. */
export const firmAccountKey = (a: Pick<FirmAccountRef, 'kind' | 'id'>): string =>
  a.kind === 'account' ? (a.id ?? '') : a.kind;

/** Статьи расходов на старте (П3, пункт 2): код, название; служебные вручную не выбираются. */
export const FIRM_CATEGORIES = [
  { code: 'pay', name: 'Зарплата', system: true },
  { code: 'paytax', name: 'Налоги и взносы с зарплаты', system: true },
  { code: 'intern', name: 'Стажёрские', system: true },
  { code: 'bonus', name: 'Бонусы сотрудникам', system: true },
  { code: 'ftax', name: 'Налоги фирмы', system: false },
  { code: 'rent', name: 'Аренда', system: false },
  { code: 'util', name: 'Коммунальные услуги', system: false },
  { code: 'net', name: 'Связь и интернет', system: false },
  { code: 'soft', name: 'Программы и подписки', system: false },
  { code: 'ads', name: 'Реклама', system: false },
  { code: 'edu', name: 'Обучение', system: false },
  { code: 'car', name: 'Транспорт', system: false },
  { code: 'bank', name: 'Банк', system: false },
  { code: 'other', name: 'Прочее', system: false },
] as const;
export const FIRM_SYSTEM_CATEGORY_CODES = ['pay', 'paytax', 'intern', 'bonus'] as const;
export type FirmSystemCategoryCode = (typeof FIRM_SYSTEM_CATEGORY_CODES)[number];

/** Движения, которые не расход: перевод, вложил и забрал владелец, займы, прочий доход (П2, пункты 4–8). */
export const FIRM_MOVE_KINDS = ['tr', 'own+', 'own-', 'loan+', 'loan-', 'inc'] as const;
export type FirmMoveKind = (typeof FIRM_MOVE_KINDS)[number];

/** Плановый платёж или поступление: направление и как часто (И4). */
export const FIRM_PLAN_DIRECTIONS = ['in', 'out'] as const;
export type FirmPlanDirection = (typeof FIRM_PLAN_DIRECTIONS)[number];
export const FIRM_PLAN_FREQUENCIES = ['once', 'd', 'w', 'm', 'q', 'y'] as const;
export type FirmPlanFrequency = (typeof FIRM_PLAN_FREQUENCIES)[number];

/** Методы начисления (П5): оклад, процент от оплат, за контрагента, за сданный отчёт, премия. */
export const PAY_METHODS = ['salary', 'fee', 'cp', 'rep', 'prem'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** Вид работника (П6, пункт 1): трудовой договор, совместитель, ИП или патент, стажёр. */
export const PAY_WORK_KINDS = ['td', 'sov', 'ip', 'st'] as const;
export type PayWorkKind = (typeof PAY_WORK_KINDS)[number];

/** Отсутствие (П11, пункт 1): отпуск, больничный, без содержания. */
export const PAY_ABSENCE_KINDS = ['vac', 'sick', 'free'] as const;
export type PayAbsenceKind = (typeof PAY_ABSENCE_KINDS)[number];

export const PAY_SHEET_STATUSES = ['draft', 'ok'] as const;
export type PaySheetStatus = (typeof PAY_SHEET_STATUSES)[number];
/** Строки документа: действующий расчёт и исправление утверждённого, пока его не записали. */
export const PAY_ROW_VARIANTS = ['current', 'fix'] as const;
export type PayRowVariant = (typeof PAY_ROW_VARIANTS)[number];

/** Ведомость и выплата: аванс или зарплата (К5). */
export const PAY_OUT_KINDS = ['adv', 'pay'] as const;
export type PayOutKind = (typeof PAY_OUT_KINDS)[number];
/** Что уплачено с зарплаты: взносы в Соцфонд или подоходный налог (П9, пункт 5). */
export const PAY_TAX_KINDS = ['soc', 'tax'] as const;
export type PayTaxKind = (typeof PAY_TAX_KINDS)[number];

/** Почему удерживаем лишне выданное (часть 8, Т6): счётная ошибка или аванс не отработан. */
export const PAY_WITHHOLDING_REASONS = ['error', 'advance'] as const;
export type PayWithholdingReason = (typeof PAY_WITHHOLDING_REASONS)[number];

/** Документ закрытия (Н2): черновик, закрыт, открыт снова. */
export const MONTH_CLOSING_STATUSES = ['draft', 'closed', 'reopened'] as const;
export type MonthClosingStatus = (typeof MONTH_CLOSING_STATUSES)[number];
export const MONTH_CLOSING_EVENT_KINDS = [
  'closed',
  'reopened',
  'section_open',
  'section_shut',
  'totals_accepted',
] as const;
export type MonthClosingEventKind = (typeof MONTH_CLOSING_EVENT_KINDS)[number];

/**
 * Разделы запрета и доступа (прототип `MC_ACC`): операции фирмы, деньги клиентов, обслуживание и услуги,
 * зарплата, отчёты, задачи, показатели, контрагенты.
 */
export const MONTH_SECTIONS = ['ops', 'fin', 'fee', 'pay', 'rep', 'task', 'kpi', 'cp'] as const;
export type MonthSection = (typeof MONTH_SECTIONS)[number];

/** Названия разделов (прототип `MC_ACC`). */
export const MONTH_SECTION_TITLES: Readonly<Record<MonthSection, string>> = {
  ops: 'Операции «Учёта»',
  fin: 'Деньги клиентов',
  fee: 'Обслуживание и услуги',
  pay: 'Зарплата и бонусы',
  rep: 'Отчёты',
  task: 'Задачи',
  kpi: 'Показатели',
  cp: 'Контрагенты',
};

/** Почему нельзя править (прототип `mcWhy`) — ответ API 409 `mgmt_month_closed` и подсказка у закрытых кнопок. */
export function monthClosedText(section: MonthSection, month: YearMonth): string {
  const label = monthLabel(month);
  const title = MONTH_SECTION_TITLES[section].replace(/[«»]/g, '');
  return `${label[0]!.toUpperCase()}${label.slice(1)} закрыт. Доступ к разделу «${title}» открывает владелец: «Учёт» → «Закрытие месяца»`;
}

/** Кому, когда и зачем открыт раздел закрытого месяца. */
export interface MonthSectionAccess {
  by: string | null;
  at: string;
  reason: string;
}
export type MonthAccess = Partial<Record<MonthSection, MonthSectionAccess>>;

/** Итоги месяца на момент закрытия (прототип `mcSnap`); деньги — тыйыны. */
export const MONTH_TOTAL_KEYS = [
  'inc',
  'exp',
  'net',
  'in',
  'out',
  'b0',
  'b1',
  'clIn',
  'clPay',
  'rep',
  'repL',
  'task',
  'kpi',
  'cp',
] as const;
export type MonthTotals = Record<(typeof MONTH_TOTAL_KEYS)[number], number>;

/** Методы организации с обычными суммами (П5; прототип `MA.met`): деньги — тыйыны, процент — число. */
export interface FirmPayMethods {
  salary: { on: boolean; v: number };
  fee: { on: boolean; v: number };
  cp: { on: boolean; v: number };
  /** `by` — своя сумма по виду отчёта. */
  rep: { on: boolean; v: number; by: Record<string, number> };
  prem: { on: boolean };
}
export const FIRM_PAY_METHODS_DEFAULT: FirmPayMethods = {
  salary: { on: true, v: 4_000_000 },
  fee: { on: false, v: 15 },
  cp: { on: false, v: 500_000 },
  rep: { on: false, v: 30_000, by: {} },
  prem: { on: true },
};

/** Методы человека в условиях оплаты: есть ключ — метод действует; `net` — оклад указан «на руки». */
export interface PayTermMethods {
  salary?: { v: number; net?: boolean };
  fee?: { v: number };
  cp?: { v: number };
  rep?: { v: number; by?: Record<string, number> };
  prem?: Record<string, never>;
}

/** Строка «Как посчитано» (прототип `lines`): вид, сумма и числа для текста из словаря (`mgmt-payroll-texts`). */
export interface PayLine {
  k: string;
  sum: number;
  [param: string]: string | number | boolean | null;
}

/** Кого и какие методы в этом документе не считать (прототип `cfg`); ключ — человек. */
export interface PaySheetConfig {
  off?: string[];
  met?: Record<string, PayMethod[]>;
}

export const FIRM_TARIFF_DEFAULT = 'spino';
export const FIRM_PAY_DAY_DEFAULT = 5;
/** Расход вперёд раскладывается не больше чем на столько месяцев (П3, пункт 4). */
export const FIRM_SPREAD_MAX = 12;
export const FIRM_CATEGORY_NAME_MAX = 60;
export const FIRM_NAME_MAX = 200;
export const FIRM_NOTE_MAX = 500;
export const FIRM_REASON_MAX = 500;
export const FIRM_REQUISITES_MAX = 500;
export const FIRM_ACCOUNT_LABEL_MAX = 200;
