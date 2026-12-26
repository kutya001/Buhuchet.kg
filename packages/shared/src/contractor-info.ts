import { BIZ_SIZES, INFO_KINDS } from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Uuid } from './common';
import { UpdateContractorRequest } from './contractors';
import { YearMonth } from './kpi';

/*
 * «Действует с» (доработки 26.12.2026, П5; прототип modules/cp-plan.js): что изменится с месяца, плашки
 * запланированных перемен и журнал «Сведения по месяцам».
 */

const f = UpdateContractorRequest.shape;

/** Сведения, которые меняет окно: только изменённые поля. */
export const ContractorInfoPatch = z.strictObject({
  regimeCode: f.regimeCode,
  regime2Code: f.regime2Code,
  formCode: f.formCode,
  taxOfficeCode: f.taxOfficeCode,
  bizSize: f.bizSize,
  benefits: f.benefits,
});
export type ContractorInfoPatch = z.input<typeof ContractorInfoPatch>;

export const SincePreviewRequest = z.strictObject({
  month: YearMonth,
  fields: ContractorInfoPatch,
  /** Изменяемая перемена: сама себе не мешает. */
  planId: Uuid.optional(),
});
export type SincePreviewRequest = z.input<typeof SincePreviewRequest>;

const Kind = z.enum(INFO_KINDS);
const Other = z.object({ month: YearMonth, value: z.string() }).nullable();

/** Блок «Что изменится» (прототип `cpSinceHtml`). */
export const SincePreview = z.object({
  mode: z.enum(['now', 'plan', 'past']),
  rows: z.array(
    z.object({
      kind: Kind,
      was: z.string(),
      now: z.string(),
      /** «вместо запланированного с …». */
      replaces: Other,
      /** «с … останется запланированное». */
      keeps: Other,
    }),
  ),
  /** Отчёты, внутрь периода которых попала перемена. */
  inside: z.array(z.string()),
  /** Уже созданные отчёты с прошлого месяца. */
  made: z.number().int().nonnegative(),
});
export type SincePreview = z.infer<typeof SincePreview>;

/** Плашка «С января 2027: …». */
export const PlannedChange = z.object({
  id: Uuid,
  month: YearMonth,
  what: z.string(),
  /** «Не применилось: …»; пусто — ждёт своего месяца. */
  problem: z.string(),
  /** «назначить НДС; снять Единый налог»; null — отчёты не выбраны. */
  reportsText: z.string().nullable(),
  reports: z.object({ add: z.array(z.string()), remove: z.array(z.string()) }).nullable(),
  fields: z.object({
    regimeCode: z.string().nullable().optional(),
    regime2Code: z.string().nullable().optional(),
    formCode: z.string().optional(),
    taxOfficeCode: z.string().nullable().optional(),
    bizSize: z.enum(BIZ_SIZES).optional(),
    benefits: z
      .array(
        z.object({
          code: z.string(),
          validFrom: IsoDate.nullable(),
          validTo: IsoDate.nullable(),
        }),
      )
      .optional(),
  }),
  version: RecordVersion,
});
export type PlannedChange = z.infer<typeof PlannedChange>;

/** Вторая карточка после перерегистрации — только тому, кому она доступна. */
export const ReregLink = z.object({ id: Uuid, name: z.string(), archived: z.boolean() });
export type ReregLink = z.infer<typeof ReregLink>;

export const ContractorInfoOut = z.object({
  /** Перерегистрация (П6): «Раньше», «Теперь» и последний месяц, пока карточка ждёт архива. */
  rereg: z.object({
    previous: ReregLink.nullable(),
    next: ReregLink.nullable(),
    closingMonth: YearMonth.nullable(),
  }),
  plans: z.array(PlannedChange),
  /** Сведения изменились с этого месяца, а отчёты не выбраны. */
  waitFrom: YearMonth.nullable(),
  journal: z.array(
    z.object({
      month: YearMonth,
      kind: Kind,
      was: z.string(),
      now: z.string(),
      by: z.string().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});
export type ContractorInfoOut = z.infer<typeof ContractorInfoOut>;

/** Выбор «Подбора отчётов» для перемены: какие виды останутся назначенными с её месяца. */
export const PlannedReportsRequest = z.strictObject({
  assigned: z.array(z.string().max(40)).max(200),
  codes: z.array(z.string().max(40)).max(200),
  version: RecordVersion,
});
export type PlannedReportsRequest = z.input<typeof PlannedReportsRequest>;
