import { AI_CLOSE_REASONS, AI_SECTIONS } from '@buhuchet/domain';
import { z } from 'zod';
import { Uuid } from './common';

/*
 * Подключение ИИ (доработки 25.12.2026; прототип v221 `modules/ai.js`): просьба Claude о доступе, окно
 * «Разрешить Claude доступ?», подключения и «Что доступно ИИ».
 */

/** Просьба о доступе: из `/api/oauth/authorize` в адрес окна и обратно; проверяется заново при ответе. */
export const AiConnectRequest = z.strictObject({
  /** Приложение, адрес возврата, PKCE, `state`. */
  c: z.string().min(8).max(300),
  r: z.string().min(1).max(500),
  h: z.string().length(43),
  s: z.string().max(700).optional(),
});
export type AiConnectRequest = z.infer<typeof AiConnectRequest>;

/** Та же просьба строкой: JSON в base64url. */
export const AiConnectParam = z
  .string()
  .min(1)
  .max(2700)
  .regex(/^[A-Za-z0-9_-]+$/);

/** Окно «Разрешить Claude доступ?»: кому, от чьего имени и можно ли. */
export const AiConsent = z.object({
  person: z.string(),
  /** Организация; у администратора платформы — пусто. */
  orgName: z.string().nullable(),
  /** Куда вернётся ответ: узел адреса; `local` — программа на этом компьютере (Claude Code). */
  host: z.string(),
  local: z.boolean(),
  /** Почему разрешить нельзя — словами; пусто — можно. */
  stop: z.string().nullable(),
});
export type AiConsent = z.infer<typeof AiConsent>;

export const AiConsentRequest = z.strictObject({ req: AiConnectParam, allow: z.boolean() });
/** Адрес, на который уходит страница: обратно в Claude с кодом или отказом. */
export const AiConsentAnswer = z.object({ redirect: z.string() });

/** Подключение в «Мой ИИ» и у владельца. */
export const AiConnection = z.object({
  id: Uuid,
  /** Краткое ФИО сотрудника; у администратора платформы — пусто. */
  employeeName: z.string().nullable(),
  mine: z.boolean(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  lastAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  closedReason: z.enum(AI_CLOSE_REASONS).nullable(),
});
export type AiConnection = z.infer<typeof AiConnection>;

/** Действующие подключения и адрес, который вставляют в Claude (свой у стенда и у рабочего сайта). */
export const AiConnections = z.object({
  url: z.string(),
  platformOn: z.boolean(),
  items: z.array(AiConnection),
});
export type AiConnections = z.infer<typeof AiConnections>;

export const AiConnectionIdParam = z.object({ id: Uuid });

const SectionAccess = z.strictObject({ r: z.boolean(), w: z.boolean() });
/** «Что доступно ИИ»: `all` — все роли, иначе номер роли; раздела нет — открыт. */
export const AiAccessSchema = z
  .record(z.union([z.literal('all'), Uuid]), z.partialRecord(z.enum(AI_SECTIONS), SectionAccess))
  .refine((a) => Object.keys(a).length <= 200);
