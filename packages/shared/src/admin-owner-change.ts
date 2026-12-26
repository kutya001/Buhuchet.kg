import {
  FULL_NAME_MAX_LENGTH,
  LOGIN_MAX_LENGTH,
  OWNER_CHANGE_REASON_MAX,
  OWNER_PREVIOUS_MODES,
} from '@buhuchet/domain';
import { z } from 'zod';
import { RecordVersion, Uuid } from './common';
import { PhoneCodes } from './staff';

/*
 * Админка → «Организации» → «Сменить владельца» (доработки 25.12.2026, В1–В11; прототип
 * admin/owner-change.js): что нужно окну и сама смена. Только администратор платформы.
 */

const Count = z.number().int().nonnegative();

/** Человек: сколько у него открытых сеансов и действующих подключений ИИ — они закроются. */
const Person = z.object({
  employeeId: Uuid,
  fullName: z.string(),
  login: z.string(),
  version: RecordVersion,
  sessions: Count,
  ai: Count,
});

export const OwnerChangeInfo = z.object({
  org: z.object({
    name: z.string(),
    version: RecordVersion,
    /** «Руководитель» в реквизитах сейчас. */
    head: z.string().nullable(),
  }),
  owner: Person.extend({
    /** Telegram привязан — сообщение о смене придёт. */
    telegram: z.boolean(),
  }),
  /** Действующие сотрудники, кроме владельца, — кто может им стать. */
  staff: z.array(
    Person.extend({
      role: z.string(),
      /** Баланс его счёта, тыйыны: деньги остаются на нём. */
      balance: z.number().int(),
      /** Своего пароля ещё нет: при смене система выдаст новый временный. */
      temporaryPassword: z.boolean(),
    }),
  ),
  /** Роли организации, кроме роли владельца, — для прежнего. */
  roles: z.array(z.object({ id: Uuid, name: z.string() })),
  /** Что числится за владельцем и перейдёт новому при «Отключить». */
  held: z.object({
    contractors: Count,
    reports: Count,
    tasks: Count,
    series: Count,
    projects: Count,
    money: z.number().int(),
  }),
  /** Действующие API-токены и ссылки на дашборды, выданные владельцем. */
  issued: z.object({ tokens: Count, links: Count }),
  phoneCodes: PhoneCodes.shape.items,
});
export type OwnerChangeInfo = z.infer<typeof OwnerChangeInfo>;

export const OwnerChangeRequest = z.object({
  /** Версии, которые видел администратор: изменилась любая — 409 `record_changed`. */
  orgVersion: RecordVersion,
  owner: z.object({ employeeId: Uuid, version: RecordVersion }),
  next: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('employee'), employeeId: Uuid, version: RecordVersion }),
    z.object({
      kind: z.literal('new'),
      fullName: z.string().trim().min(1).max(FULL_NAME_MAX_LENGTH),
      login: z.string().trim().min(1).max(LOGIN_MAX_LENGTH),
      phone: z.string().max(40).nullable(),
    }),
  ]),
  previous: z.object({ mode: z.enum(OWNER_PREVIOUS_MODES), roleId: Uuid }),
  /** Отозвать API-токены и ссылки на дашборды, выданные прежним владельцем. */
  revokeIssued: z.boolean(),
  /** Сколько токенов и ссылок видел администратор: выпустили ещё — 409 `record_changed`. */
  issued: z.object({ tokens: Count, links: Count }),
  /** Записать нового владельца руководителем в реквизитах. */
  setHead: z.boolean(),
  reason: z.string().trim().min(1).max(OWNER_CHANGE_REASON_MAX),
});
export type OwnerChangeRequest = z.infer<typeof OwnerChangeRequest>;

export const OwnerChanged = z.object({
  fullName: z.string(),
  login: z.string(),
  /** Временный пароль нового человека или сотрудника, у которого своего пароля ещё нет, — показывается один
   * раз; null — сотрудник входит своим паролем. */
  temporaryPassword: z.string().nullable(),
});
export type OwnerChanged = z.infer<typeof OwnerChanged>;
