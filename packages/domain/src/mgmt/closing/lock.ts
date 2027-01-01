import type { IsoDate } from '../../common/dates';
import { addMonths, monthLabel, monthLabelGen, type YearMonth } from '../../common/months';
import type { ReportStatus } from '../../reports/rules';

/*
 * Закрытый месяц «Учёта»: что и где нельзя менять (прототип v229 `mgmt-close.js`: mcWhy, mcRep, mcRej, mcKpi,
 * mcFrom; правила Н1–Н10). Отчёт относится к месяцу срока сдачи, задача — к месяцу срока, деньги — к дате
 * операции, показатель — к своему месяцу. Проверка на сервере одна для экрана, бота, ИИ, Excel и расписания.
 */

/** Разделы, которые владелец открывает в закрытом месяце по отдельности (прототип `MC_ACC`). */
export const CLOSING_SECTIONS = ['ops', 'fin', 'fee', 'pay', 'rep', 'task', 'kpi', 'cp'] as const;
export type ClosingSection = (typeof CLOSING_SECTIONS)[number];

/** Названия разделов: в тексте отказа, переключателях и истории документа. */
export const CLOSING_SECTION_NAMES: Readonly<Record<ClosingSection, string>> = {
  ops: 'Операции «Учёта»',
  fin: 'Деньги клиентов',
  fee: 'Обслуживание и услуги',
  pay: 'Зарплата и бонусы',
  rep: 'Отчёты',
  task: 'Задачи',
  kpi: 'Показатели',
  cp: 'Контрагенты',
};

/** Черновик, закрыт, открыт заново — состояние документа закрытия. */
export type ClosingStatus = 'draft' | 'closed' | 'reopened';

/** Закрытый месяц и разделы, открытые в нём владельцем. */
export interface ClosedMonth {
  month: YearMonth;
  closedAt: Date;
  open: ReadonlySet<ClosingSection>;
}

/** Закрыт ли раздел месяца. */
export const sectionClosed = (c: ClosedMonth | undefined, section: ClosingSection): boolean =>
  !!c && !c.open.has(section);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * «Ноябрь 2026 закрыт. Доступ к разделу «Отчёты» открывает владелец: «Учёт» → «Закрытие месяца»» (О5;
 * прототип `mcWhy`).
 */
export const monthClosedText = (month: YearMonth, section: ClosingSection): string =>
  `${cap(monthLabel(month))} закрыт. Доступ к разделу «${CLOSING_SECTION_NAMES[section].replace(/[«»]/g, '')}» открывает владелец: «Учёт» → «Закрытие месяца»`;

/**
 * Запись относится к закрытому месяцу. API отвечает 409 `mgmt_month_closed`, бот и ИИ показывают тот же текст;
 * брошенная в транзакции, откатывает всё действие.
 */
export class MonthClosedError extends Error {
  readonly code = 'mgmt_month_closed';

  constructor(
    readonly section: ClosingSection,
    readonly month: YearMonth,
    text = monthClosedText(month, section),
  ) {
    super(text);
    this.name = 'MonthClosedError';
  }
}

/**
 * Отказ органа приходит и после закрытия: «Сдан» → «Требует исправления» и снова «Сдан» в закрытом месяце
 * можно, сумма при этом не меняется (Н7а, решение заказчика 01.01.2027; прототип `mcRej`).
 */
export const closedReportMoveAllowed = (from: ReportStatus, to: ReportStatus): boolean =>
  (from === 'submitted' && to === 'needs_fix') || (from === 'needs_fix' && to === 'submitted');

/**
 * Внесённый до закрытия показатель не меняется; пустой можно внести и потом, и поправить внесённое после
 * закрытия: данные за месяц часто приходят к сроку отчёта (прототип `mcKpi`).
 */
export const closedValueLocked = (enteredAt: Date | null, closedAt: Date): boolean =>
  !!enteredAt && enteredAt.getTime() <= closedAt.getTime();

/** Первый месяц, который ещё можно менять: следующий за последним закрытым; закрытых нет — null (`mcMin`). */
export function firstOpenMonth(closed: readonly YearMonth[]): YearMonth | null {
  const last = [...closed].sort().pop();
  return last ? addMonths(last, 1) : null;
}

/** «Не раньше декабря 2026: прошлые месяцы закрыты в «Учёте»» (прототип `mcFrom`). */
export const closedFromText = (min: YearMonth): string =>
  `Не раньше ${monthLabelGen(min)}: прошлые месяцы закрыты в «Учёте»`;

/** Месяцы дат без повторов, по порядку: в этом порядке берутся блокировки. */
export const monthsOf = (dates: readonly (IsoDate | YearMonth | null | undefined)[]): YearMonth[] =>
  [...new Set(dates.filter((d): d is string => !!d).map((d) => d.slice(0, 7)))].sort();
