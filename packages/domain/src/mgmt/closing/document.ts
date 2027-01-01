import { addDays, type IsoDate } from '../../common/dates';
import { addMonths, lastDayOf, monthOf, type YearMonth } from '../../common/months';
import type { MonthClosingStatus, MonthSection, MonthTotals } from '../constants';

/*
 * Документ «Закрытие месяца» (прототип v229 modules/mgmt-close.js: mcConds, mcSt, mcDiff, mcBroke, mcLater, maWorkM,
 * mcMoveDlg; правила Н1–Н10, О1–О5). Цифры месяца собирает @buhuchet/db, здесь — что из них следует.
 */

/** Условие закрытия (прототип `mcConds`); `kpi` и `bill` — только предупреждения. */
export const CLOSING_CONDITIONS = [
  'end',
  'prev',
  'pay',
  'rep',
  'task',
  'rec',
  'acc',
  'kpi',
  'bill',
] as const;
export type ClosingConditionKey = (typeof CLOSING_CONDITIONS)[number];
const WARNINGS: ReadonlySet<ClosingConditionKey> = new Set(['kpi', 'bill']);

/** Документ начисления месяца: нет, ещё не утверждён, исправление не записано, утверждён. */
export type ClosingSheetState = 'none' | 'draft' | 'fix' | 'ok';

/** Что известно о месяце для условий. */
export interface ClosingFacts {
  month: YearMonth;
  today: IsoDate;
  /** «Вести учёт с» — месяц начала. */
  since: YearMonth;
  previousClosed: boolean;
  /** Сколько человек в этом месяце на зарплате. */
  people: number;
  sheet: ClosingSheetState;
  /** Отчёты со сроком в месяце: не сданы и сданы, но ждут подтверждения. */
  reportsOpen: number;
  reportsWaiting: number;
  /** Незаконченные задачи со сроком до конца месяца и из них — ждут подтверждения. */
  tasksLeft: number;
  tasksPending: number;
  /** Банковские счета без сверки на конец месяца или позже. */
  unreconciled: readonly { key: string; name: string }[];
  /** Оплаты месяца, у которых не указан счёт. */
  withoutAccount: number;
  /** Контрагенты с обязательными показателями, у которых месяц не заполнен. */
  kpiEmpty: number;
  /** Плановые платежи месяца без отметки. */
  plannedDue: number;
}

export interface ClosingCondition {
  key: ClosingConditionKey;
  ok: boolean;
  warning: boolean;
  /** Числа и даты для текста из словаря; при выполненном условии — только то, что стоит в названии. */
  n?: number;
  n2?: number;
  month?: YearMonth;
  date?: IsoDate;
  sheet?: ClosingSheetState;
  names?: string[];
  /** Первый счёт без сверки: его и открывает «Сверить» (прототип `maRecDlg(un[0].id)`). */
  account?: string;
}

export function closingConditions(f: ClosingFacts): ClosingCondition[] {
  const list: (Omit<ClosingCondition, 'warning'> | null)[] = [
    { key: 'end', ok: f.month < monthOf(f.today), date: `${addMonths(f.month, 1)}-01` },
    f.month > f.since ? { key: 'prev', ok: f.previousClosed, month: addMonths(f.month, -1) } : null,
    { key: 'pay', ok: f.people === 0 || f.sheet === 'ok', sheet: f.sheet },
    {
      key: 'rep',
      ok: f.reportsOpen === 0 && f.reportsWaiting === 0,
      n: f.reportsOpen,
      n2: f.reportsWaiting,
    },
    { key: 'task', ok: f.tasksLeft === 0, n: f.tasksLeft, n2: f.tasksPending },
    {
      key: 'rec',
      ok: f.unreconciled.length === 0,
      date: lastDayOf(f.month),
      names: f.unreconciled.map((a) => a.name),
      ...(f.unreconciled[0] && { account: f.unreconciled[0].key }),
    },
    { key: 'acc', ok: f.withoutAccount === 0, n: f.withoutAccount },
    f.kpiEmpty > 0 ? { key: 'kpi', ok: false, n: f.kpiEmpty } : null,
    f.plannedDue > 0 ? { key: 'bill', ok: false, n: f.plannedDue } : null,
  ];
  return list.filter((x) => x !== null).map((x) => ({ ...x, warning: WARNINGS.has(x.key) }));
}

/** «5 из 7 условий»: предупреждения не считаются. */
export function closingProgress(conditions: readonly ClosingCondition[]): {
  done: number;
  total: number;
  ready: boolean;
} {
  const must = conditions.filter((c) => !c.warning);
  const done = must.filter((c) => c.ok).length;
  return { done, total: must.length, ready: done === must.length };
}

/** Состояние документа на экране: «Готов к закрытию» и «Открыт частично» — вычисляемые (прототип `mcSt`). */
export const CLOSING_STATES = ['draft', 'ready', 'closed', 'part', 'reopened'] as const;
export type ClosingState = (typeof CLOSING_STATES)[number];
export const closingState = (
  status: MonthClosingStatus,
  o: { ready: boolean; open: number },
): ClosingState =>
  status === 'closed'
    ? o.open > 0
      ? 'part'
      : 'closed'
    : status === 'reopened'
      ? 'reopened'
      : o.ready
        ? 'ready'
        : 'draft';

/** Итоги, которые сравниваются после закрытия, по порядку (прототип `MC_SN`); деньги — тыйыны. */
export const CLOSING_TOTALS = [
  'inc',
  'exp',
  'net',
  'in',
  'out',
  'b1',
  'clIn',
  'clPay',
  'rep',
  'repL',
  'task',
  'kpi',
  'cp',
] as const satisfies readonly (keyof MonthTotals)[];
export type ClosingTotalKey = (typeof CLOSING_TOTALS)[number];
const MONEY_TOTALS: ReadonlySet<ClosingTotalKey> = new Set([
  'inc',
  'exp',
  'net',
  'in',
  'out',
  'b1',
  'clIn',
  'clPay',
]);
export const closingTotalIsMoney = (key: ClosingTotalKey): boolean => MONEY_TOTALS.has(key);

export interface ClosingDiff {
  key: ClosingTotalKey;
  from: number;
  to: number;
}
/** «Изменилось после закрытия» (Н9): что отличается от цифр на момент закрытия. */
export const closingDiff = (
  before: Partial<MonthTotals> | null,
  now: MonthTotals,
): ClosingDiff[] =>
  before
    ? CLOSING_TOTALS.flatMap((key) => {
        const from = before[key];
        return from === undefined || from === now[key] ? [] : [{ key, from, to: now[key] }];
      })
    : [];

/** Раздел, который нельзя закрыть или который перестал быть законченным (прототип `mcBroke`). */
export interface ClosingBroken {
  section: MonthSection;
  /** Условие, которое не выполнено: его текст объясняет, что осталось. */
  condition: ClosingCondition;
}
export function closingBroken(
  conditions: readonly ClosingCondition[],
  /** Незаконченные задачи со сроком в самом месяце, без прошлых. */
  tasksOfMonth: number,
): ClosingBroken[] {
  const of = (key: ClosingConditionKey, section: MonthSection): ClosingBroken[] => {
    const condition = conditions.find((c) => c.key === key);
    return condition && !condition.ok ? [{ section, condition }] : [];
  };
  return [
    ...of('rep', 'rep'),
    ...(tasksOfMonth > 0
      ? [
          {
            section: 'task' as const,
            condition: { key: 'task' as const, ok: false, warning: false, n: tasksOfMonth, n2: 0 },
          },
        ]
      : []),
    ...of('pay', 'pay'),
    ...of('acc', 'ops'),
  ];
}
/** Показать в документе: закрытые «Отчёты» открывает и отказ органа (Н7а), остальные — только открытый раздел. */
export const closingBrokenShown = (
  broken: readonly ClosingBroken[],
  open: readonly MonthSection[],
): ClosingBroken[] => broken.filter((b) => b.section === 'rep' || open.includes(b.section));

/** Месяц нового документа: самый ранний незакрытый от начала учёта, не позже текущего (прототип `maWorkM`). */
export function closingWorkMonth(
  since: YearMonth,
  closed: ReadonlySet<YearMonth>,
  today: IsoDate,
): YearMonth {
  const now = monthOf(today);
  let m = since > now ? now : since;
  while (closed.has(m) && m < now) m = addMonths(m, 1);
  return m;
}

/** Последний закрытый месяц позже этого: целиком месяцы открываются с последнего (прототип `mcLater`). */
export const closingLater = (month: YearMonth, closed: Iterable<YearMonth>): YearMonth | null =>
  [...closed]
    .filter((m) => m > month)
    .sort()
    .pop() ?? null;

/** Новый срок задач при закрытии: не раньше сегодня и первого числа следующего месяца; по умолчанию — через неделю. */
export function closingMoveDates(
  month: YearMonth,
  today: IsoDate,
  workday: (date: IsoDate) => IsoDate,
): { min: IsoDate; by: IsoDate } {
  const next: IsoDate = `${addMonths(month, 1)}-01`;
  const min = today > next ? today : next;
  return { min, by: workday(addDays(min, 7)) };
}
/** Срок перенесённой задачи: у «до конца месяца» — последний день нового месяца. */
export const closingMovedDue = (term: string, to: IsoDate): IsoDate =>
  term === 'month' ? lastDayOf(monthOf(to)) : to;
