import {
  FIRM_NAME_MAX,
  FIRM_NOTE_MAX,
  FIRM_REASON_MAX,
  FIRM_REQUISITES_MAX,
  MONEY_AMOUNT_MAX,
  PAY_ABSENCE_KINDS,
  PAY_METHODS,
  PAY_OUT_KINDS,
  PAY_TAX_KINDS,
  PAY_WITHHOLDING_REASONS,
  PAY_WORK_KINDS,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Tyiyn, Uuid } from './common';
import { ListQueryParams, ListValuesQuery, ListExportParams, listPageSchema } from './list';

/*
 * Схемы API «Учёта»: зарплата фирмы — условия, документы начисления, ведомости, табель, расчётный листок (ТЗ
 * «Доработки 01.01.2027», П5–П11, К3–К7; прототип modules/mgmt-pay.js, mgmt-doc.js, mgmt-outs.js, mgmt-time.js,
 * mgmt-card.js). Деньги — тыйыны, месяц — `ГГГГ-ММ`. Чужие суммы — только с «Видеть зарплату всех».
 */

const noNul = (s: string) => !s.includes('\u0000');
const Text = (max: number) => z.string().trim().max(max).refine(noNul);
export const PayMonth = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
const Amount = Tyiyn.refine((n) => n >= 0 && n <= MONEY_AMOUNT_MAX);
const Reason = Text(FIRM_REASON_MAX);
const Versioned = z.object({ version: RecordVersion });

const PayKindCode = z.enum(PAY_WORK_KINDS);
const PayOutKindCode = z.enum(PAY_OUT_KINDS);
const PayMethodCode = z.enum(PAY_METHODS);
const AbsenceKindCode = z.enum(PAY_ABSENCE_KINDS);
const WithholdReason = z.enum(PAY_WITHHOLDING_REASONS);
export const PayStageCode = z.enum(['none', 'draft', 'fixing', 'approved', 'partial', 'paid']);

/* ── Таблицы ── */

export const PayGridParam = z.object({
  grid: z.enum(['docs', 'docp', 'pls', 'outs', 'time', 'timep', 'ppl']),
});
const Period = { from: PayMonth.optional(), to: PayMonth.optional() };
export const PayGridQuery = ListQueryParams.extend(Period);
export const PayGridValuesQuery = ListValuesQuery.extend(Period);
export const PayGridExportQuery = ListExportParams.extend(Period);
const Cell = z.union([z.string(), z.number(), z.null()]);
export const PayGridRow = z.object({
  id: z.string(),
  cells: z.record(z.string(), Cell),
  meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
export type PayGridRow = z.infer<typeof PayGridRow>;
export const PayGridPage = listPageSchema(PayGridRow).extend({
  plates: z.record(z.string(), z.number()),
  missing: z.array(PayMonth),
});
export type PayGridPage = z.infer<typeof PayGridPage>;

/* ── Общее для экрана ── */

const Rates = z.object({
  emp: z.number(),
  firm: z.number(),
  cap: Tyiyn.nullable(),
  avgWage: z.number(),
});
const MethodSetting = z.object({ on: z.boolean(), v: z.number() });
export const PayOptions = z.object({
  start: IsoDate,
  today: IsoDate,
  payDay: z.number().int(),
  methods: z.object({
    salary: MethodSetting,
    fee: MethodSetting,
    cp: MethodSetting,
    rep: MethodSetting,
    prem: z.object({ on: z.boolean() }),
  }),
  months: z.array(z.object({ month: PayMonth, open: z.boolean(), shut: z.boolean() })),
  workMonth: PayMonth,
  people: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      short: z.string(),
      kind: PayKindCode,
      dismissed: z.boolean(),
      away: z.object({ from: IsoDate, to: IsoDate }).nullable(),
    }),
  ),
  lastApproved: PayMonth.nullable(),
  missing: z.array(z.object({ id: Uuid, short: z.string() })),
  freeMonths: z.array(PayMonth),
  legalEntity: z.boolean(),
  askYear: z.boolean(),
  rates: Rates,
  can: z.object({ run: z.boolean(), export: z.boolean(), staff: z.boolean() }),
});
export type PayOptions = z.infer<typeof PayOptions>;

const Line = z.object({ k: z.string(), title: z.string(), how: z.string(), sum: Tyiyn });
export const PayRowView = z.object({
  personId: Uuid,
  name: z.string(),
  kind: PayKindCode,
  lines: z.array(Line),
  gross: Tyiyn,
  soc: Tyiyn,
  tax: Tyiyn,
  net: Tyiyn,
  advance: Tyiyn,
  due: Tyiyn,
  paid: Tyiyn,
  /** Удержано лишнее прошлых месяцев: входит в `advance`, в `paid` — нет. */
  withheld: Tyiyn,
  left: Tyiyn,
  over: Tyiyn,
  firm: Tyiyn,
  top: Tyiyn,
  cost: Tyiyn,
  noContract: z.boolean(),
});
export type PayRowView = z.infer<typeof PayRowView>;

const Refusal = z.object({ code: z.string(), text: z.string() });
export const PayMonthQuery = z.object({ month: PayMonth });
export const PayOverview = z.object({
  month: PayMonth,
  stage: PayStageCode,
  sheetId: Uuid.nullable(),
  refusal: Refusal.nullable(),
  rows: z.array(PayRowView),
  taxLeft: Tyiyn,
  older: z.array(z.object({ month: PayMonth, left: Tyiyn })),
});
export type PayOverview = z.infer<typeof PayOverview>;

export const PayPersonMonthQuery = z.object({ personId: Uuid, month: PayMonth });
/** `fix=1` — строки незаконченного исправления: так открывает сам документ. */
export const PayHowQuery = PayPersonMonthQuery.extend({ fix: z.literal('1').optional() });
export const PayHow = z.object({
  personId: Uuid,
  name: z.string(),
  post: z.string(),
  kind: PayKindCode,
  month: PayMonth,
  stage: PayStageCode,
  lines: z.array(Line),
  gross: Tyiyn,
  sick: Tyiyn,
  soc: Tyiyn,
  tax: Tyiyn,
  net: Tyiyn,
  deduction: Tyiyn,
  employeePercent: z.number(),
  cap: Tyiyn.nullable(),
  payouts: z.array(z.object({ id: Uuid, kind: PayOutKindCode, date: IsoDate, sum: Tyiyn })),
  withheld: z.array(z.object({ id: Uuid, from: PayMonth, reason: WithholdReason, sum: Tyiyn })),
  canCancelWithheld: z.boolean(),
  over: Tyiyn,
  left: Tyiyn,
  bonuses: z.array(z.object({ date: IsoDate, note: z.string(), sum: Tyiyn })),
  year: z.object({ gross: Tyiyn, soc: Tyiyn, tax: Tyiyn }).nullable(),
  noContract: z.boolean(),
  /** Сколько стоит фирме; в листке сотрудника — null. */
  firm: z
    .object({
      percent: z.number(),
      sum: Tyiyn,
      top: Tyiyn,
      cost: Tyiyn,
      average: Tyiyn.nullable(),
      topFrom: z.object({ average: Tyiyn, base: Tyiyn, before: Tyiyn }).nullable(),
    })
    .nullable(),
});
export type PayHow = z.infer<typeof PayHow>;
export const PayGross = z.object({ gross: Tyiyn });

/* ── Документ начисления ── */

export const PaySheetCreate = z.object({ month: PayMonth.optional() });
export const PayCreated = z.object({ id: Uuid });
export const PaySaved = z.object({ ok: z.literal(true) });
const SheetConfig = z.object({
  off: z.array(Uuid).max(1000),
  met: z.record(Uuid, z.array(PayMethodCode).max(PAY_METHODS.length)),
});
export const PaySheetUpdate = Versioned.extend({
  month: PayMonth.optional(),
  accruedOn: IsoDate.optional(),
  config: SheetConfig.optional(),
});
export const PaySheetApprove = Versioned.extend({ print: z.string().min(1).max(200_000) });
export const PayFixStart = Versioned.extend({ reason: Reason });
export const PayVersion = Versioned;
export const PaySheetView = z.object({
  id: Uuid,
  no: z.number().int(),
  month: PayMonth,
  stage: PayStageCode,
  open: z.boolean(),
  version: RecordVersion,
  accruedOn: IsoDate,
  approvedOn: IsoDate.nullable(),
  print: z.string(),
  stale: z.boolean(),
  shut: z.boolean(),
  hasOuts: z.boolean(),
  months: z.array(PayMonth),
  config: z.object({
    off: z.array(z.string()),
    met: z.record(z.string(), z.array(PayMethodCode)),
  }),
  people: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      short: z.string(),
      methods: z.array(PayMethodCode),
    }),
  ),
  fix: z
    .object({
      reason: z.string(),
      netWas: Tyiyn,
      netNow: Tyiyn,
      changes: z.array(
        z.object({
          personId: Uuid,
          name: z.string(),
          was: Tyiyn,
          now: Tyiyn,
          paid: Tyiyn,
          more: Tyiyn,
        }),
      ),
    })
    .nullable(),
  rows: z.array(PayRowView),
  unpaid: z.array(z.object({ contractor: z.string(), person: z.string(), left: Tyiyn })),
  taxNumbers: z.object({
    people: z.number().int(),
    taxed: Tyiyn,
    sick: Tyiyn,
    soc: Tyiyn,
    firm: Tyiyn,
    tax: Tyiyn,
    top: Tyiyn,
  }),
});
export type PaySheetView = z.infer<typeof PaySheetView>;

/* ── Ведомость и выплаты ── */

export const PayListCreate = z.object({
  kind: PayOutKindCode.optional(),
  month: PayMonth.optional(),
});
const Account = z.string().min(1).max(60);
const ListRow = z.object({ personId: Uuid, amount: Amount, off: z.boolean() });
export const PayListUpdate = Versioned.extend({
  kind: PayOutKindCode.optional(),
  month: PayMonth.optional(),
  percent: z.number().optional(),
  account: Account.optional(),
  paidOn: IsoDate.optional(),
  rows: z.array(ListRow).max(1000).optional(),
});
export const PayListPay = Versioned.extend({
  account: Account,
  paidOn: IsoDate,
  rows: z
    .array(z.object({ personId: Uuid, amount: Amount }))
    .min(1)
    .max(1000),
  requestKey: Uuid,
});
export const PayListView = z.object({
  id: Uuid,
  no: z.number().int(),
  month: PayMonth,
  kind: PayOutKindCode,
  status: z.enum(['draft', 'partial', 'paid']),
  version: RecordVersion,
  account: z.string(),
  paidOn: IsoDate,
  percent: z.number().nullable(),
  hasOuts: z.boolean(),
  months: z.array(PayMonth),
  accounts: z.array(z.object({ key: z.string(), label: z.string() })),
  rows: z.array(
    z.object({
      personId: Uuid,
      name: z.string(),
      requisites: z.string(),
      amount: Tyiyn,
      off: z.boolean(),
      left: Tyiyn,
      salary: Tyiyn.nullable(),
      out: z.object({ id: Uuid, date: IsoDate, account: z.string(), sum: Tyiyn }).nullable(),
    }),
  ),
  pool: z.array(z.object({ personId: Uuid, name: z.string(), amount: Tyiyn })),
  approved: z.boolean(),
});
export type PayListView = z.infer<typeof PayListView>;
export const PayOutView = z.object({
  id: Uuid,
  name: z.string(),
  kind: PayOutKindCode,
  month: PayMonth,
  date: IsoDate,
  sum: Tyiyn,
  account: z.string(),
  list: z.object({ id: Uuid, no: z.number().int() }).nullable(),
  shut: z.boolean(),
});
export type PayOutView = z.infer<typeof PayOutView>;
export const PayReason = z.object({ reason: Reason });

/* ── Налог и взносы, удержание ── */

export const PayTaxes = z.object({
  items: z.array(
    z.object({
      kind: z.enum(PAY_TAX_KINDS),
      month: PayMonth,
      sum: Tyiyn,
      left: Tyiyn,
      due: IsoDate,
    }),
  ),
  accounts: z.array(z.object({ key: z.string(), label: z.string() })),
});
export type PayTaxes = z.infer<typeof PayTaxes>;
export const PayTaxPay = z.object({
  month: PayMonth,
  kind: z.enum(PAY_TAX_KINDS),
  amount: Amount,
  paidOn: IsoDate,
  account: Account,
  note: Text(FIRM_NOTE_MAX).default(''),
  requestKey: Uuid,
});
export const PayWithholdView = z.object({
  personId: Uuid,
  name: z.string(),
  from: PayMonth,
  over: Tyiyn,
  lastPaidOn: IsoDate,
  months: z.array(z.object({ month: PayMonth, max: Tyiyn })),
  done: z.array(z.object({ id: Uuid, month: PayMonth, reason: WithholdReason, sum: Tyiyn })),
});
export type PayWithholdView = z.infer<typeof PayWithholdView>;
export const PayWithhold = z.object({
  personId: Uuid,
  overpaidMonth: PayMonth,
  month: PayMonth,
  reason: WithholdReason,
  amount: Amount,
  paidOn: IsoDate.nullable(),
  agreed: z.boolean(),
  requestKey: Uuid,
});

/* ── Люди ── */

const TermMethods = z.object({
  salary: z.object({ v: z.number(), net: z.boolean().optional() }).optional(),
  fee: z.object({ v: z.number() }).optional(),
  cp: z.object({ v: z.number() }).optional(),
  rep: z.object({ v: z.number(), by: z.record(z.string(), z.number()).optional() }).optional(),
  prem: z.object({}).optional(),
});
export const PayTermsSave = z.object({
  kind: PayKindCode,
  post: Text(FIRM_NAME_MAX),
  hired: IsoDate,
  from: IsoDate.nullable(),
  rate: z.number(),
  extraDeduction: Amount,
  noAvg: z.boolean(),
  /** Деньги — целые тыйыны, процент — число: предел суммы проверяется у каждого способа. */
  methods: z.object({
    salary: z.object({ v: Amount, net: z.boolean().optional() }).optional(),
    fee: z.object({ v: z.number().max(1_000_000) }).optional(),
    cp: z.object({ v: Amount }).optional(),
    rep: z.object({ v: Amount }).optional(),
  }),
  trialUntil: IsoDate.nullable(),
  contractNumber: Text(60),
  contractDate: IsoDate.nullable(),
  hire: z.boolean(),
  seen: z.string().max(200).nullable(),
});
export const PayTermsSaved = z.object({ id: Uuid, from: IsoDate });
export const PayInternExtend = z.object({ until: IsoDate, seen: z.string().max(200).nullable() });
export const PayDismiss = z.object({
  date: IsoDate,
  days: z.number().min(0).max(366),
  seen: z.string().max(200).nullable(),
});
export const PayOpeningSave = z.union([
  z.object({
    version: RecordVersion.nullable(),
    vacationLeft: z.number().min(0).max(999),
    averageEarnings: Amount,
  }),
  z.object({
    version: RecordVersion.nullable(),
    ytdGross: Amount,
    ytdSocial: Amount,
    ytdTax: Amount,
  }),
]);
export const PayWorkerSave = z.object({
  name: Text(FIRM_NAME_MAX),
  requisites: Text(FIRM_REQUISITES_MAX),
});
export const PayWorkerUpdate = PayWorkerSave.extend({ version: RecordVersion });
export const PayPersonQuery = z.object({ on: IsoDate.optional() });
export const PayPersonView = z.object({
  id: Uuid,
  name: z.string(),
  login: z.boolean(),
  active: z.boolean(),
  owner: z.boolean(),
  requisites: z.string(),
  version: RecordVersion.nullable(),
  stamp: z.string().nullable(),
  term: z
    .object({
      id: Uuid,
      from: IsoDate,
      kind: PayKindCode,
      post: z.string(),
      hired: IsoDate,
      rate: z.number(),
      extraDeduction: Tyiyn,
      noAvg: z.boolean(),
      methods: TermMethods,
      trialUntil: IsoDate.nullable(),
      contractNumber: z.string(),
      contractDate: IsoDate.nullable(),
    })
    .nullable(),
  terms: z.array(
    z.object({
      id: Uuid,
      from: IsoDate,
      kind: PayKindCode,
      author: z.string().nullable(),
      text: z.string(),
    }),
  ),
  dismissal: z.object({ date: IsoDate }).nullable(),
  opening: z
    .object({
      ytdGross: Tyiyn,
      ytdSocial: Tyiyn,
      ytdTax: Tyiyn,
      vacationLeft: z.number().nullable(),
      averageEarnings: Tyiyn.nullable(),
      version: RecordVersion,
    })
    .nullable(),
  vacation: z
    .object({ left: z.number(), perDay: Tyiyn, how: z.string(), estimated: z.boolean() })
    .nullable(),
  rates: Rates,
  mine: z.object({ feeCharge: Tyiyn, contractors: z.number().int() }),
  from: PayMonth,
  months: z.array(
    z.object({ month: PayMonth, gross: Tyiyn, net: Tyiyn, paid: Tyiyn, left: Tyiyn }),
  ),
  premiums: z.array(
    z.object({
      id: Uuid,
      month: PayMonth,
      sum: Tyiyn,
      reason: z.string(),
      monthly: z.boolean(),
      correction: z.boolean(),
      shut: z.boolean(),
    }),
  ),
  absences: z.array(
    z.object({
      id: Uuid,
      kind: AbsenceKindCode,
      from: IsoDate,
      to: IsoDate,
      sum: Tyiyn.nullable(),
      version: RecordVersion,
      shut: z.boolean(),
    }),
  ),
});
export type PayPersonView = z.infer<typeof PayPersonView>;

export const PayPremiumCreate = z.object({
  kind: z.enum(['premium', 'correction']),
  personId: Uuid,
  month: PayMonth,
  way: z.enum(['+', '-', '=']),
  amount: Amount,
  reason: Reason,
  everyMonth: z.boolean().default(false),
  requestKey: Uuid,
});
export const PayAbsenceCreate = z.object({
  personId: Uuid,
  kind: AbsenceKindCode,
  from: IsoDate,
  to: IsoDate,
  sickAmount: Amount.nullable(),
});
export const PaySickSave = z.object({
  items: z
    .array(z.object({ id: Uuid, amount: Amount, version: RecordVersion }))
    .min(1)
    .max(500),
});
export const PayDaySave = z.object({ payDay: z.number().int() });

/* ── Табель ── */

export const PayMonthParam = z.object({ month: PayMonth });
export const PayTimesheetView = z.object({
  month: PayMonth,
  state: z.enum(['open', 'approved', 'closed']),
  sheetId: Uuid.nullable(),
  sheetVersion: RecordVersion.nullable(),
  days: z.array(z.object({ date: IsoDate, working: z.boolean() })),
  rows: z.array(
    z.object({
      personId: Uuid,
      name: z.string(),
      short: z.string(),
      norm: z.number(),
      cells: z.array(
        z.object({
          kind: z.enum(['none', 'absence', 'edited', 'work', 'off']),
          hours: z.number(),
          absence: AbsenceKindCode.optional(),
        }),
      ),
      days: z.number(),
      hours: z.number(),
    }),
  ),
  sick: z.array(
    z.object({ id: Uuid, name: z.string(), from: IsoDate, to: IsoDate, version: RecordVersion }),
  ),
});
export type PayTimesheetView = z.infer<typeof PayTimesheetView>;
export const PayTimesheetSave = z.object({
  marks: z
    .array(
      z.object({
        personId: Uuid,
        day: IsoDate,
        mark: z.union([z.number().min(0).max(24), AbsenceKindCode, z.null()]),
      }),
    )
    .min(1)
    .max(5_000),
});

/* ── Отчёты и листок ── */

export const PayPeriodQuery = z.object({ from: PayMonth, to: PayMonth });
export const PayPersonPeriodQuery = PayPeriodQuery.extend({ personId: Uuid });
const Turn = {
  before: Tyiyn,
  gross: Tyiyn,
  held: Tyiyn,
  paid: Tyiyn,
  after: Tyiyn,
  cost: Tyiyn,
  has: z.boolean(),
};
const Named = z.object({ id: Uuid, name: z.string() });
export const PaySummaryReport = z.object({
  people: z.array(Named),
  rows: z.array(z.object({ personId: Uuid, name: z.string(), ...Turn })),
  total: z.object(Turn),
  missing: z.array(PayMonth),
  year: z.array(z.object({ month: PayMonth, ...Turn })),
});
export type PaySummaryReport = z.infer<typeof PaySummaryReport>;
export const PayPersonReport = z.object({
  people: z.array(Named),
  personId: Uuid,
  name: z.string(),
  months: z.array(
    z.object({
      month: PayMonth,
      lines: z.array(z.object({ title: z.string(), sum: Tyiyn })),
      ...Turn,
    }),
  ),
  total: Tyiyn,
  average: Tyiyn,
  paid: Tyiyn,
  balance: Tyiyn,
});
export type PayPersonReport = z.infer<typeof PayPersonReport>;
export const PaySlips = z.object({
  items: z.array(z.object({ month: PayMonth, net: Tyiyn, left: Tyiyn })),
});
export type PaySlips = z.infer<typeof PaySlips>;
/** Единственный получатель зарплаты или стажёрских; имя — только тому, кто видит зарплату всех. */
export const PaySoloView = z.object({
  items: z.array(z.object({ kind: z.enum(['pay', 'st']), name: z.string().nullable() })),
});
export type PaySoloView = z.infer<typeof PaySoloView>;

/* ── История ── */

export const PayHistoryParam = z.object({
  entity: z.enum(['pay_sheet', 'pay_list', 'pay_terms']),
  id: Uuid,
});
export const PayHistoryItems = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      at: z.iso.datetime(),
      who: z.string().nullable(),
      text: z.string(),
    }),
  ),
});
export type PayHistoryItems = z.infer<typeof PayHistoryItems>;
