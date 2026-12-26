import {
  CONTACT_EMAIL_MAX,
  CONTACT_NAME_MAX,
  CONTACT_POSITION_MAX,
  CONTRACTOR_TEXT_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Uuid } from './common';
import { Phone } from './staff';

/*
 * Контакты и договоры контрагента списком (доработки 26.12.2026, П10; прототип modules/cp-lists.js). Меняет их
 * только сотрудник с правом «Создавать и изменять контрагентов».
 */

const Text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes('\u0000'));

export const ContractorContact = z.object({
  id: Uuid,
  name: z.string(),
  title: z.string(),
  phone: z.string(),
  /** Номер по маске страны: «+996 555 100 200»; пусто — телефона нет. */
  phoneText: z.string(),
  email: z.string(),
  main: z.boolean(),
  version: RecordVersion,
});
export type ContractorContact = z.infer<typeof ContractorContact>;

export const ContractorContract = z.object({
  id: Uuid,
  no: z.string(),
  signedOn: IsoDate.nullable(),
  endsOn: IsoDate.nullable(),
  current: z.boolean(),
  /** Файл договора; null — нет, удалён или сотрудник не видит файлы. */
  file: z.object({ id: Uuid, name: z.string() }).nullable(),
  version: RecordVersion,
});
export type ContractorContract = z.infer<typeof ContractorContract>;

export const ContractorLists = z.object({
  contacts: z.array(ContractorContact),
  contracts: z.array(ContractorContract),
});
export type ContractorLists = z.infer<typeof ContractorLists>;

export const SaveContactRequest = z.strictObject({
  name: Text(CONTACT_NAME_MAX),
  title: Text(CONTACT_POSITION_MAX),
  phone: Phone,
  email: Text(CONTACT_EMAIL_MAX),
  main: z.boolean(),
  /** У правки — версия строки, которую видел пользователь. */
  version: RecordVersion.optional(),
});
export type SaveContactRequest = z.infer<typeof SaveContactRequest>;

export const SaveContractRequest = z.strictObject({
  no: Text(CONTRACTOR_TEXT_MAX.contractNo),
  signedOn: IsoDate.nullable(),
  endsOn: IsoDate.nullable(),
  current: z.boolean(),
  /** Файл из «Файлов» этого контрагента; не передан — прежний, null — без файла. */
  fileId: Uuid.nullable().optional(),
  version: RecordVersion.optional(),
});
export type SaveContractRequest = z.infer<typeof SaveContractRequest>;

/** Удаление строки списка — с версией, которую видел пользователь. */
export const DeleteListItemQuery = z.object({ version: z.coerce.number().int().positive() });
