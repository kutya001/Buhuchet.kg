import {
  ASSIGNMENT_DUE_DAYS,
  MONEY_HOLDER_KINDS,
  MONTH_PAY_REFUSALS,
  MONTH_PAY_SEND_REFUSALS,
  PAYMENT_STATUSES,
  PAST_REPORTS_STEP,
  REPORT_ACTS,
  REPORT_LINE_KINDS,
  REPORT_PERIODS,
  REPORT_ROW_PERIODS,
  REPORT_STATUSES,
  SERVICE_STATUSES,
  TERM_DAYS_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { CHANGE_VIA, IsoDate, RecordAudit, RecordVersion, Tyiyn, Uuid } from './common';
import { AiLineRef } from './ai-proposals';
import { CalSliceParams } from './calendar-slice';
import { SocfundBrief } from './contractors';
import { listPageSchema } from './list';
import { MoneyAccountId, ReportFunds } from './money';
import { StatusHistoryEntry, StatusRollback } from './status';

/*
 * Модуль «Отчеты для сдачи» (задача 2.06): назначения отчётов контрагентам, разовый отчёт, «Изменить
 * срок», уточнённый отчёт, список и карточка отчёта; сдача, подтверждение, откат и сумма — задача 2.14.
 * Экраны — задачи 2.11, 2.13–2.15.
 */

/** Без нулевого символа: PostgreSQL его в тексте не принимает. */
const noNul = (s: string) => !s.includes('\u0000');
const Code = z.string().trim().min(1).max(60).refine(noNul);
const Text = (max: number) => z.string().trim().max(max).refine(noNul);

/**
 * Дата ввода отчётов и назначений — с 2000 по 2100 год: без этого «с какого периода» в далёком прошлом
 * создало бы тысячи прошлых отчётов одним сохранением.
 */
const ReportDate = IsoDate.refine(
  (d) => d >= '2000-01-01' && d <= '2100-12-31',
  'Дата — с 2000 по 2100 год',
);

/** Первое число месяца: «с какого периода», «до какого», месяц разового отчёта. */
const Month = ReportDate.refine((d) => d.endsWith('-01'), 'Первое число месяца');

/** Месяц отчётов вкладки «По месяцам» — `YYYY-MM`, с 2000 по 2100 год. */
const ReportMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Месяц — в виде ГГГГ-ММ')
  .refine((m) => m >= '2000-01' && m <= '2100-12', 'Месяц — с 2000 по 2100 год');

/** Примечание назначения и комментарий к изменению срока. */
export const REPORT_NOTE_MAX = 500;

/** Строка «Ставок единого налога» в назначении: код ЕНС и номер варианта ставки (пусто — первый). */
export const AssignmentEnRate = z.strictObject({
  code: Code,
  variant: z.number().int().min(0).max(20).nullable(),
});

/** Поля назначения, которые меняет «Изменить» (все — необязательные). */
const assignmentFields = {
  untilMonth: Month.nullable(),
  /** Пусто — ответственный контрагента. */
  responsibleEmployeeId: Uuid.nullable(),
  rate: Text(60).min(1).nullable(),
  enRates: z.array(AssignmentEnRate).max(20),
  rateAdditions: z.array(Code).max(20),
  /** «Вариант срока»: до 10, 15, 20, 25-го числа, 31 — до последнего дня; пусто — как в каталоге. */
  dueDay: z
    .number()
    .int()
    .refine(
      (d) => (ASSIGNMENT_DUE_DAYS as readonly number[]).includes(d),
      'Нет такого варианта срока',
    )
    .nullable(),
  /** Своя периодичность; 'D' — «По сроку в днях» у видов с этим признаком (доработки 19.12.2026, П6). */
  ownPeriod: z.enum(REPORT_ROW_PERIODS).nullable(),
  ownDay: z.number().int().min(1).max(31).nullable(),
  ownMonth: z.number().int().min(0).max(12).nullable(),
  /** Срок в днях у периода 'D': 1–365. */
  ownDays: z.number().int().min(1).max(TERM_DAYS_MAX).nullable(),
  /** Повторяющаяся сумма, тыйыны. */
  fixedAmount: Tyiyn.min(0).nullable(),
  note: Text(REPORT_NOTE_MAX),
};

/**
 * Новое назначение (прототип assignDlg, asgDlg): `fromMonth` пусто — первый период, за который сегодня
 * должен быть отчёт; `markPast` — «Сразу отметить прошлые периоды сданными» (прошлые периоды создаются
 * в любом случае).
 */
export const AssignmentCreate = z.strictObject({
  contractorId: Uuid,
  reportTypeCode: Code,
  fromMonth: Month.nullable().default(null),
  untilMonth: assignmentFields.untilMonth.default(null),
  responsibleEmployeeId: assignmentFields.responsibleEmployeeId.default(null),
  rate: assignmentFields.rate.default(null),
  enRates: assignmentFields.enRates.default([]),
  rateAdditions: assignmentFields.rateAdditions.default([]),
  dueDay: assignmentFields.dueDay.default(null),
  ownPeriod: assignmentFields.ownPeriod.default(null),
  ownDay: assignmentFields.ownDay.default(null),
  ownMonth: assignmentFields.ownMonth.default(null),
  ownDays: assignmentFields.ownDays.default(null),
  fixedAmount: assignmentFields.fixedAmount.default(null),
  note: assignmentFields.note.default(''),
  markPast: z.boolean().default(true),
  /** «Действует с» первой строки «По сроку в днях»; пусто — сегодня (доработки 19.12.2026, П6). */
  termStart: IsoDate.nullable().default(null),
  /**
   * «Назначить» окна «С какого периода создавать отчёты?» сетки «Кто что сдаёт» (доработки 03.12.2026,
   * прототип v184 `mxAsgDlg`): `fromMonth` — один из прошлых периодов окна; прошлыми считаются все
   * периоды до текущего, только те, в которых контрагент обслуживался хоть месяц, `markPast` отмечает
   * сданными их все; в истории — число прошлых отчётов.
   */
  matrix: z.boolean().default(false),
});
export type AssignmentCreate = z.infer<typeof AssignmentCreate>;

/** «Изменить» назначение: только изменённые поля и версия. */
export const AssignmentUpdate = z.strictObject({
  fromMonth: Month.optional(),
  ...(Object.fromEntries(Object.entries(assignmentFields).map(([k, v]) => [k, v.optional()])) as {
    [K in keyof typeof assignmentFields]: z.ZodOptional<(typeof assignmentFields)[K]>;
  }),
  markPast: z.boolean().default(true),
  /** «Действует с» первой строки при переходе на «По сроку в днях»; пусто — сегодня (П6). */
  termStart: IsoDate.nullable().optional(),
  version: RecordVersion,
});
export type AssignmentUpdate = z.infer<typeof AssignmentUpdate>;

/**
 * Галочки «Что сделать с уже созданными отчётами» (ТЗ «Доработки 05.12.2026: снятие отчёта у контрагента»,
 * П1, П4; прототип v193 `pkDropBox`): убрать отчёты текущего и будущих периодов (по умолчанию — да) и
 * прошлых, которые не сданы и не оплачены (по умолчанию — нет).
 */
export const ReportDrop = z.strictObject({ cur: z.boolean(), past: z.boolean() });
export type ReportDrop = z.infer<typeof ReportDrop>;
export const REPORT_DROP_DEFAULT: ReportDrop = { cur: true, past: false };

const DropCount = z.number().int().nonnegative();

/**
 * Числа блока (прототип `pkDropCalc`): сколько отчётов убирается — текущего и будущих периодов (`cur`) и
 * прошлых (`past`), сколько остаётся «с движением» (`keepCur`, `keepPast`) и разбивка убираемых по видам.
 */
export const ReportDropCounts = z.object({
  cur: DropCount,
  past: DropCount,
  keepCur: DropCount,
  keepPast: DropCount,
  byType: z.array(z.object({ code: z.string(), cur: DropCount, past: DropCount })),
});
export type ReportDropCounts = z.infer<typeof ReportDropCounts>;

/** «Снять назначение»: с сегодняшнего дня; `drop` — галочки окна. */
export const AssignmentEnd = z.strictObject({
  version: RecordVersion,
  drop: ReportDrop.default(REPORT_DROP_DEFAULT),
});
export type AssignmentEnd = z.input<typeof AssignmentEnd>;

/** Что увидит пользователь до сохранения: «с какого периода» по умолчанию и прошлые периоды без отчётов. */
export const AssignmentPreviewRequest = z.strictObject({
  contractorId: Uuid,
  reportTypeCode: Code,
  fromMonth: Month.nullable().default(null),
  untilMonth: assignmentFields.untilMonth.default(null),
  dueDay: assignmentFields.dueDay.default(null),
  ownPeriod: assignmentFields.ownPeriod.default(null),
  ownDay: assignmentFields.ownDay.default(null),
  ownMonth: assignmentFields.ownMonth.default(null),
  ownDays: assignmentFields.ownDays.default(null),
});

/** Окно «С какого периода создавать отчёты?» сетки «Кто что сдаёт»: контрагент, вид и выбранный период. */
export const AssignmentPeriodsQuery = z.object({
  contractorId: Uuid,
  reportTypeCode: Code,
  /** Прошлый период, с которого создавать отчёты; пусто — с текущего. */
  fromMonth: Month.optional(),
});

const PeriodOption = z.object({ periodStart: IsoDate, label: z.string() });

/**
 * Что показывает окно (прототип v184 `mxAsgDlg`): текущий период, прошлые на выбор (от ближайшего назад),
 * срок отчёта за ближайший прошлый, начало обслуживания и отчёты, которые создаст «Назначить».
 */
export const AssignmentPeriods = z.object({
  current: PeriodOption,
  past: z.array(PeriodOption),
  /** Срок отчёта за ближайший прошлый период, если он ещё не прошёл; иначе пусто. */
  nearDue: IsoDate.nullable(),
  /** Дата начала обслуживания контрагента. */
  since: IsoDate,
  /** Отчёты, которые создаст «Назначить»: период, срок и просрочен ли он уже. */
  created: z.array(PeriodOption.extend({ due: IsoDate, late: z.boolean() })),
});
export type AssignmentPeriods = z.infer<typeof AssignmentPeriods>;

export const AssignmentPreview = z.object({
  defaultFrom: IsoDate,
  fromMonth: IsoDate,
  /** Закончившиеся периоды без отчётов: их создаст сохранение. */
  missing: z.array(z.object({ periodStart: IsoDate, label: z.string() })),
});
export type AssignmentPreview = z.infer<typeof AssignmentPreview>;

/** Назначение в карточке контрагента. */
export const Assignment = z.object({
  id: Uuid,
  contractorId: Uuid,
  reportTypeCode: z.string(),
  reportTypeName: z.string(),
  reportTypeShort: z.string(),
  fromMonth: IsoDate,
  untilMonth: IsoDate.nullable(),
  endedOn: IsoDate.nullable(),
  responsibleEmployeeId: Uuid.nullable(),
  responsible: z.object({ id: Uuid, shortName: z.string() }).nullable(),
  rate: z.string().nullable(),
  enRates: z.array(z.object({ code: z.string(), variant: z.number().int().nullable() })),
  rateAdditions: z.array(z.string()),
  rateText: z.string(),
  /** Подсказка с другим периодом «Ставок по датам» (Д1 п. 3): «ЕНС-12: с 01.01.2027 — 5 % (Бишкек и Ош)». */
  rateOther: z.string(),
  /** Орган, куда сдаётся вид. */
  authority: z.string(),
  /** Срок сдачи словами по действующему правилу: вид, статус контрагента, «Вариант срока». */
  dueText: z.string(),
  /** Статус контрагента, который задаёт срок (метка «по статусу»). */
  dueStatus: z.object({ code: z.string(), name: z.string() }).nullable(),
  /** Периодичность отчётов назначения; у вида с периодичностью в назначении — своя. */
  period: z.enum(REPORT_PERIODS),
  periodInAssignment: z.boolean(),
  oneOff: z.boolean(),
  act: z.enum(REPORT_ACTS),
  /** false — вид отключён в каталоге платформы (метка «Вид отключён»). */
  typeActive: z.boolean(),
  dueDay: z.number().int().nullable(),
  ownPeriod: z.enum(REPORT_ROW_PERIODS).nullable(),
  ownDay: z.number().int().nullable(),
  ownMonth: z.number().int().nullable(),
  /** Срок в днях у назначения «По сроку в днях» (доработки 19.12.2026, П6). */
  ownDays: z.number().int().nullable(),
  /** У вида можно выбрать «По сроку в днях» (патент, полис ИП). */
  perDays: z.boolean(),
  fixedAmount: Tyiyn.nullable(),
  note: z.string(),
  version: RecordVersion,
});
export type Assignment = z.infer<typeof Assignment>;

export const AssignmentList = z.object({ items: z.array(Assignment) });

/** Что сделало сохранение назначения с отчётами. */
export const AssignmentSaved = z.object({
  id: Uuid,
  version: RecordVersion,
  created: z.number().int().nonnegative(),
  past: z.number().int().nonnegative(),
  restored: z.number().int().nonnegative(),
  notRequired: z.number().int().nonnegative(),
  redue: z.number().int().nonnegative(),
});
export type AssignmentSaved = z.infer<typeof AssignmentSaved>;

/** Назначение снято: сколько отчётов удалено на самом деле (П8), из них за прошлые периоды. */
export const AssignmentEnded = z.object({
  id: Uuid,
  version: RecordVersion,
  deleted: z.number().int().nonnegative(),
  past: z.number().int().nonnegative(),
});

export const AssignmentIdParam = z.object({ id: Uuid });
export const ReportIdParam = z.object({ id: Uuid });

const Person = z.object({ id: Uuid, shortName: z.string() });

/** Строка списка отчётов (прототип repCols): тексты, как в столбцах экрана. */
export const ReportRow = z.object({
  id: Uuid,
  /**
   * `archived` — контрагент в архиве: «Принять» не показывается (прототип canRecv). `responsibleId` —
   * ответственный за контрагента: по нему область «Свои» «Финансовых операций» у быстрых кнопок и
   * ссылок на оплату (docs/deviations.md п. О-149).
   */
  contractor: z.object({
    id: Uuid,
    name: z.string(),
    inn: z.string(),
    archived: z.boolean(),
    responsibleId: Uuid.nullable(),
  }),
  taxOffice: z.string().nullable(),
  /** Место учёта дополнительного места: метка района у вида (доработки 11.12.2026, места учёта, П4). */
  place: z.object({ id: Uuid, area: z.string(), name: z.string() }).nullable().optional(),
  type: z.object({ code: z.string(), name: z.string(), shortName: z.string() }),
  act: z.enum(REPORT_ACTS),
  rate: z.string().nullable(),
  organ: z.string(),
  period: z.enum(REPORT_ROW_PERIODS),
  periodStart: IsoDate,
  /** Срок строки «По сроку в днях» (доработки 19.12.2026, П6); у календарных — пусто. */
  termDays: z.number().int().nullable().optional(),
  eventDate: IsoDate.nullable(),
  periodLabel: z.string(),
  periodFull: z.string(),
  revision: z.number().int().nonnegative(),
  dueDate: IsoDate,
  dueBase: IsoDate,
  dueManual: z.boolean(),
  /** Срок перенесён с нерабочего дня: название праздника, у выходного — пусто; без переноса — null. */
  dueHoliday: z.string().nullable(),
  days: z.number().int().nullable(),
  overdue: z.boolean(),
  status: z.enum(REPORT_STATUSES),
  submittedOn: IsoDate.nullable(),
  /** Когда и кто отметил «Сдан» (у отмеченных при назначении — пусто). */
  submittedAt: z.iso.datetime().nullable(),
  submittedBy: Person.nullable(),
  /** Сколько дней сдача ждёт подтверждения (подтверждённый и несданный — пусто). */
  waitDays: z.number().int().nullable(),
  /** Подтверждение сдачи: когда и кто (отметка на шаге «Сдан»). */
  confirmedAt: z.iso.datetime().nullable(),
  confirmedBy: Person.nullable(),
  /** Закрыт владельцем без проверки (версия 229): весь отчёт, «Сдан», «Оплачено»; у остальных полей нет. */
  closed: z.boolean().optional(),
  closedSubmit: z.boolean().optional(),
  closedPay: z.boolean().optional(),
  /** Последняя смена статуса: когда и кем (под шкалой в строке). */
  lastStatus: z.object({ at: z.iso.datetime(), by: z.string().nullable() }).nullable(),
  amount: Tyiyn.nullable(),
  amountAuto: z.boolean(),
  /** «Оплачено в бюджет», в том числе «Оплатил контрагент сам» (`selfPaid`). */
  paid: Tyiyn,
  selfPaid: Tyiyn,
  /** «Получено от контрагента»: его деньги, оплаченные по отчёту и отложенные под него. */
  received: Tyiyn,
  /** Принято под отчёт детализацией поступлений: «Принять» в «Деньгах (сверка)» — пока меньше суммы. */
  receivedFor: Tyiyn,
  /**
   * Сколько действующих оплат и поступлений по отчёту (доработки 05.12.2026, П1; прототип `repOpLink`):
   * есть — сумма ссылкой, одна — сразу окно, несколько — меню.
   */
  payOps: z.number().int().nonnegative(),
  inOps: z.number().int().nonnegative(),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  /** Просрочена оплата (при «Учёте оплаты налогов»). */
  payOverdue: z.boolean(),
  /** Сверка «Деньги»: только у отчёта, который ждёт денег. */
  funds: ReportFunds.nullable(),
  payDue: IsoDate.nullable(),
  pays: z.string(),
  /**
   * Настройки вида в организации: «Файл при сдаче обязателен», «Квитанция о приёме обязательна»;
   * `hasFiles` — у отчёта есть загруженные файлы (окна массовой сдачи и подтверждения).
   */
  needFile: z.boolean(),
  needReceipt: z.boolean(),
  hasFiles: z.boolean(),
  /** Столбец «Файлов» (аудит 06.12, Н-99; прототип `rfiles`): загруженные файлы отчёта. */
  fileCount: z.number().int().nonnegative(),
  responsible: Person.nullable(),
  formCode: z.string(),
  ownershipForm: z.string(),
  regime: z.string().nullable(),
  /**
   * Аудит полей (доработки 20.12.2026, П5; прототип v214 reportCols): ответственный и статус обслуживания
   * контрагента, как создан (по назначению вида или разовым отчётом), причина исправления.
   */
  cpResponsible: z.string().nullable(),
  /** Кого сегодня замещает вошедший по этому отчёту (версия 223, П4); null — отчёт не чужой. */
  acting: z.string().nullable(),
  cpService: z.enum(SERVICE_STATUSES),
  createdHow: z.enum(['auto', 'manual']),
  fixReason: z.string().nullable(),
  audit: RecordAudit,
  version: RecordVersion,
});
export type ReportRow = z.infer<typeof ReportRow>;

export const ReportList = listPageSchema(ReportRow);
export type ReportList = z.infer<typeof ReportList>;

/**
 * Вкладка списка (прототип repTabs) и быстрый фильтр над ним «Все / Сдать / Уплатить» (ТЗ «Метка «Что
 * нужно сделать»»).
 */
export const ReportTabParam = z.object({
  tab: z.enum(['week', 'overdue', 'waiting', 'all', 'calendar', 'months']).default('all'),
  quick: z.enum(['all', 'sub', 'pay']).default('all'),
  /** Только отчёты контрагента: вкладка «Отчёты к сдаче» его карточки. */
  contractorId: Uuid.optional(),
  /** Вкладка «Календарь» прежде: день (то же, что `from` = `to` = день). */
  day: ReportDate.optional(),
  /** Вкладка «Календарь»: таблица среза — период и «Фильтры» календаря. */
  ...CalSliceParams.shape,
  /** Вкладка «По месяцам»: месяц отчётов `YYYY-MM` (прототип `S.rmM`). */
  month: ReportMonth.optional(),
  /**
   * Вкладка «В этом месяце» с нажатой плашкой «На этой неделе» (прототип v186 `S.repWk`): только сроки
   * сдачи или оплаты этой недели; у других вкладок не действует.
   */
  wk: z.literal('1').optional(),
});
export type ReportTab = z.infer<typeof ReportTabParam>['tab'];
export type ReportQuick = z.infer<typeof ReportTabParam>['quick'];

const Count = z.number().int().nonnegative();
const QuickCounts = z.object({ all: Count, sub: Count, pay: Count });

export const ReportMonthQuery = z.object({ month: ReportMonth });

/**
 * Итог месяца вкладки «По месяцам» в области сотрудника (прототип `rmGroup`, `rmSumHtml`; правило —
 * `monthPlanGroup` домена): сколько контрагентов, сколько нужно сдать и уплатить и сколько уже сделано,
 * суммы, просрочки, первый и последний срок; `quick` — числа «Все / Сдать / Уплатить» месяца.
 */
export const ReportMonthSummary = z.object({
  month: ReportMonth,
  contractors: Count,
  submitCount: Count,
  submitDone: Count,
  payCount: Count,
  payDone: Count,
  noAmount: Count,
  amount: Tyiyn,
  paid: Tyiyn,
  left: Tyiyn,
  late: Count,
  done: z.boolean(),
  from: IsoDate.nullable(),
  to: IsoDate.nullable(),
  quick: QuickCounts,
});
export type ReportMonthSummary = z.infer<typeof ReportMonthSummary>;

/** Обзор «Какие отчёты в каком месяце»: выбранный месяц и плашка «Все / Сдать / Уплатить». */
export const ReportMonthOverviewQuery = z.object({
  month: ReportMonth,
  quick: z.enum(['all', 'sub', 'pay']).default('all'),
});

const OverviewCell = z.object({ n: Count, done: Count, late: Count }).nullable();

/**
 * Обзор «Какие отчёты в каком месяце» вкладки «По месяцам» в области сотрудника (доработки 29.11.2026,
 * «Отчеты для сдачи», п. 3; прототип v176 `rmOvHtml`; правило — `monthOverview` домена): 12 месяцев
 * окна, `now` — месяц, который сдаётся сейчас, строки по видам отчётов и строка «Всего»; в клетке —
 * всего, закрыто и с просрочкой, отчётов нет — `null`.
 */
export const ReportMonthOverview = z.object({
  month: ReportMonth,
  now: ReportMonth,
  months: z.array(ReportMonth),
  rows: z.array(
    z.object({
      code: z.string(),
      short: z.string(),
      name: z.string(),
      cells: z.array(OverviewCell),
    }),
  ),
  total: z.array(OverviewCell),
});
export type ReportMonthOverview = z.infer<typeof ReportMonthOverview>;

/**
 * «К оплате клиенту» за месяц в карточке контрагента (доработки 13.11.2026, К4; прототип v94 `rmToPay`,
 * `rmPayHtml`): налоги месяца с остатками от ближайшего срока оплаты, итог, срок, сколько отчётов без
 * суммы (в текст не входят), реквизит для налогов и готовый текст «Скопировать для клиента» (платить
 * нечего — `null`). `refusal` — почему текста нет, хотя платить есть что: реквизит ответственного
 * сотруднику не виден или часть отчётов месяца — вне его области (код ошибки — он же ключ словаря).
 */
export const ContractorMonthPay = z.object({
  month: ReportMonth,
  rows: z.array(z.object({ reportId: Uuid, name: z.string(), left: Tyiyn, due: IsoDate })),
  total: Tyiyn,
  noAmount: Count,
  due: IsoDate.nullable(),
  requisite: z.string().nullable(),
  text: z.string().nullable(),
  refusal: z.enum(MONTH_PAY_REFUSALS).nullable(),
  /**
   * «Отправить в Telegram» (прототип v94 `rmPaySendWhy`): null — кнопки нет (выключены «Напоминания в
   * Telegram» или «Страница контрагента по ссылке»); `refusal` — что мешает отправке (ключ словаря
   * `err.<код>`), `recipients` — сколько Telegram подключено у контрагента, `params` — подстановки
   * текста отказа «нет реквизитов для перевода» (контрагент и ответственный; доработки 14.11.2026,
   * блок 4), у других отказов — null.
   */
  send: z
    .object({
      refusal: z.enum([...MONTH_PAY_SEND_REFUSALS, 'month_pay_partial']).nullable(),
      recipients: Count,
      params: z.object({ contractor: z.string(), employee: z.string() }).nullable(),
    })
    .nullable(),
});
export type ContractorMonthPay = z.infer<typeof ContractorMonthPay>;

/** «Отправить в Telegram»: скольким подключённым Telegram контрагента сообщение записано и ушло. */
export const ContractorMonthPaySent = z.object({ recipients: Count, delivered: Count });
export type ContractorMonthPaySent = z.infer<typeof ContractorMonthPaySent>;

/** «Скопировать для клиента»: за какой месяц текст. */
export const ContractorMonthPayCopied = z.object({ month: ReportMonth });
export type ContractorMonthPayCopied = z.infer<typeof ContractorMonthPayCopied>;

/**
 * Счётчики вкладок, плашки и числа быстрого фильтра в области сотрудника (прототип counts,
 * renderReports): `month` — первое число текущего месяца, `weekFrom` и `weekTo` — «На этой неделе»,
 * `waitDays` — через сколько дней ожидания старшим бухгалтерам уходит напоминание (учётная политика),
 * `empty` — в организации ещё нет отчётов.
 */
export const ReportTabCounts = z.object({
  overdue: Count,
  /** Плашка «На этой неделе»: сроки сдачи или оплаты этой недели. */
  week: Count,
  /** Число у вкладки «В этом месяце» (прототип v186). */
  thisMonth: Count,
  waiting: Count,
  /** Несданные отчёты тех, кого сотрудник сегодня замещает (версия 223, П4). */
  acting: Count,
  submittedMonth: Count,
  toPayMonth: Tyiyn,
  /** «оплачено …» под «К уплате за <месяц>» (при «Учёте оплаты налогов»). */
  paidMonth: Tyiyn,
  quick: z.object({
    week: QuickCounts,
    /** «В этом месяце» с нажатой плашкой «На этой неделе». */
    wk: QuickCounts,
    overdue: QuickCounts,
    waiting: QuickCounts,
    all: QuickCounts,
  }),
  month: IsoDate,
  weekFrom: IsoDate,
  weekTo: IsoDate,
  waitDays: z.number().int().nonnegative(),
  empty: z.boolean(),
  /** Владельцу есть что закрыть или отменить в окне «Закрыть прошлые отчёты» (версия 229); другим — false. */
  past: z.boolean(),
});
export type ReportTabCounts = z.infer<typeof ReportTabCounts>;

/** Карточка отчёта: поля строки, назначение, журнал изменений срока, «История статусов», версии. */
/** Строка суммы отчёта (по ставке или по платежу): выручка и налог в тыйынах. */
export const ReportLine = z.object({
  kind: z.enum(REPORT_LINE_KINDS),
  key: z.string(),
  label: z.string(),
  pct: z.string(),
  cash: z.boolean().nullable(),
  revenue: Tyiyn.nullable(),
  tax: Tyiyn,
});

/** Строка окна «Сдан» и «Указать сумму»: подпись, ставка, наличная ли выручка, прежняя ли строка. */
export const ReportLineDef = z.object({
  kind: z.enum(REPORT_LINE_KINDS),
  key: z.string(),
  label: z.string(),
  pct: z.string(),
  cash: z.boolean().nullable(),
  old: z.boolean(),
  kbk: z.string().optional(),
});

/** Запись истории отчёта: кто, когда, что изменено (было → стало). */
export const ReportHistoryEntry = z.object({
  at: z.iso.datetime(),
  actor: z.string().nullable(),
  /** Откуда сделано: `telegram` — кнопкой или ответом в чате бота («через Telegram»); пусто — на сайте. */
  via: z.enum(CHANGE_VIA).nullable().optional(),
  action: z.string(),
  reason: z.string().nullable(),
  changes: z.array(
    z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() }),
  ),
});
export type ReportHistoryEntry = z.infer<typeof ReportHistoryEntry>;

/**
 * Деньги отчёта в карточке (задача 2.19; прототип report-card.js): деньги контрагента на счетах, график
 * оплаты, оплаты для «Истории статусов» оплаты и что можно сделать.
 */
export const ReportCardMoney = z.object({
  /** Деньги контрагента на счетах (окно «Отметить оплаченным»); null — оплачивать нельзя. */
  available: Tyiyn.nullable(),
  /**
   * Свободный остаток контрагента (аудит 06.12, Н-2; прототип v196 payDlg): сверх нужного на этот отчёт
   * платить можно только из него. null — оплачивать нельзя.
   */
  free: Tyiyn.nullable(),
  /**
   * Счета с деньгами контрагента (аудит 06.12, Н-81; прототип v196 cpAccs): сотрудники по убыванию,
   * организация последней; первый — счёт по умолчанию. Пусто — оплачивать нельзя.
   */
  accounts: z.array(
    z.object({ account: MoneyAccountId, name: z.string().nullable(), amount: Tyiyn }),
  ),
  /**
   * «Переплата контрагента в бюджет» (аудит 06.12, Н-1; прототип v196 r.overSelf): платил сам, а
   * уточнённый отчёт уменьшил сумму — на счёт не зачисляется. У прежней версии — 0.
   */
  overSelf: Tyiyn,
  schedule: z.array(z.object({ due: IsoDate, amount: Tyiyn, paid: Tyiyn })),
  payments: z.array(
    z.object({
      /** Номер операции: окно оплаты по ссылке (доработки 05.12.2026, П1). */
      id: Uuid,
      at: z.iso.datetime(),
      amount: Tyiyn,
      self: z.boolean(),
      date: IsoDate,
      actor: z.string().nullable(),
      file: z.object({ id: Uuid, name: z.string() }).nullable(),
      /** «Оплаты по отчёту», столбец «Счёт»: организация, сотрудник (краткое имя) или контрагент сам. */
      holder: z.object({ kind: z.enum(MONEY_HOLDER_KINDS), name: z.string().nullable() }),
      /** Файлы оплаты (свои и ссылки) по названию — без «Файлов в карточках» или права их видеть пусто. */
      files: z.array(z.string()),
      cancelled: z
        .object({ at: z.iso.datetime(), actor: z.string().nullable(), reason: z.string() })
        .nullable(),
    }),
  ),
  /** Поступления под отчёт: доля под этот отчёт (доработки 05.12.2026, П1; прототип v195 repOps('in')). */
  receipts: z.array(z.object({ id: Uuid, date: IsoDate, amount: Tyiyn })),
  /**
   * Окно оплаты и поступления открывается по ссылке: право «Видеть финансовые операции» или «Учёт денег»
   * и контрагент в области «Финансовые операции» (как у `GET /api/money-operations/{id}`).
   */
  opsOpen: z.boolean(),
  /** «Отметить оплаченным» и «Принять деньги»: право «Учёт денег», область «Финансовые операции». */
  canPay: z.boolean(),
  canReceive: z.boolean(),
  /** Откат шкалы оплаты: ещё и право «Откат статусов». */
  canCancel: z.boolean(),
  /**
   * «Файл при оплате налога: обязательно требовать» у контрагента (доработки 05.12.2026): в окне
   * «Оплата налога в бюджет» «Платёжное поручение» обязательно. Без «Файлов в карточках» — false.
   */
  needPayFile: z.boolean(),
  /**
   * Месяц последней оплаты закрыт отчётом о списаниях (ГГГГ-ММ): откатить оплату нельзя, под шкалой —
   * подсказка (прототип status-scale.js, scBack('pay') с `no`). Задача 2.22.
   */
  cancelClosed: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .nullable(),
});
export type ReportCardMoney = z.infer<typeof ReportCardMoney>;

export const ReportCard = ReportRow.extend({
  superseded: z.boolean(),
  /** «Учёт оплаты налогов» и «Сдача отчёта только после оплаты» (учётная политика). */
  taxpay: z.boolean(),
  payFirst: z.boolean(),
  /** Деньги отчёта; null — у вида нет суммы. Без «Учёта оплаты налогов» — только график оплаты. */
  money: ReportCardMoney.nullable(),
  /** Отметка на шаге «Сдан» при подтверждении сдачи: «Ждёт подтверждения» или «Подтверждено». */
  mark: z.enum(['waiting', 'confirmed']).nullable(),
  /** Комментарий подтверждения. */
  confirmNote: z.string(),
  /** «Закрыл владелец без проверки»: когда, кто и почему; null — обычный отчёт. */
  closing: z
    .object({ at: z.iso.datetime(), by: z.string().nullable(), why: z.string() })
    .nullable(),
  /** Строки суммы и строки окна «Сдан» (по ставкам и по платежам). */
  lines: z.array(ReportLine),
  lineDefs: z.array(ReportLineDef),
  /** «Что уплачивается»: платёж, получатель, код бюджетной классификации. */
  payments: z.array(z.object({ name: z.string(), authority: z.string(), kbk: z.string() })),
  /**
   * Загруженные файлы отчёта (блок «Файлы» — `GET /api/files?kind=report&id=…`); без «Файлов в
   * карточках» — пусто.
   */
  files: z.array(z.object({ id: Uuid, name: z.string() })),
  filesOn: z.boolean(),
  /** Без файла «Сдан» не ставится; без квитанции сдачу не подтвердить (настройки вида в организации). */
  fileRequired: z.boolean(),
  receiptRequired: z.boolean(),
  /** Сведения контрагента за период отчёта, если с тех пор изменились («Действует с», П5); '' — нет. */
  infoNote: z.string().default(''),
  /** «Повторять эту сумму»: повторяющаяся сумма действующего назначения; null — назначения нет. */
  repeat: z.object({ fixedAmount: Tyiyn.nullable() }).nullable(),
  /** Возврат «На исправление» или «Требует исправления»: кто, когда, причина. */
  fix: z
    .object({ at: z.iso.datetime(), actor: z.string().nullable(), reason: z.string().nullable() })
    .nullable(),
  history: z.array(ReportHistoryEntry),
  assignment: z
    .object({
      id: Uuid,
      rateText: z.string(),
      fixedAmount: Tyiyn.nullable(),
      note: z.string(),
      endedOn: IsoDate.nullable(),
    })
    .nullable(),
  dueChanges: z.array(
    z.object({
      at: z.iso.datetime(),
      fromDue: IsoDate.nullable(),
      toDue: IsoDate,
      reason: z.string(),
      comment: z.string(),
      actor: z.string().nullable(),
    }),
  ),
  statusHistory: z.array(StatusHistoryEntry),
  /**
   * Тариф Соцфонда у вида со взносами (STI-161; ТЗ «Связь с отчётами»): выбранный у контрагента и тариф
   * по условиям; null — у вида взносов нет или тариф контрагенту не нужен.
   */
  socfund: z
    .object({
      tariff: SocfundBrief.nullable(),
      auto: SocfundBrief.nullable(),
      /** «Взносы не начисляются на часть зарплаты выше предельной базы (…)»; '' — нет базы или тарифа. */
      capHint: z.string(),
    })
    .nullable(),
  /**
   * Подсказка о пене у просроченного (ТЗ «Пеня (информационно)»; прототип v134): на виду — примерная
   * сумма на сегодня или ставка в день; '' — подсказки нет.
   */
  penalty: z.string(),
  /** Правило начисления пени под «?» рядом с подсказкой; '' — подсказки нет. */
  penaltyTip: z.string(),
  /**
   * Строка «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 dTermKv): «Действует по», создана
   * после оплаты прошлой, можно ли «изменить срок»; null — у календарного отчёта.
   */
  term: z
    .object({ end: IsoDate, afterPaid: z.boolean(), canChange: z.boolean() })
    .nullable()
    .optional(),
  /** Почему «Не требуется» (прототип v211 naWhy): ИП на ставке ЕН 0 %; '' — пояснения нет. */
  naWhy: z.string().optional(),
  versions: z.array(
    z.object({
      id: Uuid,
      revision: z.number().int().nonnegative(),
      status: z.enum(REPORT_STATUSES),
      dueDate: IsoDate,
      superseded: z.boolean(),
      confirmed: z.boolean(),
      amount: Tyiyn.nullable(),
    }),
  ),
});
export type ReportCard = z.infer<typeof ReportCard>;

/** «изменить срок» строки «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 dTermDlg). */
export const ReportTermChange = z.strictObject({
  start: ReportDate,
  days: z.number().int().min(1).max(TERM_DAYS_MAX),
  version: RecordVersion,
});
export type ReportTermChange = z.infer<typeof ReportTermChange>;

/** «Изменить срок»: новый срок, причина из справочника платформы, комментарий. */
export const ReportDueChange = z.strictObject({
  due: ReportDate,
  reasonCode: Code,
  comment: Text(REPORT_NOTE_MAX).default(''),
  version: RecordVersion,
});

/**
 * «Разовый отчёт» (прототип adhocDlg): месяц периода — у обычного вида, дата события — у разового;
 * срок обязателен у обычного вида, у разового пусто — по правилу вида от даты события.
 */
export const ManualReportCreate = z.strictObject({
  contractorId: Uuid,
  reportTypeCode: Code,
  month: Month.nullable().default(null),
  eventDate: ReportDate.nullable().default(null),
  due: ReportDate.nullable().default(null),
  reasonCode: Code,
  /** Место учёта (доработки 11.12.2026, места учёта, П3); null — основное место. */
  placeId: Uuid.nullable().default(null),
});

/**
 * Списки окна «Разовый отчёт»: контрагенты в области (кроме архивных; `inn` — для поиска в списке,
 * прототип v93) и подключённые действующие виды.
 */
export const ManualReportOptions = z.object({
  contractors: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      inn: z.string(),
      /** Основное УГНС словами — «Основное: …» у «Места учёта». */
      office: z.string().nullable().optional(),
    }),
  ),
  types: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      shortName: z.string(),
      act: z.enum(REPORT_ACTS),
      oneOff: z.boolean(),
      /** Подпись даты события разового вида («Дата ввоза»); пусто — «Дата события». */
      eventLabel: z.string(),
      /** Срок словами (прототип ruleText): «в течение 15 дней после события». */
      dueText: z.string(),
      /** Вид сдаётся по месту учёта (`byPlace` «да» или «по выбору»): в окне есть «Место учёта». */
      byPlace: z.boolean().optional(),
    }),
  ),
  /**
   * Действующие места учёта контрагентов списка (доработки 11.12.2026, места учёта, П3; прототип v209
   * adhocDlg `plOpts`): «Первомайский р-н (004) · Склад».
   */
  places: z.array(z.object({ id: Uuid, contractorId: Uuid, label: z.string() })).optional(),
});
export type ManualReportOptions = z.infer<typeof ManualReportOptions>;

/** Срок разового вида по дате события — до сохранения (прототип adhocDlg, `evDue`). */
export const ManualReportDueQuery = z.object({
  contractorId: Uuid,
  reportTypeCode: Code,
  eventDate: ReportDate,
});
export const ManualReportDue = z.object({ due: IsoDate.nullable() });

/** «Создать уточнённый»: версия сданного отчёта. */
export const ReportRevisionCreate = z.strictObject({ version: RecordVersion });

/** Созданный или изменённый отчёт: номер и версия записи (карточку интерфейс перечитывает). */
export const ReportSaved = z.object({ id: Uuid, version: RecordVersion });
export type ReportSaved = z.infer<typeof ReportSaved>;

/** «Разовый отчёт» создан: срок после переноса с нерабочего дня — для уведомления «перенесён на …». */
export const ManualReportSaved = ReportSaved.extend({ dueDate: IsoDate });
export type ManualReportSaved = z.infer<typeof ManualReportSaved>;

/* ───────────── Сдача, подтверждение, откат и сумма (задача 2.14) ───────────── */

/** Сумма не меньше нуля, в тыйынах. */
const Amount = Tyiyn.refine((v) => v >= 0, 'Сумма не меньше нуля');

/** Строк суммы в окне — не больше (строки ЕНС, налога с продаж и платежей). */
export const REPORT_LINES_MAX = 60;
/** Файлов, загруженных в окне «Сдан» или «Подтвердить», — не больше. */
export const REPORT_FILES_MAX = 20;
/** Отчётов в одном массовом действии — не больше (выбор на странице списка). */
export const REPORT_BATCH_MAX = 500;

/** Введённое в строке суммы: выручка и налог (пусто — не введено). */
const ReportLineEntry = z.strictObject({
  key: Code,
  revenue: Amount.nullable().default(null),
  tax: Amount.nullable().default(null),
});

const amountFields = {
  /** Сумма к уплате; при строках — итог строк, это поле не учитывается. */
  amount: Amount.nullable().default(null),
  /** Строки суммы; null — в окне строк нет или их не трогали. */
  lines: z.array(ReportLineEntry).max(REPORT_LINES_MAX).nullable().default(null),
};

const FileIds = z.array(Uuid).max(REPORT_FILES_MAX).default([]);

/** «Отметить сданным»: дата сдачи, сумма, «Повторять эту сумму», файлы, загруженные в окне. */
export const ReportSubmitRequest = z.strictObject({
  version: RecordVersion,
  date: ReportDate,
  ...amountFields,
  repeat: z.boolean().default(false),
  fileIds: FileIds,
  /** Сдают строку предложения ИИ, которой не хватало файла или суммы. */
  aiLine: AiLineRef.optional(),
});
export type ReportSubmitRequest = z.infer<typeof ReportSubmitRequest>;

/** Массово «Отметить сданными»: одна дата, сумма — у каждого отчёта (пусто — не меняется). */
export const ReportBatchSubmitRequest = z.strictObject({
  date: ReportDate,
  items: z
    .array(
      z.strictObject({ id: Uuid, version: RecordVersion, amount: Amount.nullable().default(null) }),
    )
    .min(1)
    .max(REPORT_BATCH_MAX),
});
export type ReportBatchSubmitRequest = z.infer<typeof ReportBatchSubmitRequest>;

/** Итог массового действия: сделано, пропущено без файла (квитанции) и по статусу или правам. */
export const ReportBatchResult = z.object({
  done: Count,
  skippedFile: Count,
  skipped: Count,
});
export type ReportBatchResult = z.infer<typeof ReportBatchResult>;

/**
 * Итог массовой «Сдан»: ещё — без оплаты при «Сдаче только после оплаты» («Нет оплаты») и без суммы при
 * тех же условиях («Нет суммы», доработки 04.12.2026).
 */
export const ReportBatchSubmitResult = ReportBatchResult.extend({
  skippedPay: Count,
  skippedSum: Count,
  skippedShut: Count,
});
export type ReportBatchSubmitResult = z.infer<typeof ReportBatchSubmitResult>;

/**
 * «Сдан» одного отчёта: новая версия и, если «Сдан» ждёт оплаты, — к уплате и оплачено (сумма и файлы
 * сохранены, статус прежний).
 */
export const ReportSubmitted = z.object({
  id: Uuid,
  version: RecordVersion,
  waitsPayment: z.object({ amount: Tyiyn, paid: Tyiyn }).nullable(),
});
export type ReportSubmitted = z.infer<typeof ReportSubmitted>;

/** «Подтвердить»: комментарий (необязательно) и квитанция, загруженная в окне. */
export const ReportConfirmRequest = z.strictObject({
  version: RecordVersion,
  note: Text(REPORT_NOTE_MAX).default(''),
  fileIds: FileIds,
});
export type ReportConfirmRequest = z.infer<typeof ReportConfirmRequest>;

/** Массово «Подтвердить» во вкладке «Ожидают подтверждения». */
export const ReportBatchConfirmRequest = z.strictObject({
  note: Text(REPORT_NOTE_MAX).default(''),
  items: z
    .array(z.strictObject({ id: Uuid, version: RecordVersion }))
    .min(1)
    .max(REPORT_BATCH_MAX),
});
export type ReportBatchConfirmRequest = z.infer<typeof ReportBatchConfirmRequest>;

/** «На исправление»: что исправить (обязательно; пустую причину отклоняет сервер своим кодом). */
export const ReportFixRequest = z.strictObject({
  version: RecordVersion,
  reason: Text(REPORT_NOTE_MAX),
});
export type ReportFixRequest = z.infer<typeof ReportFixRequest>;

/** Отчёты массового действия: номер и версия, на которой их видели. */
const BulkItems = z
  .array(z.strictObject({ id: Uuid, version: RecordVersion }))
  .min(1)
  .max(REPORT_BATCH_MAX);

/** Массовое «Не требуется» (доработки 05.12.2026, П5). */
export const ReportBulkNotRequiredRequest = z.strictObject({ items: BulkItems });
export type ReportBulkNotRequiredRequest = z.infer<typeof ReportBulkNotRequiredRequest>;

/** Массово «Сменить ответственного» (доработки 05.12.2026, П9). */
export const ReportBulkResponsibleRequest = z.strictObject({
  items: BulkItems,
  responsibleEmployeeId: Uuid,
});
export type ReportBulkResponsibleRequest = z.infer<typeof ReportBulkResponsibleRequest>;

/** Итог массового «Не требуется» и «Сменить ответственного»: сделано и пропущено. */
export const ReportBulkResult = z.object({ done: Count, skipped: Count });
export type ReportBulkResult = z.infer<typeof ReportBulkResult>;

/** Отчёт окна «Закрыть прошлые отчёты» (версия 229): что закроет действие, у закрытого — когда закрыт. */
export const PastReportRow = z.object({
  id: Uuid,
  version: RecordVersion,
  contractor: z.object({ id: Uuid, name: z.string(), inn: z.string() }),
  type: z.string(),
  period: z.string(),
  /** Месяц, которым заканчивается период, ГГГГ-ММ. */
  month: z.string(),
  due: IsoDate,
  shownDue: IsoDate,
  submit: z.boolean(),
  pay: z.boolean(),
  received: z.boolean(),
  closedAt: z.iso.datetime().nullable(),
});
export type PastReportRow = z.infer<typeof PastReportRow>;

/** Что можно закрыть и что отменить; `Shut` — скрыто: месяц срока закрыт в «Учёте», `Rest` — не поместилось. */
export const PastReports = z.object({
  close: z.array(PastReportRow),
  undo: z.array(PastReportRow),
  closeShut: Count,
  undoShut: Count,
  closeRest: Count,
  undoRest: Count,
});
export type PastReports = z.infer<typeof PastReports>;

/** Причина — как в прототипе: обязательна, до 200 знаков. */
export const PAST_REPORTS_REASON_MAX = 200;

/** «Закрыть» и «Отменить закрытие»: выбранные отчёты с их версиями и причина. */
export const PastReportsRequest = z.strictObject({
  reason: z.string().trim().min(1).max(PAST_REPORTS_REASON_MAX),
  items: z
    .array(z.strictObject({ id: Uuid, version: RecordVersion }))
    .min(1)
    .max(PAST_REPORTS_STEP),
});
export type PastReportsRequest = z.infer<typeof PastReportsRequest>;

/** Шаг без окна: «Взять в работу», «Требует исправления», «Не требуется» — по версии отчёта. */
export const ReportStepRequest = z.strictObject({ version: RecordVersion });

/** Откат на шаг назад: куда, почему, версия отчёта. */
export const ReportRollbackRequest = StatusRollback.extend({ version: RecordVersion });
export type ReportRollbackRequest = z.infer<typeof ReportRollbackRequest>;

/** «Указать сумму»: итог или строки и «Повторять эту сумму». */
export const ReportAmountRequest = z.strictObject({
  version: RecordVersion,
  ...amountFields,
  repeat: z.boolean().default(false),
});
export type ReportAmountRequest = z.infer<typeof ReportAmountRequest>;

/* ──────── «Кто что сдаёт», массовое назначение, «Календарь», ответственный (задача 2.15) ──────── */

/** Поиск над сеткой «Кто что сдаёт»: по названию и ИНН контрагента (прототип `S.search`). */
export const ReportMatrixQuery = z.object({ q: z.string().trim().max(200).optional() });

/** Столбец сетки — вид, подключённый в организации (прототип `ORG.types[t.id].on`). */
export const ReportMatrixType = z.object({
  code: z.string(),
  name: z.string(),
  shortName: z.string(),
  /** false — вид отключён в каталоге платформы: новые назначения недоступны. */
  active: z.boolean(),
  /** Ставка нового назначения из сетки (прототип assignTypes: вторая ставка вида или единственная). */
  defaultRate: z.string().nullable(),
  /**
   * Галочка назначает сразу, без окна «С какого периода создавать отчёты?» (прототип v184: разовый вид,
   * внутренняя отчётность, период у каждого назначения).
   */
  direct: z.boolean(),
});

/**
 * Почему вид не подходит и что сделать (доработки 03.12.2026, часть А; прототип v188 `compatHelp`):
 * подсказка заштрихованной клетки сетки и строки окна массового назначения.
 */
export const CompatHelp = z.object({ why: z.string(), todo: z.string() });

/** Клетка сетки: действующее назначение и почему вид не подходит контрагенту (пусто — подходит). */
/**
 * Строка района клетки «Кто что сдаёт» (доработки 11.12.2026, места учёта, П4; прототип v210 `mxPlRows`):
 * основное УГНС (`placeId` пусто) и каждое дополнительное место, действующее в текущем месяце; отчёт —
 * ближайший несданный, иначе последний.
 */
export const ReportMatrixPlace = z.object({
  placeId: Uuid.nullable(),
  area: z.string(),
  name: z.string(),
  report: z
    .object({
      id: Uuid,
      status: z.enum(REPORT_STATUSES),
      period: z.string(),
      due: IsoDate,
      overdue: z.boolean(),
    })
    .nullable(),
});
export type ReportMatrixPlace = z.infer<typeof ReportMatrixPlace>;

export const ReportMatrixCell = z.object({
  assignment: z.object({ id: Uuid, version: RecordVersion }).nullable(),
  why: z.string().nullable(),
  help: CompatHelp.nullable(),
  /** Отчёты по районам (П4): только у вида, который сдаётся и по действующему дополнительному месту. */
  places: z.array(ReportMatrixPlace).nullable(),
});

/**
 * Сетка «Кто что сдаёт» (прототип renderMatrix): контрагенты в области «Свои» группы «Отчеты для сдачи»
 * без архивных; клетки — по порядку `types`.
 */
export const ReportMatrix = z.object({
  types: z.array(ReportMatrixType),
  rows: z.array(
    z.object({
      contractor: z.object({
        id: Uuid,
        name: z.string(),
        inn: z.string(),
        /** Основной режим (прототип `c.regime`); пусто — режим не указан. */
        regime: z.string().nullable(),
      }),
      cells: z.array(ReportMatrixCell),
    }),
  ),
});
export type ReportMatrix = z.infer<typeof ReportMatrix>;

/** Окно «Назначить отчёт нескольким контрагентам»: какой вид показать (пусто — НДС или первый). */
export const AssignmentMassQuery = z.object({
  type: Code.optional(),
  /** «С какого периода» — прошлый период из окна (доработки 03.12.2026, часть Б, П1); пусто — с текущего. */
  fromMonth: Month.optional(),
});

/** Что показывает окно массового назначения (прототип massAssignDlg). */
export const AssignmentMassOptions = z.object({
  /** Подключённые в организации действующие виды: «Название · орган». */
  types: z.array(z.object({ code: z.string(), name: z.string(), organ: z.string() })),
  /** Выбранный вид; null — в организации не подключён ни один действующий вид. */
  type: z
    .object({
      code: z.string(),
      name: z.string(),
      shortName: z.string(),
      /** Срок словами (прототип ruleText). */
      dueText: z.string(),
      /** Ставки вида: при нескольких окно предлагает «Ставку для отмеченных». */
      rates: z.array(z.string()),
      defaultRate: z.string().nullable(),
      /** Единый налог: ставка подставится каждому контрагенту по его ГКЭД. */
      singleTax: z.boolean(),
      /** Период вида в каталоге: «сдаёт с …» в строке (прототип v189 `maSince` — по `t.per`). */
      period: z.enum(['M', 'Q', 'H', 'Y']),
      /**
       * «С какого периода» (доработки 03.12.2026, часть Б, П1; прототип v189 massAssignDlg): вид периода,
       * текущий и прошлые на выбор — один список на всех; null — вид без выбора периода (разовый,
       * внутренний, со своим периодом в назначении).
       */
      periods: z
        .object({
          period: z.enum(['M', 'Q', 'H', 'Y']),
          current: PeriodOption,
          past: z.array(PeriodOption),
        })
        .nullable(),
    })
    .nullable(),
  /** Выбранный прошлый период; пусто — «С текущего периода». */
  fromMonth: IsoDate.nullable(),
  contractors: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      regime: z.string().nullable(),
      /** Уже сдаёт этот вид. */
      assigned: z.boolean(),
      /** Почему вид не подходит (пусто — подходит). */
      why: z.string().nullable(),
      /** То же развёрнуто и что сделать — подсказка строки. */
      help: CompatHelp.nullable(),
      /** Строки ЕНС, которые встанут при назначении единого налога. */
      singleTaxRate: z.string().nullable(),
      /** Вид подходит по ГКЭД контрагента (метка «Подходит по ГКЭД»). */
      gkedFit: z.boolean(),
      /** Уже сдаёт — с какого периода (начало назначения). */
      since: IsoDate.nullable(),
      /** Уже сдаёт, а период сдвинется назад — новое начало («изменится период»); его можно отметить. */
      change: IsoDate.nullable(),
      /** Уже сдаёт, и отчёты за выбранные прошлые периоды уже есть. */
      none: z.boolean(),
      /** Сколько отчётов создаст «Назначить» для строки: всего, с прошедшим сроком, за прошлые периоды. */
      reports: z.object({ n: Count, late: Count, past: Count }).nullable(),
    }),
  ),
});
export type AssignmentMassOptions = z.infer<typeof AssignmentMassOptions>;

/** Контрагентов в одном массовом назначении — не больше. */
export const ASSIGNMENT_BULK_MAX = 500;

/**
 * «Назначить» в окне массового назначения: вид, отмеченные контрагенты и ставка для отмеченных (у вида
 * с одной ставкой — она, у единого налога — по ГКЭД каждого, у вида без ставок — пусто).
 */
export const AssignmentBulkCreate = z.strictObject({
  reportTypeCode: Code,
  contractorIds: z.array(Uuid).min(1).max(ASSIGNMENT_BULK_MAX),
  rate: assignmentFields.rate.default(null),
  /**
   * «С какого периода» — прошлый период из окна (доработки 03.12.2026, часть Б, П1); пусто — с текущего.
   * Тем, кто вид уже сдаёт, период сдвигается назад, если выбранный раньше их начала.
   */
  fromMonth: Month.nullable().default(null),
  /** «Сразу отметить прошлые периоды сданными [и подтверждёнными]» — только с прошлым периодом. */
  markPast: z.boolean().default(false),
  /**
   * Из окна «Назначить отчёт нескольким контрагентам»: в «Истории» — «· массовое назначение» (прототип v189
   * `massAssignDlg`). Сетка «Кто что сдаёт» зовёт тот же метод без пометки (прототип `assignTypes`).
   */
  mass: z.boolean().default(false),
});
export type AssignmentBulkCreate = z.infer<typeof AssignmentBulkCreate>;

/**
 * Итог массового назначения: скольким назначено, у скольких изменён период, сколько отчётов создано (из
 * них за прошлые периоды) и скольких пропустили — вид уже назначен, не подходит или контрагент тем
 * временем ушёл в архив.
 */
export const AssignmentBulkResult = z.object({
  done: Count,
  changed: Count,
  created: Count,
  past: Count,
  skipped: Count,
});
export type AssignmentBulkResult = z.infer<typeof AssignmentBulkResult>;

/** Блок «Что сделать с уже созданными отчётами» окна «Снять назначение» (прототип v193 `unassignDlg`). */
export const AssignmentEndPreview = ReportDropCounts;
export type AssignmentEndPreview = z.infer<typeof AssignmentEndPreview>;

/** Действующие сотрудники для «сменить» ответственного (прототип: `EMP.filter(e => e.active)`). */
export const ResponsibleOptions = z.object({
  employees: z.array(z.object({ id: Uuid, shortName: z.string() })),
});
export type ResponsibleOptions = z.infer<typeof ResponsibleOptions>;

/** «сменить» ответственного в карточке отчёта. */
export const ReportResponsibleChange = z.strictObject({
  responsibleEmployeeId: Uuid,
  version: RecordVersion,
});
export type ReportResponsibleChange = z.infer<typeof ReportResponsibleChange>;

/** Срок окна «Разовый отчёт» после переноса с нерабочего дня — до сохранения (прототип `offTxt`). */
export const ReportDueShiftQuery = z.object({ reportTypeCode: Code, date: ReportDate });
export const ReportDueShift = z.object({ date: IsoDate });

/** Месяц календаря: `YYYY-MM`, с 2000 по 2100 год. */
const CalendarMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Месяц в виде ГГГГ-ММ')
  .refine((m) => m >= '2000-01' && m <= '2100-12', 'Месяц — с 2000 по 2100 год');

export const ReportCalendarQuery = z.object({ month: CalendarMonth });

/**
 * Вкладка «Календарь» (прототип renderCalendar): 42 дня с понедельника недели первого числа; у дня —
 * рабочий ли он, праздник и сколько отчётов к сдаче, сдано и ждут оплаты со сроком в этот день.
 */
export const ReportCalendar = z.object({
  month: CalendarMonth,
  days: z.array(
    z.object({
      date: IsoDate,
      working: z.boolean(),
      /** Название праздника или переноса; пусто — нет. */
      holiday: z.string(),
      todo: Count,
      done: Count,
      pay: Count,
    }),
  ),
});
export type ReportCalendar = z.infer<typeof ReportCalendar>;
