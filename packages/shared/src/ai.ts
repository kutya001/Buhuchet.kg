import { AI_ACTIONS, AI_CLOSE_REASONS, AI_DAY_LIMIT_MAX, AI_SECTIONS } from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, Uuid } from './common';

/*
 * Подключение ИИ (доработки 25.12.2026; прототип v221 `modules/ai.js`): просьба ИИ о доступе, окно
 * «Разрешить … доступ?», подключения и «Что доступно ИИ».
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

/** Окно «Разрешить … доступ?»: кому, от чьего имени и можно ли. */
export const AiConsent = z.object({
  person: z.string(),
  /** Организация; у администратора платформы — пусто. */
  orgName: z.string().nullable(),
  /** Чей ИИ просит доступ — по адресу возврата, а не по названию от самого приложения. */
  vendor: z.enum(['Claude', 'ChatGPT']),
  /** Куда вернётся ответ: узел адреса; `local` — программа на этом компьютере (Claude Code). */
  host: z.string(),
  local: z.boolean(),
  /** Почему разрешить нельзя — словами; пусто — можно. */
  stop: z.string().nullable(),
  /** Что владелец открыл ИИ этого сотрудника (П13); у администратора платформы — пусто. */
  acts: z.array(z.enum(AI_ACTIONS)),
});
export type AiConsent = z.infer<typeof AiConsent>;

export const AiConsentRequest = z.strictObject({ req: AiConnectParam, allow: z.boolean() });
/** Адрес, на который уходит страница: обратно в Claude или ChatGPT с кодом или отказом. */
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

/**
 * «Мой ИИ» (П3): что доступно моему ИИ и почему нет, режим изменений, предложения без ответа и мои
 * подключения. Причина словами; пусто — доступно.
 */
export const AiMine = z.object({
  url: z.string(),
  /** Почему подключение не отвечает целиком; пусто — отвечает. */
  stop: z.string().nullable(),
  fast: z.boolean(),
  /** Владелец разрешил «Делать сразу». */
  fastAllowed: z.boolean(),
  sections: z.array(
    z.object({
      id: z.enum(AI_SECTIONS),
      read: z.string().nullable(),
    }),
  ),
  /** «Что может менять» (П13): `why` — почему сейчас нет; пусто — да. */
  acts: z.array(
    z.object({ id: z.enum(AI_ACTIONS), why: z.string().nullable(), closed: z.boolean() }),
  ),
  /** Строк, записанных через ИИ сегодня, и предел в сутки (П16). */
  today: z.object({ written: z.number().int(), max: z.number().int() }),
  waiting: z.array(
    z.object({
      id: Uuid,
      kind: z.string(),
      title: z.string(),
      /** Текст принят, осталось отправить клиенту. */
      send: z.boolean(),
      till: IsoDate,
    }),
  ),
  connections: z.array(AiConnection),
});
export type AiMine = z.infer<typeof AiMine>;

/** Роли окна «Кому открыть действие»: у каждой — действия, на которые нет обычного права, с причиной. */
export const AiActRoles = z.object({
  items: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      noRight: z.partialRecord(z.enum(AI_ACTIONS), z.string()),
    }),
  ),
});
export type AiActRoles = z.infer<typeof AiActRoles>;

export const AiMineMode = z.strictObject({ fast: z.boolean() });

export const AiConnectionIdParam = z.object({ id: Uuid });

// Прежнее `w` («Предлагать изменения») бывает в сохранённом до П13: отбрасывается.
const SectionAccess = z.object({ r: z.boolean() });
/** «Что доступно ИИ», «Читать»: `all` — все роли, иначе номер роли; раздела нет — открыт. */
export const AiAccessSchema = z
  .record(z.union([z.literal('all'), Uuid]), z.partialRecord(z.enum(AI_SECTIONS), SectionAccess))
  .refine((a) => Object.keys(a).length <= 200);

/** «Что ИИ может менять»: действие → роли; нет записи — «Никому». */
export const AiActsSchema = z.partialRecord(z.enum(AI_ACTIONS), z.array(Uuid).max(200));
export const AiDayLimitSchema = z.number().int().min(1).max(AI_DAY_LIMIT_MAX);
