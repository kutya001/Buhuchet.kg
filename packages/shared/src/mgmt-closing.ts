import {
  CLOSING_CONDITIONS,
  CLOSING_STATES,
  CLOSING_TOTALS,
  FILL_STATUSES,
  FIRM_REASON_MAX,
  MONTH_CLOSING_EVENT_KINDS,
  MONTH_CLOSING_STATUSES,
  MONTH_SECTIONS,
  REPORT_STATUSES,
  TASK_STATUSES,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Uuid } from './common';
import { listPageSchema } from './list';
import { FirmOp } from './mgmt-money';

/* Схемы API «Учёта»: закрытие месяца и запрет правок (поток 3; правила v229 Н1–Н10, О1–О5). Деньги — тыйыны. */

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const Signed = z.number().int();
const Count = z.number().int().nonnegative();
const Section = z.enum(MONTH_SECTIONS);

export const ClosingIdParam = z.object({ id: Uuid });

/** Условие закрытия: числа, дата и названия — для текста из словаря. */
export const ClosingCondition = z.object({
  key: z.enum(CLOSING_CONDITIONS),
  ok: z.boolean(),
  warning: z.boolean(),
  n: Count.optional(),
  n2: Count.optional(),
  month: Month.optional(),
  date: IsoDate.optional(),
  sheet: z.enum(['none', 'draft', 'fix', 'ok']).optional(),
  names: z.array(z.string()).optional(),
  account: z.string().optional(),
});
export type ClosingCondition = z.infer<typeof ClosingCondition>;

const Progress = z.object({ done: Count, total: Count, ready: z.boolean() });

/** Цифры месяца: итог один для всех, строки за ним — по правам. */
export const ClosingFigures = z.object({
  inc: Signed,
  exp: Signed,
  net: Signed,
  in: Signed,
  out: Signed,
  b0: Signed,
  b1: Signed,
  /** Деньги клиентов: только с «Просматривать финансовые операции» и «Учётом оплаты налогов». */
  clIn: Signed.nullable(),
  clPay: Signed.nullable(),
  reportsDone: Count,
  reportsOpen: Count,
  reportsWaiting: Count,
  reportsNotRequired: Count,
  tasksDone: Count,
  tasksLeft: Count,
  kpiFilled: Count,
  kpiNeed: Count,
  contractors: Count,
  contractorsNew: Count,
});
export type ClosingFigures = z.infer<typeof ClosingFigures>;

/** Документ в списке. */
export const ClosingRow = z.object({
  id: Uuid,
  number: z.number().int().positive(),
  month: Month,
  state: z.enum(CLOSING_STATES),
  status: z.enum(MONTH_CLOSING_STATUSES),
  version: RecordVersion,
  /** Цифры изменились после закрытия. */
  drift: z.boolean(),
  progress: Progress,
  figures: ClosingFigures,
  open: z.array(Section),
  closedOn: IsoDate.nullable(),
  closedBy: z.string().nullable(),
  moved: Count,
  reason: z.string(),
  events: Count,
  /** Закрытый месяц позже этого: целиком сначала открывают его. */
  later: Month.nullable(),
});
export type ClosingRow = z.infer<typeof ClosingRow>;
export const ClosingList = listPageSchema(ClosingRow);
export type ClosingList = z.infer<typeof ClosingList>;

/**
 * Закрытые месяцы для экранов отчётов, задач и показателей: кнопка неактивна с причиной заранее. Видит каждый
 * сотрудник, цифр здесь нет: то же самое говорит отказ при сохранении.
 */
export const MgmtClosedMonths = z.object({
  months: z.array(z.object({ month: Month, open: z.array(Section) })),
});
export type MgmtClosedMonths = z.infer<typeof MgmtClosedMonths>;

/** Плашки и строка «Закрыть декабрь: готово 3 из 7» («Главное»). */
export const ClosingSummary = z.object({
  /** Месяц, который закрывают сейчас, и его документ, если уже есть. */
  month: Month,
  closingId: Uuid.nullable(),
  conditions: z.array(ClosingCondition),
  progress: Progress,
  closed: Count,
  lastClosed: Month.nullable(),
  net: Signed,
  reports: Count,
});
export type ClosingSummary = z.infer<typeof ClosingSummary>;

const Broken = z.object({ section: Section, condition: ClosingCondition });
export const ClosingDiff = z.object({ key: z.enum(CLOSING_TOTALS), from: Signed, to: Signed });
export type ClosingDiff = z.infer<typeof ClosingDiff>;

/** Документ закрытия. */
export const ClosingCard = ClosingRow.extend({
  closedAt: z.iso.datetime().nullable(),
  conditions: z.array(ClosingCondition),
  /** Что перестало быть законченным после открытия доступа. */
  broken: z.array(Broken),
  diff: z.array(ClosingDiff),
  /** Разделы закрытого месяца, которые бывают у этой организации. */
  access: z.array(
    z.object({
      section: Section,
      open: z.object({ by: z.string(), at: z.iso.datetime(), reason: z.string() }).nullable(),
    }),
  ),
  /** Строки, которые есть в разделах: для чисел у вкладок. */
  counts: z.object({ ops: Count, reports: Count, tasks: Count, contractors: Count }),
  /** Прибыль без зарплаты: ведомость месяца ещё не утверждена. */
  payMissing: z.boolean(),
  can: z.object({
    /** «Закрывать период». */
    close: z.boolean(),
    /** Владелец. */
    open: z.boolean(),
    edit: z.boolean(),
    pay: z.boolean(),
    /** Деньги клиентов. */
    clients: z.boolean(),
    tasks: z.boolean(),
    kpi: z.boolean(),
  }),
});
export type ClosingCard = z.infer<typeof ClosingCard>;

/** Разделы документа со строками («Итоги» — в самом документе). */
export const CLOSING_TABS = ['exp', 'ops', 'rep', 'task', 'kpi', 'cp'] as const;
export const ClosingTabParam = z.object({ id: Uuid, tab: z.enum(CLOSING_TABS) });
export const ClosingTabQuery = z.object({
  /** «Показать все». */
  all: z.enum(['0', '1']).default('0'),
});
const rowsOf = <S extends z.ZodType>(row: S) =>
  z.object({ rows: z.array(row), visible: Count, hidden: Count });

export const ClosingReport = z.object({
  id: Uuid,
  contractorId: Uuid,
  contractor: z.string(),
  title: z.string(),
  period: z.string(),
  dueDate: IsoDate,
  status: z.enum(REPORT_STATUSES),
  waiting: z.boolean(),
  responsible: z.string().nullable(),
});
export const ClosingTask = z.object({
  id: Uuid,
  title: z.string(),
  contractor: z.string().nullable(),
  executor: z.string(),
  dueDate: IsoDate,
  status: z.enum(TASK_STATUSES),
});
const Line = z.object({
  id: z.string(),
  name: z.string(),
  sum: Signed,
  /** Записи, из которых сложилась сумма; зарплата — одной строкой, без имён. */
  rows: z.array(z.object({ title: z.string(), date: IsoDate.nullable(), sum: Signed })),
});

export const ClosingTab = z.discriminatedUnion('tab', [
  z.object({
    tab: z.literal('exp'),
    expenses: z.array(Line),
    income: z.array(Line),
    expense: Signed,
    earned: Signed,
  }),
  z.object({ tab: z.literal('ops'), ops: rowsOf(FirmOp), in: Signed, out: Signed }),
  z.object({
    tab: z.literal('rep'),
    left: rowsOf(ClosingReport),
    done: rowsOf(ClosingReport),
    submitted: Count,
    notRequired: Count,
  }),
  z.object({
    tab: z.literal('task'),
    left: rowsOf(ClosingTask),
    done: rowsOf(ClosingTask),
    off: rowsOf(ClosingTask),
    moved: z.array(
      z.object({ id: Uuid, title: z.string(), from: IsoDate.nullable(), to: IsoDate.nullable() }),
    ),
  }),
  z.object({
    tab: z.literal('kpi'),
    kpi: rowsOf(
      z.object({
        contractorId: Uuid,
        name: z.string(),
        status: z.enum(FILL_STATUSES),
        responsible: z.string().nullable(),
      }),
    ),
    filled: Count,
    need: Count,
  }),
  z.object({
    tab: z.literal('cp'),
    contractors: rowsOf(
      z.object({
        id: Uuid,
        name: z.string(),
        isNew: z.boolean(),
        responsible: z.string().nullable(),
        reportsDone: Count,
        reportsTotal: Count,
        accrued: Signed,
        paid: Signed,
      }),
    ),
    fresh: Count,
    gone: z.array(z.string()),
  }),
]);
export type ClosingTab = z.infer<typeof ClosingTab>;
export type ClosingTabId = (typeof CLOSING_TABS)[number];

/** «История документа». */
export const ClosingHistory = z.object({
  month: Month,
  items: z.array(
    z.object({
      id: z.string(),
      at: z.iso.datetime(),
      kind: z.enum(['created', ...MONTH_CLOSING_EVENT_KINDS]),
      by: z.string().nullable(),
      section: Section.nullable(),
      reason: z.string(),
      diff: z.array(ClosingDiff),
    }),
  ),
});
export type ClosingHistory = z.infer<typeof ClosingHistory>;

/* ───────────── Действия ───────────── */

const Reason = z.string().trim().min(1, 'Укажите причину').max(FIRM_REASON_MAX);

export const ClosingCreated = z.object({ id: Uuid, month: Month, created: z.boolean() });
export type ClosingCreated = z.infer<typeof ClosingCreated>;
export const ClosingVersionRequest = z.strictObject({ version: RecordVersion });
export const ClosingReopenRequest = z.strictObject({ version: RecordVersion, reason: Reason });
export const ClosingAccessRequest = z
  .strictObject({
    version: RecordVersion,
    section: Section,
    open: z.boolean(),
    /** Обязательна, когда доступ открывают. */
    reason: z.string().trim().max(FIRM_REASON_MAX).default(''),
  })
  .refine((v) => !v.open || v.reason !== '', { message: 'Укажите причину', path: ['reason'] });
export type ClosingAccessRequest = z.infer<typeof ClosingAccessRequest>;

/** Окно «Перенести задачи». */
export const ClosingMoveForm = z.object({
  month: Month,
  min: IsoDate,
  by: IsoDate,
  tasks: z.array(
    z.object({
      id: Uuid,
      title: z.string(),
      executor: z.string(),
      dueDate: IsoDate,
      /** Уже сделана, ждёт подтверждения: заранее не отмечается. */
      pending: z.boolean(),
    }),
  ),
});
export type ClosingMoveForm = z.infer<typeof ClosingMoveForm>;
export const ClosingMoveRequest = z.strictObject({
  to: IsoDate,
  ids: z.array(Uuid).min(1).max(2000),
});
export type ClosingMoveRequest = z.infer<typeof ClosingMoveRequest>;
export const ClosingMoved = z.object({ moved: Count });
