import { PAUSE_REASON_MAX, SERVICE_STATUSES } from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Tyiyn, Uuid } from './common';
import { ContractorSaved, ContractorTariffRequest } from './contractors';
import { FeeImpactResult } from './fees';
import { ArchiveRestItem } from './finance';
import { YearMonth } from './kpi';
import { RollbackReason, StatusHistoryEntry } from './status';

/*
 * Обслуживание контрагента (задача 2.12; ТЗ «Остановка и возобновление обслуживания», «Непостоянные
 * контрагенты»): блок карточки и тела окон «Приостановить», «Возобновить», «Отменить приостановку»,
 * откат приостановки, «В архив», «Вернуть из архива», «Перевести в постоянное обслуживание».
 */

/** Период обслуживания: с месяца по месяц включительно; `to` пусто — обслуживается дальше. */
export const ServicePeriod = z.object({ from: YearMonth, to: YearMonth.nullable() });
export type ServicePeriod = z.infer<typeof ServicePeriod>;

/**
 * Обслуживание для карточки: статус на шкале, периоды («01.2026–10.2026, 05.2027–…»), запланированная
 * приостановка или возобновление, пропущенные месяцы для окна отката и «История статусов». Какие
 * пункты меню показать, считает экран теми же правилами (`serviceMenu` из @buhuchet/domain).
 */
export const ContractorService = z.object({
  id: Uuid,
  kind: z.enum(['regular', 'oneoff']),
  status: z.enum(SERVICE_STATUSES),
  periods: z.array(ServicePeriod),
  periodsText: z.string(),
  /**
   * Месяцы «Без обслуживания» (доработки 10.12.2026, блок 3): после периодов — «; без обслуживания: 11.2026»
   * (прототип v202 `periodsText`).
   */
  offMonths: z.array(YearMonth),
  /** Идущий месяц по Бишкеку: от него правила меню и окон. */
  month: YearMonth,
  plannedPause: z.object({ from: YearMonth, resume: YearMonth.nullable() }).nullable(),
  plannedResume: YearMonth.nullable(),
  /** Пропущенные месяцы действующей приостановки (окно отката); пусто — не приостановлен. */
  skipped: z.array(YearMonth),
  statusHistory: z.array(StatusHistoryEntry),
  version: RecordVersion,
});
export type ContractorService = z.infer<typeof ContractorService>;

/** Причина приостановки: необязательна. */
const PauseReason = z
  .string()
  .trim()
  .max(PAUSE_REASON_MAX)
  .refine((s) => !s.includes('\u0000'));

/**
 * «Приостановить»: с какого месяца, необязательное возобновление и причина. Прошлый месяц (версия 223, П2) — с правом
 * «Менять журнал тарифов» и обязательной причиной; так же у «Возобновить», «В архив» и «Вернуть из архива».
 */
export const PauseServiceRequest = z.strictObject({
  from: YearMonth,
  resume: YearMonth.nullable().default(null),
  reason: PauseReason.default(''),
  version: RecordVersion,
});
export type PauseServiceRequest = z.infer<typeof PauseServiceRequest>;

/** «Возобновить» и «Изменить возобновление»: с какого месяца. */
export const ResumeServiceRequest = z.strictObject({
  from: YearMonth,
  reason: PauseReason.default(''),
  version: RecordVersion,
});
export type ResumeServiceRequest = z.infer<typeof ResumeServiceRequest>;

/** «Отменить приостановку»: только версия окна. */
export const ServiceVersionRequest = z.strictObject({ version: RecordVersion });
export type ServiceVersionRequest = z.infer<typeof ServiceVersionRequest>;

/** «Вернуть из архива»: версия необязательна — форма «Новый контрагент» знает только номер. */
export const UnarchiveContractorRequest = z.strictObject({
  version: RecordVersion.optional(),
  /** «Обслуживать с месяца»; не передан — с идущего. */
  from: YearMonth.optional(),
  reason: PauseReason.default(''),
});
export type UnarchiveContractorRequest = z.infer<typeof UnarchiveContractorRequest>;

/** Откат действующей приостановки: причина и месяцы, за которые досоздать отчёты. */
export const RollbackPauseRequest = z.strictObject({
  reason: RollbackReason,
  fill: z.array(YearMonth).max(120).default([]),
  version: RecordVersion,
});
export type RollbackPauseRequest = z.infer<typeof RollbackPauseRequest>;

/** «Перевести в постоянное обслуживание»: начало, режим и ставка (тому, кто видит плату). */
export const ToRegularRequest = z.strictObject({
  from: YearMonth,
  /** Не передан — режим не меняется; null — «не указан». */
  regimeCode: z.string().trim().min(1).max(60).nullable().optional(),
  tariff: ContractorTariffRequest.strict().optional(),
  /** «Подтверждаю» на вопрос о праве на режим по ГКЭД (как в форме контрагента). */
  gkedConfirm: z.boolean().optional(),
  version: RecordVersion,
});
export type ToRegularRequest = z.infer<typeof ToRegularRequest>;

/** «Перевести в разовые» (доработки 25.12.2026, часть 2, П2): с этого или со следующего месяца, причина. */
export const ToOneoffRequest = z.strictObject({
  from: YearMonth,
  reason: PauseReason.default(''),
  version: RecordVersion,
});
export type ToOneoffRequest = z.infer<typeof ToOneoffRequest>;

/** «Что изменится» в окне «Перевести в разовые»: для каждого месяца, с которого можно перевести. */
export const ToOneoffImpact = z.object({
  options: z.array(
    z.object({
      from: YearMonth,
      /** Отчётов «К сдаче» за месяцы обслуживания останется. */
      left: z.number().int().nonnegative(),
      /** Отчётов за следующие периоды станет «Не требуется». */
      notRequired: z.number().int().nonnegative(),
      /** Перевести с этого месяца нельзя; почему — говорит экран тому, кто видит плату. */
      blocked: z.boolean(),
    }),
  ),
  /** Долг за обслуживание; null — плата не видна. */
  debt: Tyiyn.nullable(),
});
export type ToOneoffImpact = z.infer<typeof ToOneoffImpact>;

/** «В архив» выбранных (из карточки — один): все или никто. */
export const ArchiveContractorsRequest = z.strictObject({
  ids: z.array(Uuid).min(1).max(500),
  /** «Обслуживание закончилось» — последний месяц обслуживания, один на всех; не передан — идущий. */
  end: YearMonth.optional(),
  reason: PauseReason.default(''),
});
export type ArchiveContractorsRequest = z.infer<typeof ArchiveContractorsRequest>;

/** «Что изменится» от действия с обслуживанием (версия 223, П2): действие, месяц и контрагенты (массово — «В архив»). */
export const ServiceImpactRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pause'),
    ids: z.array(Uuid).length(1),
    from: YearMonth,
    resume: YearMonth.nullable().default(null),
  }),
  z.strictObject({ kind: z.literal('resume'), ids: z.array(Uuid).length(1), from: YearMonth }),
  z.strictObject({
    kind: z.literal('archive'),
    ids: z.array(Uuid).min(1).max(500),
    end: YearMonth,
  }),
  z.strictObject({ kind: z.literal('unarchive'), ids: z.array(Uuid).length(1), from: YearMonth }),
]);
export type ServiceImpactRequest = z.input<typeof ServiceImpactRequest>;

/** «Что изменится» по каждому контрагенту; уже архивных у «В архив» в ответе нет. */
export const ServiceImpactResult = z.object({
  items: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      /** Почему с этим месяцем нельзя (код ошибки словаря); null — можно. */
      refusal: z.string().nullable(),
      /** Начисления, долг и аванс; null — плата не видна. */
      fee: FeeImpactResult.omit({ span: true, kept: true }).nullable(),
      notRequired: z.number().int().nonnegative(),
      /** Вернутся «К сдаче» и создадутся. */
      restored: z.number().int().nonnegative(),
      /** Из них со сроком в прошлом. */
      overdue: z.number().int().nonnegative(),
      /** Сданные отчёты этих месяцев: останутся сданными. */
      submitted: z.array(
        z.object({
          id: Uuid,
          type: z.string(),
          period: z.enum(['M', 'Q', 'H', 'Y', 'D']),
          periodStart: IsoDate,
          eventDate: IsoDate.nullable(),
        }),
      ),
    }),
  ),
});
export type ServiceImpactResult = z.infer<typeof ServiceImpactResult>;

/** Перерегистрация (доработки 26.12.2026, П6): `till` — последний месяц старой карточки; null — ещё не выбран. */
export const ReregPreviewRequest = z.strictObject({ till: YearMonth.nullable() });

export const ReregPreview = z.object({
  /** Месяц начала обслуживания старой карточки. */
  start: YearMonth,
  /** Подключённые чаты Telegram: их перенесёт галочка. */
  chats: z.array(z.string()),
  /** «Что изменится у старой карточки»; null — месяц не выбран или не подходит. */
  impact: z
    .object({
      archived: z.boolean(),
      /** Несданные отчёты, которые останутся к сдаче. */
      reports: z.number().int().nonnegative(),
      /** Долг и аванс за обслуживание, деньги на налоги; 0 — нет или не видны. */
      debt: Tyiyn,
      advance: Tyiyn,
      tax: Tyiyn,
      /** Начисления и отчёты, которые изменит архив; null — архив не сейчас. */
      service: ServiceImpactResult.shape.items.element.nullable(),
    })
    .nullable(),
});
export type ReregPreview = z.infer<typeof ReregPreview>;

/** Что действие сделало с отчётами. */
export const ServiceEffect = z.object({
  /** Стали «Не требуется». */
  notRequired: z.number().int().nonnegative(),
  /** Вернулись в «К сдаче». */
  restored: z.number().int().nonnegative(),
  /** Созданы. */
  created: z.number().int().nonnegative(),
  /** Открытых отчётов у контрагента после действия (прототип: «открытых отчётов: N»). */
  open: z.number().int().nonnegative(),
});
export type ServiceEffect = z.infer<typeof ServiceEffect>;

/** Ответ действия с одним контрагентом: обслуживание и что стало с отчётами. */
export const ContractorServiceSaved = z.object({
  service: ContractorService,
  effect: ServiceEffect,
});
export type ContractorServiceSaved = z.infer<typeof ContractorServiceSaved>;

/**
 * «Вернуть из архива»: карточка (`ContractorSaved` — после него форма 2.09 открывает «Изменить»),
 * обслуживание и отчёты.
 */
export const ContractorUnarchived = ContractorSaved.extend({
  service: ContractorService,
  effect: ServiceEffect,
  /** Действующая новая карточка после перерегистрации (версия 223, П6); null — нет или недоступна. */
  nextCard: z.string().nullable().default(null),
});
export type ContractorUnarchived = z.infer<typeof ContractorUnarchived>;

/** «В архив»: сколько отправлено (уже архивные пропущены) и сколько отчётов стали «Не требуется». */
export const ArchiveContractorsResult = z.object({
  archived: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  notRequired: z.number().int().nonnegative(),
  /**
   * Остаток денег у отправленных в архив (задача 2.20; прототип archiveDlg и restDlg): сумма — тому,
   * кто видит деньги контрагентов; строки — тому, кто решает, что с остатком делать. null — остатков
   * нет или они не видны.
   */
  rest: z.object({ total: Tyiyn, items: z.array(ArchiveRestItem).nullable() }).nullable(),
  /** Долг за обслуживание отправленных (версия 223, П1): его можно принять и из архива; null — плата не видна. */
  debt: Tyiyn.nullable(),
});
export type ArchiveContractorsResult = z.infer<typeof ArchiveContractorsResult>;
