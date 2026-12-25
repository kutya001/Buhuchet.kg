import { BIZ_SIZES } from '@buhuchet/domain';
import { z } from 'zod';
import { Uuid } from './common';
import { ContractorRegistration, CreateContractorRequest } from './contractors';

/*
 * Новый контрагент из разговора с ИИ (доработки 25.12.2026, П15; прототип v221 `aiCpPrefill`, `aiCpForm`):
 * форма «Новый контрагент» заполнена из строки предложения, сохраняет её человек.
 */

const Gked = z.object({ code: z.string(), name: z.string() });

/** Чем заполнить форму: значения справочников уже найдены, пустое — чего ИИ не знает. */
export const AiContractorDraft = z.object({
  name: z.string(),
  inn: z.string(),
  /** «+996555100200» или пусто. */
  phone: z.string(),
  formCode: z.string().nullable(),
  regimeCode: z.string().nullable(),
  regime2Code: z.string().nullable(),
  gked: Gked.nullable(),
  gkedExtra: z.array(Gked),
  taxOfficeCode: z.string().nullable(),
  bizSize: z.enum(BIZ_SIZES),
  benefits: z.array(
    z.object({
      code: z.string(),
      validFrom: z.string().nullable(),
      validTo: z.string().nullable(),
    }),
  ),
  bases: z.array(z.string()),
  responsibleEmployeeId: Uuid.nullable(),
  head: z.string(),
  contact: z.string(),
  contractNo: z.string(),
  contractDate: z.string().nullable(),
  note: z.string(),
  registration: ContractorRegistration,
  startDate: z.string(),
});
export type AiContractorDraft = z.infer<typeof AiContractorDraft>;

/** `need.form` строки: черновик и одна ли она. Строку таблицы форма дополняет, одну — создаёт сразу. */
export const AiContractorForm = z.object({ draft: AiContractorDraft, many: z.boolean() });
export type AiContractorForm = z.infer<typeof AiContractorForm>;

/** «Сохранить» в форме строки таблицы: контрагента создаст «Принять». */
export const AiContractorLine = CreateContractorRequest.omit({
  regdocs: true,
  siteAppealId: true,
  aiLine: true,
});
export type AiContractorLine = z.input<typeof AiContractorLine>;

export const AiProposalLineParam = z.object({ id: Uuid, line: Uuid });
