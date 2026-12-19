import {
  BIK_ADDRESS_MAX,
  BIK_KINDS,
  BIK_NAME_MAX,
  BIK_NOTE_MAX,
  BIK_STATUSES,
  BIK_SWIFT_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { RecordVersion } from './common';

/*
 * Админка → «Справочники платформы» → «БИК банков» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …»,
 * П5; прототип v107–v108 admin/platform-dicts-bik.js). Поля проверяет правило домена (`bikProblems`) у
 * метода: схема задаёт вид и пределы длины, отказ поля — 400 `bik_invalid` с `details.field` и
 * `details.problem` (`pdicts.bik.err.<поле>.<вид>`).
 */

/** Окно БИК: «Сохранить», «Закрыть БИК» (статус «Закрыт») и «Сделать активным» (статус «Активный»). */
export const BikForm = z.object({
  swift: z.string().max(BIK_SWIFT_MAX),
  kind: z.enum(BIK_KINDS),
  name: z.string().max(BIK_NAME_MAX),
  address: z.string().max(BIK_ADDRESS_MAX),
  status: z.enum(BIK_STATUSES),
  /** «БИК преемника»; пусто — нет. */
  successor: z.string().max(6),
  /** «Банк» — код провайдера; пусто — по «Коду банка в БИК». */
  bankCode: z.string().max(40),
});
export type BikForm = z.infer<typeof BikForm>;

/** Новый БИК: сам БИК задаётся один раз (прототип: на правке поле закрыто). */
export const BikCreate = BikForm.extend({ bik: z.string().max(6) });
export type BikCreate = z.infer<typeof BikCreate>;

export const BikUpdate = BikForm.extend({ version: RecordVersion });
export type BikUpdate = z.infer<typeof BikUpdate>;

export const BikParam = z.object({ bik: z.string().regex(/^\d{6}$/) });

export const AdminBik = z.object({
  bik: z.string(),
  swift: z.string(),
  kind: z.enum(BIK_KINDS),
  name: z.string(),
  address: z.string(),
  status: z.enum(BIK_STATUSES),
  successor: z.string().nullable(),
  bankCode: z.string().nullable(),
  note: z.string().max(BIK_NOTE_MAX),
  version: z.number().int(),
  /** «В реквизитах»: счетов организаций с этим БИК. */
  used: z.number().int().nonnegative(),
});
export type AdminBik = z.infer<typeof AdminBik>;

/** Вкладка целиком: БИК по порядку и провайдеры для столбца «Банк» и окна (с «Кодом банка в БИК»). */
export const AdminBikList = z.object({
  items: z.array(AdminBik),
  banks: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      kind: z.string(),
      bikCode: z.string().nullable(),
      active: z.boolean(),
    }),
  ),
});
export type AdminBikList = z.infer<typeof AdminBikList>;

/** Ответ сохранения: запись и записано ли что-то (без изменений — «Изменений нет»). */
export const BikSaved = z.object({ item: AdminBik, changed: z.boolean() });
export type BikSaved = z.infer<typeof BikSaved>;
