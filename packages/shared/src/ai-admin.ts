import { AI_ADMIN_SECTIONS } from '@buhuchet/domain';
import { z } from 'zod';
import { AiTestStand } from './ai';
import { Uuid } from './common';
import { listPageSchema } from './list';

/* Админка → «ИИ» (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`). */

/** Действует; остановлено выключателем платформы; закрыто без запросов; отключено. */
export const AI_CONNECTION_STATE = z.enum(['on', 'stopped', 'idle', 'off']);

export const AiAdminConnection = z.object({
  id: Uuid,
  /** Организация или «Платформа». */
  orgName: z.string(),
  person: z.string(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  lastAt: z.iso.datetime(),
  calls: z.number().int(),
  state: AI_CONNECTION_STATE,
});
export type AiAdminConnection = z.infer<typeof AiAdminConnection>;

export const AiAdminConnectionList = listPageSchema(AiAdminConnection);
export type AiAdminConnectionList = z.infer<typeof AiAdminConnectionList>;

const SectionAccess = z.strictObject({ r: z.boolean(), w: z.boolean() });

/** Плашки, выключатель, «Доступы» и «Мой Claude». */
export const AiAdminSummary = z.object({
  /** Адрес, который вставляют в Claude: свой у стенда и у рабочего сайта. */
  url: z.string(),
  test: AiTestStand,
  enabled: z.boolean(),
  fast: z.boolean(),
  /** «Одобрять изменения прямо в чате» (версия 224, П1). */
  chat: z.boolean(),
  /** По каждому разделу: что ИИ читает и предлагает сейчас. */
  access: z.record(z.enum(AI_ADMIN_SECTIONS), SectionAccess),
  version: z.number().int(),
  live: z.number().int(),
  orgs: z.number().int(),
  callsToday: z.number().int(),
  refusedToday: z.number().int(),
  mine: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      createdAt: z.iso.datetime(),
      lastAt: z.iso.datetime(),
    }),
  ),
  /** Предложения моего ИИ, которые ждут «Принять», новые сверху. */
  waiting: z.array(z.object({ id: Uuid, kind: z.string(), title: z.string(), till: z.iso.date() })),
});
export type AiAdminSummary = z.infer<typeof AiAdminSummary>;

/** Одно действие — одно поле: выключатель, режим или доступ одного раздела. */
export const AiAdminSettingsRequest = z.strictObject({
  version: z.number().int().positive(),
  set: z.discriminatedUnion('k', [
    z.strictObject({ k: z.literal('enabled'), v: z.boolean() }),
    z.strictObject({ k: z.literal('fast'), v: z.boolean() }),
    z.strictObject({ k: z.literal('chat'), v: z.boolean() }),
    z.strictObject({
      k: z.literal('access'),
      section: z.enum(AI_ADMIN_SECTIONS),
      what: z.enum(['r', 'w']),
      v: z.boolean(),
    }),
  ]),
});
export type AiAdminSettingsRequest = z.infer<typeof AiAdminSettingsRequest>;
