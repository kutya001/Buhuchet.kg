import {
  BIZ_SIZES,
  CONTRACTOR_KINDS,
  CP_FILL_COLS,
  CP_FILL_MAX,
  CP_PARAM_SKIPS,
  CP_PARAMS,
  CP_PARAMS_MAX,
  CONTRACTOR_TEXT_MAX,
  FEE_DAY_MAX,
  FEE_MARK_REASON_MAX,
  FEE_DAY_MIN,
  FIRST_MONTH_MODES,
  MONEY_AMOUNT_MAX,
  MONEY_NOTE_MAX,
  OP_REASON_MAX,
  PAYS_TO,
  SERVICE_STATUSES,
  SOCFUND_PAYS,
  SOCFUND_TARIFFS,
  REREG_REASON_MAX,
  START_REASON_MAX,
  TARIFF_PERIODS,
} from '@buhuchet/domain';
import { z } from 'zod';
import { AiLineRef } from './ai-proposals';
import { CHANGE_VIA, IsoDate, RecordAudit, RecordVersion, Tyiyn, Uuid } from './common';
import { ContractorRegdocs } from './contractor-regdocs';
import { YearMonth } from './kpi';
import { listPageSchema } from './list';
import { TaxTariff } from './platform-dicts';
import { Phone } from './staff';

/** Без нулевого символа: PostgreSQL его в тексте не принимает, и сохранение упало бы ошибкой сервера. */
const noNul = (s: string) => !s.includes('\u0000');

/** Постоянный код значения справочника платформы (ФС-01, РЕЖ-03, ЛЬГ-01, employees, 47.11.0). */
const Code = z.string().trim().min(1).max(60).refine(noNul);
const Text = (max: number) => z.string().trim().max(max).refine(noNul);

/** Значение справочника в ответе: код и название, как его видит пользователь. */
const Named = z.object({ code: z.string(), name: z.string() });

/** Льгота или особый статус со сроком действия. */
export const ContractorBenefit = z.object({
  code: Code,
  validFrom: IsoDate.nullable(),
  validTo: IsoDate.nullable(),
});

/** Регистрационные данные (ТЗ «Реквизиты из регистрационных документов»): только заполненные. */
export const ContractorRegistration = z.object({
  fullName: Text(CONTRACTOR_TEXT_MAX.registration).optional(),
  regNo: Text(100).optional(),
  okpo: Text(8).optional(),
  address: Text(CONTRACTOR_TEXT_MAX.registration).optional(),
  email: Text(200).optional(),
  regDate: IsoDate.optional(),
  reRegDate: IsoDate.optional(),
  founders: z.number().int().nonnegative().max(100_000).optional(),
  foreign: z.enum(['yes', 'no']).optional(),
});

/** Первая запись журнала тарифов: сумма в тыйынах (0 — допустимо) и периодичность. */
export const ContractorTariffRequest = z.object({
  amount: Tyiyn.refine((v) => v >= 0, 'Сумма не может быть отрицательной'),
  period: z.enum(TARIFF_PERIODS),
});

/** Признак для тарифа Соцфонда: да, нет или не указан (null). */
const SocfundFlag = z.boolean().nullable().default(null);

/**
 * Признаки и выбор тарифа Соцфонда из формы (прототип socfund-ui.js, sfApply): `tariff` не передан —
 * выбор не трогали, null — «Определить автоматически». Причина обязательна, если выбор расходится с
 * условиями (`socfund_reason_required`).
 */
export const ContractorSocfundRequest = z.strictObject({
  flags: z.strictObject({
    /** «Выплата зарплаты» (прототип v82): на тариф не влияет; null — не указано. */
    pay: z.enum(SOCFUND_PAYS).nullable().default(null),
    registry: SocfundFlag,
    confirmed: SocfundFlag,
    gov: SocfundFlag,
  }),
  tariff: z.enum(SOCFUND_TARIFFS).nullable().optional(),
  reason: Text(CONTRACTOR_TEXT_MAX.socfundReason).default(''),
});
export type ContractorSocfundRequest = z.input<typeof ContractorSocfundRequest>;

/** Поля формы контрагента, общие для создания и «Изменить» (ТЗ «Обязательные поля», «Необязательные поля»). */
const contractorFields = {
  name: z.string().trim().min(1).max(CONTRACTOR_TEXT_MAX.name).refine(noNul),
  inn: z.string().trim().max(20).refine(noNul),
  phone: Phone.min(1),
  formCode: Code,
  regimeCode: Code.nullable(),
  regime2Code: Code.nullable(),
  gked: Code.nullable(),
  gkedExtra: z.array(Code).max(200),
  taxOfficeCode: Code.nullable(),
  bizSize: z.enum(BIZ_SIZES),
  benefits: z.array(ContractorBenefit).max(100),
  bases: z.array(Code).max(50),
  head: Text(CONTRACTOR_TEXT_MAX.person),
  contact: Text(CONTRACTOR_TEXT_MAX.person),
  contractNo: Text(CONTRACTOR_TEXT_MAX.contractNo),
  contractDate: IsoDate.nullable(),
  note: Text(CONTRACTOR_TEXT_MAX.note),
  registration: ContractorRegistration,
  startDate: IsoDate,
  firstMonthMode: z.enum(FIRST_MONTH_MODES),
  feeDay: z.number().int().min(FEE_DAY_MIN).max(FEE_DAY_MAX),
  paysTo: z.enum(PAYS_TO),
  /**
   * «Подтверждаю» / «Нет, не оказывает» на вопрос о праве на режим по ГКЭД (прототип gkEnOk): без него
   * сохранение с таким вопросом отклоняется (`gked_confirm_required`), с ним — подтверждение
   * сохраняется у контрагента и пишется в историю.
   */
  gkedConfirm: z.boolean().optional(),
  /** Признаки и тариф Соцфонда; не переданы — не меняются (у разового контрагента их нет). */
  socfund: ContractorSocfundRequest.optional(),
  /**
   * «Сохранить» в окне «Тариф не совпадает с условиями» (прототип sfConfirm): без него ручной выбор,
   * который расходится с условиями, отклоняется (`socfund_confirm_required`).
   */
  socfundConfirm: z.boolean().optional(),
};

/**
 * Отчёт, который форма создания назначает новому контрагенту (прототип addCpDlg, rateRows): ставка из
 * ставок вида (null — по умолчанию, как `defRate` прототипа), строки ЕНС у единого налога (пусто — по
 * ГКЭД и статусам, как `enAuto`) и добавленные строки налога с продаж. Строка ЕНС — как
 * `AssignmentEnRate` в reports.ts (тот файл сам импортирует этот, поэтому схема своя).
 */
export const ContractorNewReport = z.strictObject({
  code: Code,
  rate: Text(60).min(1).nullable().default(null),
  enRates: z
    .array(z.strictObject({ code: Code, variant: z.number().int().min(0).max(20).nullable() }))
    .max(20)
    .default([]),
  rateAdditions: z.array(Code).max(20).default([]),
});
export type ContractorNewReport = z.input<typeof ContractorNewReport>;

/**
 * Новый контрагент (прототип modules/contractor-form.js, addCpDlg). Ответственный обязателен;
 * стоимость обслуживания — у постоянного и только с правом «Видеть плату за обслуживание».
 * Отчёты (`reports`) создаются вместе с контрагентом одним целым: у постоянного нужен хотя бы один, у
 * разового их нет; `reportsForced` — обязательные, которые сняли с подтверждением «Снять обязательный
 * отчёт?» (в истории «Не назначен отчёт …, хотя он …»).
 */
/**
 * «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6): новая карточка создаётся вместо старой. Месяц новой —
 * месяц `startDate`.
 */
export const ReregRequest = z.strictObject({
  contractorId: Uuid,
  /** Последний месяц обслуживания старой карточки. */
  till: YearMonth,
  /** Обязательна, когда этот месяц прошёл (у постоянного). */
  reason: z.string().trim().max(REREG_REASON_MAX).default(''),
  /** «Перенести чат Telegram на новую карточку». */
  moveChat: z.boolean().default(true),
});
export type ReregRequest = z.output<typeof ReregRequest>;

export const CreateContractorRequest = z.object({
  ...contractorFields,
  kind: z.enum(CONTRACTOR_KINDS),
  responsibleEmployeeId: Uuid,
  regimeCode: contractorFields.regimeCode.default(null),
  regime2Code: contractorFields.regime2Code.default(null),
  gkedExtra: contractorFields.gkedExtra.default([]),
  taxOfficeCode: contractorFields.taxOfficeCode.default(null),
  bizSize: contractorFields.bizSize.default('small'),
  // Список из формы берётся как есть (статусы по УГНС форма ставит и снимает сама); без поля статусы
  // по УГНС ставит сервер.
  benefits: contractorFields.benefits.optional(),
  bases: contractorFields.bases.default([]),
  head: contractorFields.head.default(''),
  contact: contractorFields.contact.default(''),
  contractNo: contractorFields.contractNo.default(''),
  contractDate: contractorFields.contractDate.default(null),
  note: contractorFields.note.default(''),
  registration: ContractorRegistration.default({}),
  // День оплаты и «Первый неполный месяц» задаёт только тот, кто видит плату за обслуживание;
  // не переданы — 10-е число и «Пропорционально дням» при ставке «в месяц», иначе «Полный месяц»
  // (docs/deviations.md п. А-1).
  firstMonthMode: contractorFields.firstMonthMode.optional(),
  feeDay: contractorFields.feeDay.optional(),
  paysTo: contractorFields.paysTo.default('emp'),
  tariff: ContractorTariffRequest.nullable().default(null),
  // Без поля — контрагент без отчётов, как до формы 2.09 (docs/decisions.md п. А-5).
  reports: z.array(ContractorNewReport).max(300).optional(),
  reportsForced: z.array(Code).max(300).default([]),
  // Создание «Из свидетельства и выписки» (задача 2.17): документы окна прикрепятся к контрагенту.
  regdocs: ContractorRegdocs.optional(),
  /** «Создать контрагента» из обращения с сайта (доработки 20.12.2026, сайт П8): номер обращения. */
  siteAppealId: Uuid.optional(),
  /** Форма заполнена из разговора с ИИ (доработки 25.12.2026, П15): какую строку предложения закрыть. */
  aiLine: AiLineRef.optional(),
  /**
   * «Обязательно требовать прикрепления при поступлении» и «Обязательно требовать файл при оплате
   * налога» (прототип addCpDlg `nc-needf`, v194 `nc-needpf`): у постоянного при «Учёте оплаты налогов»,
   * второе — ещё при «Файлах в карточках»; иначе сервер их не ставит.
   */
  needReceiptFile: z.boolean().default(false),
  needPayFile: z.boolean().default(false),
  rereg: ReregRequest.optional(),
});
export type CreateContractorRequest = z.input<typeof CreateContractorRequest>;

/**
 * «Изменить» в карточке (прототип editCpDlg): не переданное поле не меняется. Ответственного меняет
 * «Сменить ответственного» (`AssignContractorsRequest`), тариф — журнал тарифов (поток В), статус —
 * приостановка и архив (задача 2.12); «Первый неполный месяц» после создания не меняется. Дата начала
 * обслуживания (у разового — дата первого обращения) исправляется только с причиной `startReason`
 * (прототип v84, `cpStartWhy`): вместе с ней сдвигается начало первого периода обслуживания.
 */
export const UpdateContractorRequest = z
  .object(contractorFields)
  .omit({ firstMonthMode: true })
  .partial()
  .extend({
    version: RecordVersion,
    startReason: z.string().trim().max(START_REASON_MAX).optional(),
    /**
     * «Действует с» (доработки 26.12.2026, П5): месяц режима, формы, УГНС, размера бизнеса и льгот этого
     * сохранения; остальные поля меняются сейчас. Нет — сейчас.
     */
    since: YearMonth.optional(),
    /** Изменяемая запланированная перемена. */
    planId: Uuid.optional(),
  });
export type UpdateContractorRequest = z.infer<typeof UpdateContractorRequest>;

/**
 * Тариф Соцфонда словами (прототип sfState, sfCardKv): нужен ли (постоянный контрагент с наёмными
 * сотрудниками, docs/deviations.md п. А-5), признаки, выбранный тариф, тариф по условиям с причинами, `bad` — выбранный
 * не совпадает с условиями (`badWhy` — почему), `ask` — «Тариф под вопросом».
 */
export const ContractorSocfund = z.object({
  needed: z.boolean(),
  flags: z.object({
    pay: z.enum(SOCFUND_PAYS).nullable(),
    registry: z.boolean().nullable(),
    confirmed: z.boolean().nullable(),
    gov: z.boolean().nullable(),
  }),
  tariff: z
    .object({
      id: z.enum(SOCFUND_TARIFFS),
      short: z.string(),
      title: z.string(),
      total: z.string(),
      manual: z.boolean(),
      reason: z.string().nullable(),
    })
    .nullable(),
  auto: z
    .object({
      id: z.enum(SOCFUND_TARIFFS).nullable(),
      short: z.string(),
      total: z.string(),
      why: z.array(z.string()),
      miss: z.array(z.string()),
      warn: z.array(z.string()),
    })
    .nullable(),
  bad: z.boolean(),
  badWhy: z.string(),
  ask: z.boolean(),
  /** Подсказка юрлицу с наличной зарплатой (прототип v82 sfCashWarn); '' — нет. */
  cashHint: z.string(),
});
export type ContractorSocfund = z.infer<typeof ContractorSocfund>;

/** Сверка с ГКЭД словами (как в форме и карточке, `gkedCheckTexts`). */
export const ContractorGkedNotes = z.object({
  /** Режим нельзя применять: контрагент не сохраняется. */
  block: z.array(z.string()),
  /** Замечания по режимам: вопросы с подтверждением, «не подходит», «не применяется к …». */
  regime: z.array(z.string()),
  benefits: z.array(z.string()),
  /** Подсказка ставки единого налога. */
  rate: z.array(z.string()),
  /** Назначенные виды отчётов, которые не подходят по ГКЭД. */
  types: z.array(z.string()),
  /** Коды, которые больше не действуют. */
  off: z.array(z.string()),
  /** Есть вопрос о праве на режим, на который ещё не ответили (нужно «Подтверждаю»). */
  confirmNeeded: z.boolean(),
  /** Вопрос группы кода («Оказывает услуги интернета?»); пусто — общий «Подтверждаю». */
  ask: z.string(),
  /**
   * Окно «Проверьте право на режим «…»» с текстом и кнопкой — у сверки для формы, пока нужен ответ;
   * в карточке — null.
   */
  confirm: z.object({ title: z.string(), text: z.string(), ok: z.string() }).nullable(),
});
export type ContractorGkedNotes = z.infer<typeof ContractorGkedNotes>;

/**
 * Место учёта контрагента (доработки 11.12.2026, места учёта, П1; прототип v208 `plKv`): УГНС, район для метки
 * отчёта, название, «с» и «по» месяц, виды и их короткие названия («Сдаёт здесь: …»), закрыто ли.
 */
export const ContractorPlace = z.object({
  id: Uuid,
  taxOffice: Named,
  area: z.string(),
  name: z.string(),
  from: YearMonth,
  to: YearMonth.nullable(),
  types: z.array(z.string()),
  typesText: z.string(),
  closed: z.boolean(),
  version: RecordVersion,
});
export type ContractorPlace = z.infer<typeof ContractorPlace>;

/** Назначенный вид, который сдаётся по месту учёта: галочка окна места (`yes` — стоит сразу). */
export const ContractorPlaceType = z.object({
  code: z.string(),
  name: z.string(),
  short: z.string(),
  byPlace: z.enum(['yes', 'opt']),
});
export type ContractorPlaceType = z.infer<typeof ContractorPlaceType>;

/** «Сохранить» в окне места учёта; у правки — версия места. */
export const SaveContractorPlaceRequest = z.strictObject({
  taxOffice: z.string().max(100),
  name: z.string().max(200),
  from: YearMonth,
  to: YearMonth.nullable(),
  types: z.array(z.string().max(40)).max(60),
  version: RecordVersion.optional(),
  /** «Создать отчёты и за прошлые периоды» (доработки 11.12.2026, места учёта, П3; прототип v210 `#pl-past`). */
  past: z.boolean().optional(),
});
export type SaveContractorPlaceRequest = z.infer<typeof SaveContractorPlaceRequest>;

/** Блок «Прошлые периоды» окна места учёта: что создаст галочка при этих «с», «по» и видах (П3). */
export const ContractorPlacePastQuery = z.object({
  from: YearMonth,
  to: YearMonth.optional(),
  /** Виды через запятую. */
  types: z.string().max(2000).optional(),
  /** Место, которое правят; пусто — новое. */
  placeId: Uuid.optional(),
});
export const ContractorPlacePast = z.object({
  items: z.array(
    z.object({
      typeCode: z.string(),
      typeShort: z.string(),
      period: z.string(),
      due: IsoDate,
      overdue: z.boolean(),
    }),
  ),
});
export type ContractorPlacePast = z.infer<typeof ContractorPlacePast>;

/** Ответ: сколько отчётов места создано и сколько получили «Не требуется». */
export const ContractorPlaceSaved = z.object({
  placeId: Uuid,
  created: z.number().int().nonnegative(),
  notRequired: z.number().int().nonnegative(),
});
export type ContractorPlaceSaved = z.infer<typeof ContractorPlaceSaved>;

/** Карточка контрагента (прототип modules/contractor-card.js, вкладка «Основное»). */
export const Contractor = z.object({
  id: Uuid,
  name: z.string(),
  inn: z.string(),
  phone: z.string(),
  /** Телефон по маске справочника «Коды телефонов»: «+996 505 890 076». */
  phoneText: z.string(),
  kind: z.enum(CONTRACTOR_KINDS),
  /**
   * С какого месяца разовый, если переведён из постоянных (доработки 25.12.2026, часть 2, П2): у него остаются вкладки
   * «Обслуживание» и «Показатели» за прежние месяцы. null — постоянный или разовый с самого начала.
   */
  oneOffSince: YearMonth.nullable(),
  form: Named.extend({ declarationFor: z.enum(['org', 'ip']) }),
  regime: Named.nullable(),
  regime2: Named.nullable(),
  /**
   * «Режим «…» не подходит импортёру (ст. … НК). Проверьте режим или основание» (доработки 19.12.2026, П10;
   * прототип v211 regWarn): жёлтая плашка рядом с режимом; нет — предупреждения нет.
   */
  regimeWarning: z.string().nullable().optional(),
  gked: Named.nullable(),
  gkedExtra: z.array(Named),
  taxOffice: Named.nullable(),
  bizSize: z.enum(BIZ_SIZES),
  /** `byOffice` — статус ставит УГНС контрагента: метка «по УГНС». */
  benefits: z.array(
    Named.extend({
      validFrom: IsoDate.nullable(),
      validTo: IsoDate.nullable(),
      byOffice: z.boolean(),
    }),
  ),
  bases: z.array(Named),
  /** null — нет ответственного (после блокировки сотрудника): контрагент подсвечивается. */
  responsible: z.object({ id: Uuid, shortName: z.string(), active: z.boolean() }).nullable(),
  head: z.string(),
  contact: z.string(),
  contractNo: z.string(),
  contractDate: IsoDate.nullable(),
  note: z.string(),
  registration: ContractorRegistration,
  startDate: IsoDate,
  /** День оплаты и «Первый неполный месяц»; null — нет права «Видеть плату за обслуживание». */
  firstMonthMode: z.enum(FIRST_MONTH_MODES).nullable(),
  feeDay: z.number().int().nullable(),
  paysTo: z.enum(PAYS_TO),
  /** «Файл при поступлении»: поступление нельзя сохранить без файла (задача 2.19). */
  needReceiptFile: z.boolean(),
  /**
   * «Файл при оплате налога»: оплату налога по отчётам нельзя отметить без файла (доработки 05.12.2026).
   */
  needPayFile: z.boolean(),
  /**
   * Создан «Из свидетельства и выписки» с документами (задача 2.17; прототип `c.regFiles`): подпись у
   * блока «Регистрационные данные».
   */
  regdocs: z.boolean(),
  /** «Платит одной суммой» (задача 2.21); null — нет права «Видеть плату за обслуживание». */
  oneSum: z.boolean().nullable(),
  serviceStatus: z.enum(SERVICE_STATUSES),
  /** Действующая ставка обслуживания; null — нет ставки или нет права «Видеть плату за обслуживание». */
  tariff: z
    .object({ amount: Tyiyn, period: z.enum(TARIFF_PERIODS), validFrom: IsoDate })
    .nullable(),
  /** Кто и когда подтвердил право на режим по ГКЭД (жёлтая отметка в карточке). */
  gkedConfirmation: z
    .object({ by: z.string(), employeeId: Uuid, at: IsoDate, ask: z.string() })
    .nullable(),
  gkedNotes: ContractorGkedNotes,
  socfund: ContractorSocfund,
  /** Просроченных отчётов (у приостановленного — 0): в подписи карточки и на вкладке «Отчёты к сдаче». */
  overdue: z.number().int().nonnegative(),
  /** Есть отчёты: «Удалить» недоступно, только «В архив». */
  hasReports: z.boolean(),
  /** Уже перерегистрирован: есть новая карточка (версия 223, П6). */
  reregistered: z.boolean(),
  /** Дополнительные места учёта (основное — `taxOffice`); нет — пустой список. */
  places: z.array(ContractorPlace).optional(),
  /** Назначенные виды, которые сдаются по месту учёта (окно места). */
  placeTypes: z.array(ContractorPlaceType).optional(),
  audit: RecordAudit,
  version: RecordVersion,
});
export type Contractor = z.infer<typeof Contractor>;

/**
 * Ответ на создание и «Изменить»: карточка, уведомления «Отмечен статус «…» по УГНС» и у скольких
 * несданных отчётов статусы изменили срок (уведомление «Сроки по статусу изменены у N отчётов»).
 */
/** Что открыть после сохранения: подбор отчётов перемены или «Проверьте отчёты». */
export const SinceSaved = z.object({
  mode: z.enum(['plan', 'past']),
  month: YearMonth,
  planId: Uuid.nullable(),
  inside: z.array(z.string()),
  made: z.array(z.object({ id: Uuid, title: z.string(), dueDate: IsoDate, status: z.string() })),
  /** Сколько созданных отчётов сотруднику не видно. */
  hidden: z.number().int().nonnegative(),
});
export type SinceSaved = z.infer<typeof SinceSaved>;

export const ContractorSaved = Contractor.extend({
  notices: z.array(z.string()),
  redued: z.number().int().nonnegative(),
  since: SinceSaved.nullable().default(null),
});
export type ContractorSaved = z.infer<typeof ContractorSaved>;

/** Ответ на создание: ещё и сколько отчётов создано («Контрагент добавлен, отчётов создано: N»). */
export const ReregDone = z.object({
  id: Uuid,
  name: z.string(),
  /** Старая карточка уже в архиве; иначе уйдёт туда после `till`. */
  archived: z.boolean(),
  till: YearMonth,
});
export type ReregDone = z.infer<typeof ReregDone>;

export const ContractorCreated = ContractorSaved.extend({
  reportsCreated: z.number().int().nonnegative(),
  /** Что стало со старой карточкой — у перерегистрации. */
  rereg: ReregDone.nullable().default(null),
});
export type ContractorCreated = z.infer<typeof ContractorCreated>;

/** Строка списка контрагентов (прототип cpCols): тексты, как в столбцах экрана. */
export const ContractorRow = z.object({
  id: Uuid,
  name: z.string(),
  inn: z.string(),
  phone: z.string(),
  phoneText: z.string(),
  kind: z.enum(CONTRACTOR_KINDS),
  form: z.string(),
  regime: z.string().nullable(),
  regimeCode: z.string().nullable(),
  regime2: z.string().nullable(),
  /**
   * Режим не подходит импортёру или экспортёру — текст подсказки у значка ⚠ (доработки 19.12.2026, П10);
   * нет — предупреждения нет.
   */
  regimeWarning: z.string().nullable().optional(),
  benefits: z.string().nullable(),
  gked: Named.nullable(),
  gkedExtra: z.string().nullable(),
  taxOffice: z.string().nullable(),
  serviceStatus: z.enum(SERVICE_STATUSES),
  responsible: z.object({ id: Uuid, shortName: z.string() }).nullable(),
  startDate: IsoDate,
  contractNo: z.string(),
  contractDate: IsoDate.nullable(),
  head: z.string(),
  contact: z.string(),
  /** «Договор до» действующего договора и «Договор заканчивается» (доработки 26.12.2026, П10). */
  contractEnds: IsoDate.nullable(),
  contractSoon: z.boolean(),
  /** Почта основного контакта. */
  contactEmail: z.string(),
  /** «Примечание» — скрытый столбец (доработки 20.12.2026, П5; прототип v214 cpCols `note`). */
  note: z.string(),
  /** null — нет ставки или нет права «Видеть плату за обслуживание». */
  /**
   * Действующая ставка, а без неё — ближайшая будущая (`from` — её месяц, прототип `cpCols`: «/ мес с января
   * 2027»); null — ставки нет или нет права «Видеть плату за обслуживание».
   */
  tariff: z.object({ amount: Tyiyn, period: z.enum(TARIFF_PERIODS), from: YearMonth }).nullable(),
  /** Долг за обслуживание (задача 2.21); null — нет права «Видеть плату за обслуживание». */
  feeDebt: Tyiyn.nullable(),
  /**
   * Досчитано задним числом, срок оплаты впереди (доработки 10.12.2026, блок 2, пункт 6): в столбце долга,
   * но не красное; null — нет права «Видеть плату за обслуживание».
   */
  feeSoon: Tyiyn.nullable(),
  /**
   * Есть начисления за обслуживание — хотя бы одно больше 0 (прототип `feeAccOk`: пункт «Принять оплату
   * за обслуживание» в меню строки); null — нет права «Видеть плату за обслуживание».
   */
  feeCharged: z.boolean().nullable(),
  /** Аванс за обслуживание: «Вернуть аванс» в меню строки (версия 223, П8); null — плата не видна. */
  feeAdvance: Tyiyn.nullable(),
  /**
   * «Свободный остаток» (аудит 06.12, Н-98): только в списке, при «Учёте оплаты налогов» и праве «Деньги
   * контрагентов», в области «Финансовых операций»; иначе null.
   */
  free: Tyiyn.nullable().optional(),
  /**
   * Неоплаченные налоги архивного (версия 223, П1): «Поступление денег» в меню строки; права и область — как
   * у `free`; у остальных — null.
   */
  taxOwed: Tyiyn.nullable().optional(),
  /** «Платит одной суммой». */
  oneSum: z.boolean(),
  /** «Файл к поступлению обязателен». */
  needReceiptFile: z.boolean(),
  /** «Файл к оплате налога обязателен» (доработки 05.12.2026). */
  needPayFile: z.boolean(),
  /**
   * Тариф Соцфонда: выбранный кратко (`id` null — «Не определён») и «Тариф под вопросом» (не определён
   * или выбран вручную вопреки условиям); null — тариф контрагенту не нужен.
   */
  socfund: z
    .object({
      id: z.enum(SOCFUND_TARIFFS).nullable(),
      short: z.string(),
      total: z.string(),
      ask: z.boolean(),
    })
    .nullable(),
  /** Просроченных отчётов (у приостановленного — 0). */
  overdue: z.number().int().nonnegative(),
  /** Незавершённых отчётов: ещё не сданы и не «Не требуется». */
  openReports: z.number().int().nonnegative(),
  /** Видов отчётов: действующие назначения. */
  reportTypes: z.number().int().nonnegative(),
  /**
   * Аудит полей (доработки 20.12.2026, П5; прототип v214 cpCols): размер бизнеса, отчётов всего (без «Не
   * требуется»), сдано в этом месяце, ближайший срок несданного; null — модуль выключен или нет права.
   */
  bizSize: z.enum(BIZ_SIZES),
  reportsAll: z.number().int().nonnegative(),
  reportsDone: z.number().int().nonnegative(),
  nextDue: IsoDate.nullable(),
  tasksOpen: z.number().int().nonnegative().nullable(),
  projectsCount: z.number().int().nonnegative().nullable(),
  filesCount: z.number().int().nonnegative().nullable(),
  pageOn: z.boolean().nullable(),
  telegramOn: z.boolean().nullable(),
  /** Есть отчёты: «Удалить» недоступно, только «В архив». */
  hasReports: z.boolean(),
  /** Уже перерегистрирован: есть новая карточка (версия 223, П6). */
  reregistered: z.boolean(),
  /**
   * Обслуживание для пунктов меню строки (правила `serviceMenu`): периоды, идущий месяц по Бишкеку и
   * запланированное.
   */
  service: z.object({
    periods: z.array(z.object({ from: YearMonth, to: YearMonth.nullable() })),
    month: YearMonth,
    plannedPause: z.object({ from: YearMonth, resume: YearMonth.nullable() }).nullable(),
    plannedResume: YearMonth.nullable(),
  }),
  /** Когда и кто поставил нынешний статус обслуживания; без смен — создание контрагента. */
  serviceSince: z.object({ at: z.iso.datetime(), by: z.string().nullable() }),
  audit: RecordAudit,
  version: RecordVersion,
});
export type ContractorRow = z.infer<typeof ContractorRow>;

/** Страница списка контрагентов: сортировка, страницы, фильтры и группы — на сервере. */
export const ContractorList = listPageSchema(ContractorRow);
export type ContractorList = z.infer<typeof ContractorList>;

/** Вкладка списка (прототип cpsTabs): «Все» и «Мои контрагенты». */
/** Вкладка списка: «Все», «Мои контрагенты», «Должники» (задача 2.21: только тем, кто видит плату). */
export const ContractorTabParam = z.object({
  tab: z.enum(['all', 'mine', 'debtors']).default('all'),
});

/** Счётчики вкладок: в области, свои и должники (null — плата не видна); без архива. */
export const ContractorTabCounts = z.object({
  all: z.number().int().nonnegative(),
  mine: z.number().int().nonnegative(),
  debtors: z.number().int().nonnegative().nullable(),
});
export type ContractorTabCounts = z.infer<typeof ContractorTabCounts>;

/**
 * Итоги плашек списка (прототип renderCps) в области сотрудника: кроме «В архиве» — без архивных;
 * `kpiMissing` null — плашки «Не заполнены показатели» нет (функция выключена или нет права).
 */
export const ContractorSummary = z.object({
  active: z.number().int().nonnegative(),
  noResponsible: z.number().int().nonnegative(),
  withOverdue: z.number().int().nonnegative(),
  noGked: z.number().int().nonnegative(),
  socfundAsk: z.number().int().nonnegative(),
  /** «Режим не подходит» импортёру или экспортёру (доработки 19.12.2026, П10): плашка видна, когда больше 0. */
  regimeWarn: z.number().int().nonnegative(),
  kpiMissing: z.number().int().nonnegative().nullable(),
  /** «Договор заканчивается» (доработки 26.12.2026, П10): плашка видна, когда больше 0. */
  contractSoon: z.number().int().nonnegative(),
  /** Контрагенты того, кого сотрудник сегодня замещает (версия 223, П4). */
  acting: z.number().int().nonnegative(),
  paused: z.number().int().nonnegative(),
  oneoff: z.number().int().nonnegative(),
  archived: z.number().int().nonnegative(),
  /**
   * Плашка «Должники» (задача 2.21): контрагентов с долгом за обслуживание и сумма долгов; null —
   * плата не видна.
   */
  debtors: z.object({ count: z.number().int().nonnegative(), sum: Tyiyn }).nullable(),
  /** Плашка «В архиве с долгом» (версия 223, П1): только когда есть; null — плата не видна. */
  archivedDebtors: z.object({ count: z.number().int().nonnegative(), sum: Tyiyn }).nullable(),
  /**
   * «Без стоимости обслуживания» (доработки 10.12.2026, блок 1, пункт 2): постоянные не в архиве без ставок;
   * null — плата не видна.
   */
  noFee: z.number().int().nonnegative().nullable(),
  /** Область «Все контрагенты» («вся организация» под «На обслуживании»). */
  scopeAll: z.boolean(),
  /**
   * В организации ещё нет ни одного контрагента, архивные тоже считаются, — при любой области
   * сотрудника (прототип ui/empty.js `firstEmpty`: `!CPS.length`): пустой список показывает первый вход.
   */
  orgEmpty: z.boolean(),
});
export type ContractorSummary = z.infer<typeof ContractorSummary>;

/**
 * Вкладка «История» карточки контрагента: записи самого контрагента, его назначений, отчётов, задач и
 * страницы — от новых к старым; `subject` — «НДС 09.2026» у отчёта, вид у назначения, название задачи;
 * `names` — названия сотрудников и справочных кодов из «было → стало».
 */
export const ContractorHistory = z.object({
  items: z.array(
    z.object({
      id: z.number().int(),
      at: z.iso.datetime(),
      actor: z.string().nullable(),
      /** `telegram` — сделано в чате бота («через Telegram»). */
      via: z.enum(CHANGE_VIA).nullable().optional(),
      entity: z.string(),
      action: z.string(),
      reason: z.string().nullable(),
      changes: z.array(
        z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() }),
      ),
      subject: z.string().nullable(),
    }),
  ),
  names: z.record(z.string(), z.string()),
});
export type ContractorHistory = z.infer<typeof ContractorHistory>;

/** «Назначить ответственного» одному или нескольким контрагентам (прототип respDlg). */
export const AssignContractorsRequest = z.object({
  ids: z.array(Uuid).min(1).max(5000),
  responsibleEmployeeId: Uuid,
});
export type AssignContractorsRequest = z.infer<typeof AssignContractorsRequest>;

/** Сколько контрагентов получили нового ответственного (тот же ответственный — без изменений). */
export const AssignContractorsResult = z.object({ changed: z.number().int().nonnegative() });
export type AssignContractorsResult = z.infer<typeof AssignContractorsResult>;

/**
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`): значения окна (нет параметра — «Не менять»), «Приостановить с месяца» и `apply` —
 * записать (без него — только «Что изменится»).
 */
/** Месяц параметров оплаты: `ГГГГ-ММ` не раньше 2000 года. */
const ParamMonth = YearMonth.refine((m) => m >= '2000-01', 'Месяц — ГГГГ-ММ');
/** Сумма параметров оплаты: 0 или больше, не больше предела денег. */
const ParamAmount = Tyiyn.refine((v) => v >= 0 && v <= MONEY_AMOUNT_MAX, 'Неверная сумма');

/**
 * Причина окна «Изменить параметры» — одна на всех выбранных (доработки 10.12.2026, блок 1, пункт 4): не
 * длиннее причины даты начала, ставки и отметки месяца.
 */
export const CP_PARAMS_REASON_MAX = Math.min(
  START_REASON_MAX,
  FEE_MARK_REASON_MAX,
  OP_REASON_MAX,
  MONEY_NOTE_MAX,
);

/** Код значения справочника. */
const ParamCode = z.string().trim().min(1).max(40).refine(noNul);

export const CpBulkParamsRequest = z
  .strictObject({
    ids: z
      .array(Uuid)
      .min(1)
      .max(CP_PARAMS_MAX)
      .refine((ids) => new Set(ids).size === ids.length, 'Контрагенты без повторов'),
    values: z
      .strictObject({
        pays: z.enum(PAYS_TO).optional(),
        one: z.boolean().optional(),
        needf: z.boolean().optional(),
        needpf: z.boolean().optional(),
        page: z.enum(['on', 'off']).optional(),
        svc: z.enum(['pause', 'resume']).optional(),
        resp: Uuid.optional(),
        // Параметры оплаты (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs`).
        start: IsoDate.optional(),
        fee: z
          .strictObject({
            amount: ParamAmount,
            period: z.enum(TARIFF_PERIODS),
            from: ParamMonth,
            only: z.boolean(),
            fromStart: z.boolean(),
          })
          .optional(),
        first: z.enum(FIRST_MONTH_MODES).optional(),
        fday: z.number().int().min(FEE_DAY_MIN).max(FEE_DAY_MAX).optional(),
        // Галочки «Отчёты этого месяца» (доработки 11.12.2026, П1–П3; прототип v209 `cpFeeDefs.off`).
        off: z
          .strictObject({
            month: ParamMonth,
            on: z.boolean(),
            reports: z.boolean().optional(),
            drop: z.boolean().optional(),
          })
          .optional(),
        own: z.strictObject({ month: ParamMonth, amount: ParamAmount.nullable() }).optional(),
        // Сведения с «Действует с» (доработки 26.12.2026, П5; прототип v223 `cpInfoDefs`): '-' — режим «Не указан».
        regime: ParamCode.optional(),
        form: ParamCode.optional(),
        office: ParamCode.optional(),
        size: z.enum(BIZ_SIZES).optional(),
        benOn: ParamCode.optional(),
        benOff: ParamCode.optional(),
      })
      .refine((v) => Object.values(v).some((x) => x !== undefined), 'Выберите, что изменить'),
    /** «Приостановить с месяца» — только у «Обслуживание: приостановить». */
    month: YearMonth.optional(),
    /** «Действует с» — у режима, формы, УГНС, размера бизнеса и льгот; без него — сейчас. */
    since: YearMonth.optional(),
    /** «Причина» — одна на всех выбранных; обязательна, когда меняются деньги за прошлое или дата начала. */
    reason: z.string().trim().max(CP_PARAMS_REASON_MAX).refine(noNul).default(''),
    apply: z.boolean(),
    /**
     * Отпечаток шага «Проверьте, что изменится», который видел пользователь (`check` ответа «Далее»): у
     * «Применить» сервер считает заново и при другом отпечатке ничего не пишет, а отвечает новым шагом с
     * `stale` (доработки 10.12.2026, блок 4, пункт 3: «данные изменились»).
     */
    check: z.string().max(128).optional(),
  })
  .refine((b) => b.values.svc !== 'pause' || b.month !== undefined, {
    path: ['month'],
    message: 'Месяц приостановки',
  });
export type CpBulkParamsRequest = z.input<typeof CpBulkParamsRequest>;

/**
 * «Что изменится» и итог: сколько выбрано, скольким контрагентам что-то изменится (изменилось — у
 * `applied`), строки по параметрам и пропущенные с причиной (прототип `plan`).
 */
export const CpBulkParamsResult = z.object({
  selected: z.number().int().nonnegative(),
  changed: z.number().int().nonnegative(),
  counts: z.array(z.object({ param: z.enum(CP_PARAMS), n: z.number().int().nonnegative() })),
  skipped: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      param: z.enum(CP_PARAMS),
      reason: z.enum(CP_PARAM_SKIPS),
      /** Подстановки текста пропуска параметров оплаты: месяц, отчёт и дата его сдачи. */
      month: YearMonth.optional(),
      report: z.string().optional(),
      date: IsoDate.optional(),
      /** Почему сведения не подходят контрагенту (`blocked`). */
      text: z.string().optional(),
    }),
  ),
  /**
   * «По контрагентам» (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `rowsM`): первые 200 контрагентов,
   * у которых меняются дата начала, ставка, месяц без обслуживания или своя сумма, — что было: дата начала,
   * ставка с выбранного месяца (null — её не было), начисление месяца своей суммы; долг за обслуживание до и
   * после. Суммы — только тому, кто видит плату за обслуживание.
   */
  rows: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      /** Параметры со строкой «Было → станет», которые у него меняются. */
      params: z.array(z.enum(CP_PARAMS)),
      start: IsoDate.optional(),
      tariff: Tyiyn.nullable().optional(),
      own: Tyiyn.optional(),
      /** Сведения: «было → станет» словами. */
      info: z
        .array(z.object({ param: z.enum(CP_PARAMS), was: z.string(), now: z.string() }))
        .optional(),
      debt: z.object({ before: Tyiyn, after: Tyiyn }).optional(),
      /**
       * «Месяц без обслуживания» с «Не создавать отчёты за этот месяц» (доработки 19.12.2026, П1; прототип v209
       * `feeOffSplit`): сколько отчётов месяца удалится и сколько получат «Не требуется».
       */
      off: z
        .object({ drop: z.number().int().nonnegative(), na: z.number().int().nonnegative() })
        .optional(),
    }),
  ),
  /** Сколько всего контрагентов в «По контрагентам». */
  rowsTotal: z.number().int().nonnegative(),
  /**
   * «Деньги» (прототип `grow`, `fall`, `adv`, `nd`): у «Далее» с параметрами, которые меняют начисления, — тому,
   * кто видит плату за обслуживание; иначе null.
   */
  money: z
    .object({
      grow: Tyiyn,
      fall: Tyiyn,
      advance: Tyiyn,
      newDebt: z.number().int().nonnegative(),
      late: z.boolean(),
    })
    .nullable(),
  applied: z.boolean(),
  /** Отпечаток шага «Проверьте, что изменится» — его возвращает «Применить». */
  check: z.string(),
  /** Данные изменились после шага проверки: ничего не записано, в ответе — шаг заново. */
  stale: z.boolean().optional(),
});
export type CpBulkParamsResult = z.infer<typeof CpBulkParamsResult>;

/** Номера выбранных без повторов — в порядке списка «Контрагенты» на момент открытия окна. */
const FillIds = z
  .array(Uuid)
  .min(1)
  .max(CP_FILL_MAX)
  .refine((ids) => new Set(ids).size === ids.length, 'Контрагенты без повторов');

/**
 * «Заполнить по списку» (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3; прототип v202 `cpFillDlg`):
 * текущие значения выбранных для серого текста ячеек и проверки ввода.
 */
export const CpBulkFillCurrentRequest = z.strictObject({ ids: FillIds });
export type CpBulkFillCurrentRequest = z.infer<typeof CpBulkFillCurrentRequest>;

const FillRate = z.object({ amount: Tyiyn, period: z.enum(TARIFF_PERIODS), from: YearMonth });

/**
 * Текущие значения: плата (журнал тарифов, день оплаты, когда завели, галочка «до заведения») — только тому,
 * кто видит плату за обслуживание при включённой «Плате за обслуживание», иначе null.
 */
export const CpBulkFillCurrent = z.object({
  rows: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      inn: z.string(),
      archived: z.boolean(),
      oneOff: z.boolean(),
      start: IsoDate,
      phone: z.string(),
      head: z.string(),
      contact: z.string(),
      note: z.string(),
      contractNo: z.string(),
      contractDate: IsoDate.nullable(),
      fee: z
        .object({
          tariffs: z.array(FillRate),
          feeDay: z.number().int(),
          createdOn: IsoDate,
          fromStart: z.boolean(),
        })
        .nullable(),
    }),
  ),
});
export type CpBulkFillCurrent = z.infer<typeof CpBulkFillCurrent>;

/** Значения строки окна, уже разобранные: нет поля — «не менять» (пустая ячейка). */
export const CpBulkFillRow = z.strictObject({
  id: Uuid,
  fee: z
    .strictObject({ amount: ParamAmount, period: z.enum(TARIFF_PERIODS), from: ParamMonth })
    .optional(),
  fday: z.number().int().min(FEE_DAY_MIN).max(FEE_DAY_MAX).optional(),
  start: IsoDate.optional(),
  phone: z
    .string()
    .regex(/^\+\d{6,15}$/)
    .optional(),
  head: Text(CONTRACTOR_TEXT_MAX.person).optional(),
  contact: Text(CONTRACTOR_TEXT_MAX.person).optional(),
  note: Text(CONTRACTOR_TEXT_MAX.note).optional(),
  contractNo: Text(CONTRACTOR_TEXT_MAX.contractNo).optional(),
  contractDate: IsoDate.optional(),
});
export type CpBulkFillRow = z.infer<typeof CpBulkFillRow>;

export const CpBulkFillRequest = z
  .strictObject({
    ids: FillIds,
    rows: z.array(CpBulkFillRow).max(CP_FILL_MAX),
    /** «Начислить и за месяцы до заведения в программе» — всем выбранным, у кого начало раньше. */
    fromStart: z.boolean().default(false),
    /** «Причина» — одна на всё окно; обязательна, когда меняется дата начала или ставка за прошлое. */
    reason: z.string().trim().max(CP_PARAMS_REASON_MAX).refine(noNul).default(''),
    /** Столбцы, включённые в окне: по ним — причина пропуска архивного и разового (прототип `cols()`). */
    cols: z.array(z.enum(CP_FILL_COLS)).max(CP_FILL_COLS.length).optional(),
    apply: z.boolean(),
    /** Отпечаток шага «Проверьте, что изменится» (как у «Изменить параметры»). */
    check: z.string().max(128).optional(),
  })
  .refine(
    (b) => {
      const ids = new Set(b.ids);
      const seen = new Set<string>();
      return b.rows.every((r) => ids.has(r.id) && !seen.has(r.id) && seen.add(r.id));
    },
    { path: ['rows'], message: 'Строки — только выбранных контрагентов, без повторов' },
  );
export type CpBulkFillRequest = z.input<typeof CpBulkFillRequest>;

/** Строка «было → станет» одного поля. */
export const CpBulkFillLine = z.discriminatedUnion('k', [
  z.object({
    k: z.literal('tariff'),
    amount: Tyiyn,
    period: z.enum(TARIFF_PERIODS),
    from: YearMonth,
    /** Ставка, которая уже была на этот месяц: изменяется она. */
    was: z.object({ amount: Tyiyn, period: z.enum(TARIFF_PERIODS) }).nullable(),
  }),
  z.object({ k: z.literal('fday'), from: z.number().int(), to: z.number().int() }),
  z.object({ k: z.enum(['start', 'contractDate']), from: IsoDate.nullable(), to: IsoDate }),
  z.object({
    k: z.enum(['phone', 'head', 'contact', 'note', 'contractNo']),
    from: z.string(),
    to: z.string(),
  }),
]);
export type CpBulkFillLine = z.infer<typeof CpBulkFillLine>;

/**
 * Шаг «Проверьте, что изменится» и итог (прототип v202 `cpFillDlg`, шаг 2): по каждому контрагенту «было →
 * станет» (первые 200) и долг до и после, «Деньги», «Пропускаются · N» с причиной, неверные ячейки (с ними
 * ничего не записывается и окно возвращается к таблице).
 */
export const CpBulkFillResult = z.object({
  selected: z.number().int().nonnegative(),
  changed: z.number().int().nonnegative(),
  rows: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      lines: z.array(CpBulkFillLine),
      debt: z.object({ before: Tyiyn, after: Tyiyn }).optional(),
    }),
  ),
  rowsTotal: z.number().int().nonnegative(),
  skipped: z.array(
    z.object({ id: Uuid, name: z.string(), reason: z.enum(['archived', 'one_off', 'same']) }),
  ),
  errors: z.array(
    z.object({
      id: Uuid,
      col: z.enum(CP_FILL_COLS),
      code: z.enum([
        'month_early',
        'future',
        'year',
        'start_period',
        'start_paid',
        'start_report',
        'start_limit',
      ]),
      month: YearMonth.optional(),
      report: z.string().optional(),
      date: IsoDate.optional(),
    }),
  ),
  money: CpBulkParamsResult.shape.money,
  applied: z.boolean(),
  check: z.string(),
  stale: z.boolean().optional(),
});
export type CpBulkFillResult = z.infer<typeof CpBulkFillResult>;

/**
 * Значения для формы контрагента: действующие сотрудники для «Ответственный бухгалтер», ответственный
 * по умолчанию (сам сотрудник, если он видит только своих контрагентов), видит ли он плату за
 * обслуживание (`fee`) и включена ли она в организации (`feeOn` — иначе поля нет совсем).
 */
export const ContractorFormOptions = z.object({
  employees: z.array(z.object({ id: Uuid, shortName: z.string() })),
  defaultResponsible: Uuid.nullable(),
  fee: z.boolean(),
  feeOn: z.boolean(),
});
export type ContractorFormOptions = z.infer<typeof ContractorFormOptions>;

/** Окно выбора ГКЭД: код, начало кода или слова названия (прототип gkPickDlg). */
export const GkedSearchQuery = z.object({ q: Text(200).default('') });

/** Найденные подклассы ГКЭД: первые по порядку справочника, путь — коды от секции до класса. */
export const GkedSearchResult = z.object({
  items: z.array(z.object({ code: z.string(), name: z.string(), path: z.array(z.string()) })),
  total: z.number().int().nonnegative(),
});
export type GkedSearchResult = z.infer<typeof GkedSearchResult>;

/**
 * Сверка с ГКЭД для формы (ТЗ: «под полями ГКЭД сразу видны предупреждения»): набранные значения и, у
 * созданного контрагента, его номер — для сохранённого подтверждения.
 */
export const ContractorGkedCheckRequest = z.object({
  contractorId: Uuid.optional(),
  gked: Code.nullable(),
  gkedExtra: z.array(Code).max(200).default([]),
  formCode: Code.nullable(),
  regimeCode: Code.nullable(),
  regime2Code: Code.nullable(),
  benefits: z.array(Code).max(100).default([]),
  /** Назначенные виды отчётов (коды каталога). */
  reportTypes: z.array(Code).max(300).default([]),
});
export type ContractorGkedCheckRequest = z.input<typeof ContractorGkedCheckRequest>;

/**
 * Тариф Соцфонда для формы и окна «Тариф Соцфонда» (прототип sfFields): набранные значения и, у
 * созданного контрагента, его номер — для сохранённого выбора и действующих назначений (STI-161).
 */
export const ContractorSocfundCheckRequest = ContractorSocfundRequest.extend({
  contractorId: Uuid.optional(),
  kind: z.enum(CONTRACTOR_KINDS),
  bases: z.array(Code).max(50).default([]),
  gked: Code.nullable(),
  formCode: Code.nullable(),
  benefits: z.array(Code).max(100).default([]),
});
export type ContractorSocfundCheckRequest = z.input<typeof ContractorSocfundCheckRequest>;

/** Тариф справочника для выбора и «Ставки»: название, ставки одной строкой, предельная база, ставки по фондам. */
export const SocfundTariffInfo = z.object({
  id: z.enum(SOCFUND_TARIFFS),
  title: z.string(),
  short: z.string(),
  total: z.string(),
  rates: z.string(),
  cap: z.string(),
  tariff: TaxTariff,
});
export type SocfundTariffInfo = z.infer<typeof SocfundTariffInfo>;

/**
 * Ответ форме: тариф по набранным значениям (`tariff` — выбранный в форме), нужны ли причина и
 * подтверждение (`manualMismatch`, текст окна — `confirm`), тарифы справочника и пояснение о ГНПФ.
 */
export const ContractorSocfundCheck = ContractorSocfund.extend({
  manualMismatch: z.boolean(),
  confirm: z.string(),
  tariffs: z.array(SocfundTariffInfo),
  gnpf: z.object({ text: z.string(), verifyNote: z.string() }).nullable(),
});
export type ContractorSocfundCheck = z.infer<typeof ContractorSocfundCheck>;

/** Тариф кратко для отчёта STI-161: название, итоговая ставка, ставки одной строкой, предельная база. */
export const SocfundBrief = z.object({
  id: z.enum(SOCFUND_TARIFFS),
  short: z.string(),
  total: z.string(),
  rates: z.string(),
  cap: z.string(),
});
export type SocfundBrief = z.infer<typeof SocfundBrief>;

/** Окно «Тариф Соцфонда» из карточки: признаки, выбор, причина, версия и подтверждение. */
export const SaveContractorSocfundRequest = ContractorSocfundRequest.extend({
  version: RecordVersion,
  confirm: z.boolean().optional(),
});
export type SaveContractorSocfundRequest = z.input<typeof SaveContractorSocfundRequest>;
