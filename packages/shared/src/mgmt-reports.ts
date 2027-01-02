import {
  CAPITAL_LINES,
  CASH_GAP_REASONS,
  DEBT_KINDS,
  FIRM_NOTE_MAX,
  FIRM_PLAN_DIRECTIONS,
  FIRM_PLAN_FREQUENCIES,
  FIRM_REASON_MAX,
  isYearMonth,
  MONEY_AMOUNT_MAX,
  PLAN_STATUSES,
  RECUR_IN_MOVES,
  RECUR_NAME_MAX,
  RECUR_OUT_MOVES,
  STATE_HAS,
  STATE_OWE,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Tyiyn, Uuid } from './common';
import { listPageSchema } from './list';

/*
 * «Учёт»: «Платёжный календарь», «Долги», «Отчёты» (доработки 01.01.2027, И4, И5, М1–М7, О6–О8; прототип v229
 * modules/mgmt-plan.js, mgmt-main.js, mgmt-rep.js). Суммы — тыйыны; счёт — ключ: `cash`, `owner` или id счёта.
 */

const Month = z.string().refine(isYearMonth, 'Месяц — ГГГГ-ММ');
const Year = z.string().regex(/^20\d{2}$/, 'Год — ГГГГ');
const MonthOfYear = z.string().regex(/^(0[1-9]|1[0-2])$/, 'Месяц — 01–12');
const Signed = z.number().int();
const Count = z.number().int().nonnegative();
const Limited = Tyiyn.refine((v) => v <= MONEY_AMOUNT_MAX, 'Сумма слишком большая');
/** Ключ значка вида денег (`firmIcon` домена): `fee`, `own+`, `exp:rent`. */
const MgmtIcon = z.string();
const AccountKey = z.union([z.enum(['cash', 'owner']), Uuid]);

/** Что открыть по нажатию на строку; нечего или нельзя — null. */
export const MgmtTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('contractor'), id: Uuid, tab: z.enum(['fee', 'projects']) }),
  z.object({ kind: z.literal('expense'), id: Uuid }),
  z.object({ kind: z.literal('move'), id: Uuid }),
  z.object({ kind: z.literal('supplier'), id: Uuid }),
  z.object({ kind: z.literal('recurring'), id: Uuid }),
  /** Счёт фирмы: «Деньги» отчёта «Что есть и что должны». */
  z.object({ kind: z.literal('account'), id: AccountKey }),
  z.object({ kind: z.literal('sheet'), month: Month }),
  z.object({ kind: z.literal('person'), id: Uuid }),
  /** «Выдано лишнего» сотруднику за месяц. */
  z.object({ kind: z.literal('over'), id: Uuid, month: Month }),
  z.object({ kind: z.literal('bonus'), id: Uuid }),
  z.object({
    kind: z.literal('paytax'),
    tax: z.enum(['soc', 'tax']),
    month: Month,
    left: Tyiyn,
  }),
  /** «Уплачено больше, чем начислено»: начислено после исправления и уплачено. */
  z.object({
    kind: z.literal('taxover'),
    tax: z.enum(['soc', 'tax']),
    month: Month,
    sum: Tyiyn,
    paid: Tyiyn,
  }),
  z.object({ kind: z.literal('loans') }),
]);
export type MgmtTarget = z.infer<typeof MgmtTarget>;

/** «Оплачено» или «Получено» прямо из строки: каким окном записать. */
export const MgmtPay = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fee'), contractorId: Uuid }),
  z.object({ kind: z.literal('service'), serviceId: Uuid, contractorId: Uuid }),
  z.object({ kind: z.literal('project'), projectId: Uuid, contractorId: Uuid }),
  z.object({ kind: z.literal('sheet'), month: Month }),
  z.object({
    kind: z.literal('paytax'),
    tax: z.enum(['soc', 'tax']),
    month: Month,
    left: Tyiyn,
  }),
  z.object({ kind: z.literal('expense'), id: Uuid }),
  z.object({
    kind: z.literal('recurring'),
    id: Uuid,
    key: z.string(),
    move: z.enum([...RECUR_IN_MOVES, ...RECUR_OUT_MOVES]).nullable(),
    categoryId: Uuid.nullable(),
    supplierId: Uuid.nullable(),
    account: AccountKey.nullable(),
    amount: Tyiyn,
    estimated: z.boolean(),
    name: z.string(),
    note: z.string(),
  }),
]);
export type MgmtPay = z.infer<typeof MgmtPay>;

/* ───────────── Платёжный календарь ───────────── */

export const MgmtPlanRow = z.object({
  id: z.string(),
  date: IsoDate,
  dir: z.enum(['in', 'out']),
  /** Вид: «Аренда», «Обслуживание». */
  groupKey: z.string(),
  icon: MgmtIcon,
  group: z.string(),
  title: z.string(),
  note: z.string(),
  sum: Tyiyn,
  fact: Tyiyn,
  left: Tyiyn,
  status: z.enum(PLAN_STATUSES),
  estimated: z.boolean(),
  noAccount: z.boolean(),
  /** Раз повтора ещё не записан. */
  open: z.boolean(),
  /** Строка из «Повторяющихся»: «Пропустить этот раз», «Вернуть в план», «Изменить повтор». */
  recurring: z.object({ id: Uuid, key: z.string(), version: RecordVersion }).nullable(),
  target: MgmtTarget.nullable(),
  pay: MgmtPay.nullable(),
});
export type MgmtPlanRow = z.infer<typeof MgmtPlanRow>;

/** Движение без плана и запись отчёта: что за деньги, когда и с какого счёта. */
export const MgmtEntry = z.object({
  id: z.string(),
  title: z.string(),
  hint: z.string(),
  date: IsoDate.nullable(),
  sum: Signed,
  target: MgmtTarget.nullable(),
});
export type MgmtEntry = z.infer<typeof MgmtEntry>;
export const MgmtEntries = z.object({ items: z.array(MgmtEntry) });
export type MgmtEntries = z.infer<typeof MgmtEntries>;

/** Красное число у вкладки «Платёжный календарь»: просрочено к оплате. */
export const MgmtLateCount = z.object({ late: Count });
export type MgmtLateCount = z.infer<typeof MgmtLateCount>;

/** Сторона плана: всего, уже прошло, осталось. */
const MgmtPlanPart = z.object({
  sum: Tyiyn,
  fact: Tyiyn,
  left: Tyiyn,
  estimated: z.boolean(),
});
export type MgmtPlanPart = z.infer<typeof MgmtPlanPart>;

export const MgmtCalendarQuery = z.object({ month: Month.optional() });
export const MgmtCalendar = z.object({
  today: IsoDate,
  since: IsoDate,
  month: Month,
  canEdit: z.boolean(),
  /** Двенадцать месяцев года. */
  months: z.array(
    z.object({
      month: Month,
      /** До начала учёта. */
      off: z.boolean(),
      in: MgmtPlanPart,
      out: MgmtPlanPart,
      factIn: Tyiyn,
      factOut: Tyiyn,
      overdue: Count,
      end: Signed.nullable(),
    }),
  ),
  /** Нерабочие дни месяца. */
  daysOff: z.array(IsoDate),
  rows: z.array(MgmtPlanRow),
  /** Деньги, которых в плане не было: значок, вид и счёт. */
  unplanned: z.array(MgmtEntry.extend({ icon: MgmtIcon, group: z.string() })),
});
export type MgmtCalendar = z.infer<typeof MgmtCalendar>;

/** «План и факт» месяца: приход и расход по видам. */
export const MgmtPlanFactQuery = z.object({ month: Month });
const PlanFactSide = z.object({
  plan: Tyiyn,
  fact: Tyiyn,
  left: Tyiyn,
  percent: Count,
  diff: Signed,
  unplanned: Tyiyn,
  groups: z.array(
    z.object({
      key: z.string(),
      icon: MgmtIcon,
      name: z.string(),
      plan: Tyiyn,
      fact: Tyiyn,
      left: Tyiyn,
      estimated: z.boolean(),
    }),
  ),
});
export const MgmtPlanFact = z.object({ month: Month, in: PlanFactSide, out: PlanFactSide });
export type MgmtPlanFact = z.infer<typeof MgmtPlanFact>;

/** Дополнительные столбцы (О7): сначала скрыты. Сотрудника — только с «Видеть зарплату всех». */
export const MgmtExtras = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
export type MgmtExtras = z.infer<typeof MgmtExtras>;

export const MgmtPlanFactList = listPageSchema(MgmtPlanRow.extend({ extra: MgmtExtras }));
export type MgmtPlanFactList = z.infer<typeof MgmtPlanFactList>;

/* ───────────── Повторяющиеся и разовые плановые платежи ───────────── */

export const MgmtRecurringRow = z.object({
  id: Uuid,
  dir: z.enum(FIRM_PLAN_DIRECTIONS),
  icon: MgmtIcon,
  name: z.string(),
  /** «каждый месяц, 5-го числа». */
  when: z.string(),
  /** Счёт; «По факту» — пусто. */
  account: z.string(),
  once: z.boolean(),
  active: z.boolean(),
  next: IsoDate.nullable(),
  amount: Tyiyn,
  estimated: z.boolean(),
});
export type MgmtRecurringRow = z.infer<typeof MgmtRecurringRow>;
export const MgmtRecurringList = z.object({
  items: z.array(MgmtRecurringRow),
  canEdit: z.boolean(),
});
export type MgmtRecurringList = z.infer<typeof MgmtRecurringList>;

const RecurringFields = {
  dir: z.enum(FIRM_PLAN_DIRECTIONS),
  amount: Limited,
  estimated: z.boolean().default(false),
  categoryId: Uuid.nullable().default(null),
  move: z
    .enum([...RECUR_IN_MOVES, ...RECUR_OUT_MOVES])
    .nullable()
    .default(null),
  supplierId: Uuid.nullable().default(null),
  account: AccountKey.nullable().default(null),
  freq: z.enum(FIRM_PLAN_FREQUENCIES),
  /** «Начиная с» (новый) или «Изменения действуют с» (правка) — у месячных. */
  fromMonth: Month.nullable().default(null),
  day: z.number().int().nullable().default(null),
  startDate: IsoDate.nullable().default(null),
  until: IsoDate.nullable().default(null),
  name: z.string().trim().max(RECUR_NAME_MAX).default(''),
  note: z.string().trim().max(FIRM_NOTE_MAX).default(''),
};
export const MgmtRecurringCreate = z.strictObject({
  ...RecurringFields,
  /** «Повторять в календаре» из операции: она становится первым разом. */
  link: z.strictObject({ kind: z.enum(['expense', 'move']), id: Uuid }).optional(),
  requestKey: Uuid.optional(),
});
export type MgmtRecurringCreate = z.input<typeof MgmtRecurringCreate>;
export const MgmtRecurringEdit = z.strictObject({
  ...RecurringFields,
  active: z.boolean(),
  version: RecordVersion,
});
export type MgmtRecurringEdit = z.input<typeof MgmtRecurringEdit>;
export const MgmtRecurringCard = z.object({
  id: Uuid,
  version: RecordVersion,
  title: z.string(),
  dir: z.enum(FIRM_PLAN_DIRECTIONS),
  amount: Tyiyn,
  estimated: z.boolean(),
  categoryId: Uuid.nullable(),
  move: z.enum([...RECUR_IN_MOVES, ...RECUR_OUT_MOVES]).nullable(),
  supplierId: Uuid.nullable(),
  account: AccountKey.nullable(),
  freq: z.enum(FIRM_PLAN_FREQUENCIES),
  fromMonth: Month.nullable(),
  day: z.number().int().nullable(),
  startDate: IsoDate.nullable(),
  until: IsoDate.nullable(),
  name: z.string(),
  note: z.string(),
  active: z.boolean(),
  /** С какого раза предложить правку: ближайший неоплаченный. */
  nextMonth: Month.nullable(),
  nextDate: IsoDate.nullable(),
});
export type MgmtRecurringCard = z.infer<typeof MgmtRecurringCard>;
/** Списки окна планового платежа. */
export const MgmtRecurringForm = z.object({
  today: IsoDate,
  since: IsoDate,
  accounts: z.array(z.object({ key: AccountKey, name: z.string() })),
  categories: z.array(z.object({ id: Uuid, name: z.string() })),
  suppliers: z.array(z.object({ id: Uuid, name: z.string() })),
  card: MgmtRecurringCard.nullable(),
});
export type MgmtRecurringForm = z.infer<typeof MgmtRecurringForm>;
export const MgmtRecurringFormQuery = z.object({ id: Uuid.optional() });
export const MgmtRecurringParam = z.object({ id: Uuid });
export const MgmtRecurringSaved = z.object({ id: Uuid });
export type MgmtRecurringSaved = z.infer<typeof MgmtRecurringSaved>;
export const MgmtRecurringSkip = z.strictObject({
  key: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/),
  back: z.boolean().default(false),
  version: RecordVersion,
});
export type MgmtRecurringSkip = z.input<typeof MgmtRecurringSkip>;
export const MgmtRecurringDelete = z.strictObject({
  version: RecordVersion,
  reason: z.string().trim().min(1).max(FIRM_REASON_MAX),
});
export type MgmtRecurringDelete = z.input<typeof MgmtRecurringDelete>;

/* ───────────── «Главное»: план на полгода и ближайшие платежи ───────────── */

export const MgmtMainPlan = z.object({
  today: IsoDate,
  /** Просроченное и на 45 дней вперёд. */
  rows: z.array(MgmtPlanRow),
  /** Сколько строк всего: показаны первые. */
  total: Count,
  months: z.array(z.object({ month: Month, in: Tyiyn, out: Tyiyn })),
  /** «Ждём» и «Надо заплатить» до конца месяца, вместе с просроченным. */
  wait: Tyiyn,
  must: Tyiyn,
  lateCount: Count,
  canEdit: z.boolean(),
});
export type MgmtMainPlan = z.infer<typeof MgmtMainPlan>;

/* ───────────── Долги ───────────── */

export const MgmtDebtSideParam = z.object({ side: z.enum(['all', 'in', 'out']).default('all') });
export const MgmtDebtItem = z.object({
  kind: z.enum(DEBT_KINDS),
  kindName: z.string(),
  who: z.string(),
  note: z.string(),
  due: IsoDate.nullable(),
  sum: Tyiyn,
  late: Count,
  target: MgmtTarget.nullable(),
});
export type MgmtDebtItem = z.infer<typeof MgmtDebtItem>;
export const MgmtDebtRow = z.object({
  id: z.string(),
  side: z.enum(['in', 'out']),
  who: z.string(),
  kind: z.string(),
  /** «за декабрь 2026» или «записей 3». */
  note: z.string(),
  sum: Tyiyn,
  late: Count,
  due: IsoDate.nullable(),
  count: Count,
  ages: z.object({ a0: Tyiyn, a1: Tyiyn, a2: Tyiyn, a3: Tyiyn }),
  items: z.array(MgmtDebtItem),
  extra: MgmtExtras,
});
export type MgmtDebtRow = z.infer<typeof MgmtDebtRow>;
export const MgmtDebtList = listPageSchema(MgmtDebtRow);
export type MgmtDebtList = z.infer<typeof MgmtDebtList>;
const DebtCard = z.object({
  sum: Tyiyn,
  /** Сколько должников. */
  people: Count,
  overdue: Tyiyn,
  /** Самый старый просроченный, дней. */
  oldest: Count,
  /** Просроченное: самые старые первыми. */
  late: z.array(MgmtDebtItem),
});
export const MgmtDebtSummary = z.object({
  today: IsoDate,
  in: DebtCard,
  out: DebtCard,
  /** Зарплата за прошлый месяц ещё не утверждена: появится здесь после утверждения. */
  payWaits: Month.nullable(),
});
export type MgmtDebtSummary = z.infer<typeof MgmtDebtSummary>;

/* ───────────── Отчёты ───────────── */

export const MgmtYearQuery = z.object({ year: Year });
/** Какие месяцы есть в отчётах. */
export const MgmtReportInfo = z.object({ today: IsoDate, months: z.array(Month) });
export type MgmtReportInfo = z.infer<typeof MgmtReportInfo>;

/** Строка по месяцам: название и сумма каждого месяца года. */
const SeriesLine = z.object({
  key: z.string(),
  icon: MgmtIcon,
  name: z.string(),
  values: z.array(Signed),
});
export const MgmtProfitReport = z.object({
  months: z.array(Month),
  income: z.array(SeriesLine),
  expenses: z.array(SeriesLine),
  inc: z.array(Signed),
  exp: z.array(Signed),
  net: z.array(Signed),
  /** Месяцы, где зарплата не утверждена: прибыль показана больше настоящей. */
  noPay: z.array(Month),
  /** «Почему прибыль не равна деньгам». */
  gap: z.array(z.object({ reason: z.enum(CASH_GAP_REASONS), values: z.array(Signed) })),
  cash: z.array(Signed),
});
export type MgmtProfitReport = z.infer<typeof MgmtProfitReport>;
export const MgmtCashReport = z.object({
  months: z.array(Month),
  start: z.array(Signed),
  end: z.array(Signed),
  income: z.array(SeriesLine),
  expenses: z.array(SeriesLine),
  /** Оплаты, у которых не указан счёт: в отчёт не вошли. */
  noAccount: z.array(z.object({ count: Count, sum: Signed })),
});
export type MgmtCashReport = z.infer<typeof MgmtCashReport>;
/** «Движение денег» по дням одного месяца: дни — все, суммы — по сегодня. */
export const MgmtMonthQuery = z.object({ month: Month });
export const MgmtCashDays = z.object({
  today: IsoDate,
  month: Month,
  days: z.array(
    z.object({
      date: IsoDate,
      kind: z.enum(['work', 'work_sat', 'off', 'holiday']),
      /** Название праздника или переноса. */
      name: z.string(),
    }),
  ),
  start: z.array(Signed),
  end: z.array(Signed),
  income: z.array(SeriesLine),
  expenses: z.array(SeriesLine),
  noAccount: z.object({ count: Count, sum: Signed }),
});
export type MgmtCashDays = z.infer<typeof MgmtCashDays>;

/** Запись баланса: строка отчёта, кто или за что, сама запись. Имена сотрудников — только с «Видеть зарплату всех». */
export const MgmtStateRecord = z.object({
  id: z.string(),
  key: z.string(),
  sub: z.string(),
  title: z.string(),
  hint: z.string(),
  due: IsoDate.nullable(),
  late: Count,
  sum: Signed,
  target: MgmtTarget.nullable(),
});
export type MgmtStateRecord = z.infer<typeof MgmtStateRecord>;
export const MgmtStateList = listPageSchema(MgmtStateRecord);
export type MgmtStateList = z.infer<typeof MgmtStateList>;
const StateLine = z.object({
  key: z.enum([...STATE_HAS, ...STATE_OWE]),
  icon: MgmtIcon,
  sum: Signed,
});
export const MgmtStateReport = z.object({
  today: IsoDate,
  has: z.array(StateLine),
  owe: z.array(StateLine),
  hasTotal: Signed,
  oweTotal: Signed,
  net: Signed,
  records: z.array(MgmtStateRecord),
  /** Внутри счёта: остаток на начало последнего месяца с операциями и за что пришло и ушло. */
  accounts: z.array(
    z.object({
      key: AccountKey,
      name: z.string(),
      month: Month,
      start: Signed,
      rows: z.array(
        z.object({
          group: z.string(),
          name: z.string(),
          dir: z.enum(['in', 'out']),
          sum: Signed,
          count: Count,
        }),
      ),
    }),
  ),
  /** Остаток по проектам: в итог не входит. */
  projects: z.object({ sum: Tyiyn, items: z.array(MgmtEntry) }),
});
export type MgmtStateReport = z.infer<typeof MgmtStateReport>;

const balanceLine = <K extends string>(keys: readonly [K, ...K[]]) =>
  z.object({ key: z.enum(keys), icon: MgmtIcon, values: z.array(Signed) });
/** «Баланс»: активы, обязательства и капитал на конец каждого месяца года; идущий месяц — на сегодня. */
export const MgmtBalanceReport = z.object({
  today: IsoDate,
  since: IsoDate,
  months: z.array(Month),
  has: z.array(balanceLine(STATE_HAS)),
  owe: z.array(balanceLine(STATE_OWE)),
  capital: z.array(balanceLine(CAPITAL_LINES)),
  hasTotal: z.array(Signed),
  oweTotal: z.array(Signed),
  capitalTotal: z.array(Signed),
  /** Активы минус обязательства и капитал: у верного учёта — 0. */
  diff: z.array(Signed),
  /** Месяцы с начала учёта, где зарплата не утверждена: капитал показан больше настоящего. */
  noPay: z.array(Month),
});
export type MgmtBalanceReport = z.infer<typeof MgmtBalanceReport>;
/** Записи строки «Баланса» на конец месяца; `cap0` — деньги и долги на начало учёта. */
export const MgmtBalanceRecordsQuery = z.object({
  month: Month,
  key: z.enum([...STATE_HAS, ...STATE_OWE, 'cap0', 'own+', 'own-', 'bon']),
});
export type MgmtBalanceRecordsQuery = z.infer<typeof MgmtBalanceRecordsQuery>;
export const MgmtBalanceRecords = z.object({ items: z.array(MgmtStateRecord) });
export type MgmtBalanceRecords = z.infer<typeof MgmtBalanceRecords>;

/** Год и месяц — отдельно; месяца нет — весь год. */
export const MgmtPeriodQuery = z.object({ year: Year, month: MonthOfYear.optional() });
export type MgmtPeriodQuery = z.infer<typeof MgmtPeriodQuery>;
export const MgmtContractorRow = z.object({
  id: Uuid,
  name: z.string(),
  responsible: z.string(),
  income: Signed,
  /** Стоимость работы и остаток — только с «Видеть зарплату всех». */
  work: Signed.nullable(),
  net: Signed.nullable(),
  percent: Signed.nullable(),
  extra: MgmtExtras,
});
export type MgmtContractorRow = z.infer<typeof MgmtContractorRow>;
export const MgmtContractorList = listPageSchema(MgmtContractorRow);
export type MgmtContractorList = z.infer<typeof MgmtContractorList>;
export const MgmtContractorSummary = z.object({
  income: Signed,
  work: Signed.nullable(),
  net: Signed.nullable(),
  /** Сколько контрагентов в минусе. */
  loss: Count,
  noPay: z.array(Month),
});
export type MgmtContractorSummary = z.infer<typeof MgmtContractorSummary>;

export const MgmtPlanReport = z.object({
  rows: z.array(
    z.object({
      categoryId: Uuid,
      icon: MgmtIcon,
      name: z.string(),
      hidden: z.boolean(),
      plan: Tyiyn,
      fact: Signed,
    }),
  ),
  forecast: z.object({
    month: Month,
    now: Signed,
    expected: Tyiyn,
    due: Tyiyn,
    pay: Signed,
    end: Signed,
  }),
  /** План одного месяца: можно ли менять, отметка версии и план прошлого месяца. */
  edit: z
    .object({
      month: Month,
      stamp: z.string(),
      previous: z.array(z.object({ categoryId: Uuid, amount: Tyiyn })),
    })
    .nullable(),
});
export type MgmtPlanReport = z.infer<typeof MgmtPlanReport>;
export const MgmtPlanSave = z
  .strictObject({
    month: Month,
    stamp: z.string().max(80),
    rows: z.array(z.strictObject({ categoryId: Uuid, amount: Limited })).max(500),
  })
  .refine(
    (v) => new Set(v.rows.map((r) => r.categoryId)).size === v.rows.length,
    'Статья указана дважды',
  );
export type MgmtPlanSave = z.input<typeof MgmtPlanSave>;

/** Записи, из которых сложилась цифра: строка отчёта и месяцы. */
export const MgmtEntriesQuery = z
  .object({
    report: z.enum(['profit', 'cash']),
    side: z.enum(['in', 'out']).optional(),
    /** Строка отчёта; нет — всё «Движение денег» за эти дни. */
    key: z.string().min(1).max(60).optional(),
    year: Year,
    month: MonthOfYear.optional(),
    /** «Движение денег»: один день, день недели (понедельник — 0) или один счёт. */
    date: IsoDate.optional(),
    weekday: z.coerce.number().int().min(0).max(6).optional(),
    account: AccountKey.optional(),
  })
  .refine((q) => q.report === 'cash' || (q.side && q.key), 'Не указана строка отчёта')
  // Без строки ответ — все операции: только за один месяц.
  .refine((q) => q.key || q.month, 'Не указан месяц')
  .refine((q) => q.key !== 'tr' || q.side, 'Не указана сторона перевода');
export type MgmtEntriesQuery = z.infer<typeof MgmtEntriesQuery>;
export const MgmtTableExportQuery = z
  .object({
    report: z.enum(['profit', 'cash', 'cash_days', 'state', 'balance', 'plan']),
    year: Year,
    month: MonthOfYear.optional(),
  })
  .refine((q) => q.report !== 'cash_days' || q.month, 'Не указан месяц');
