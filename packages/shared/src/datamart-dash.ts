import {
  DM_CODE_RE,
  DM_LINK_PAGE_STATES,
  DM_LINK_TRY_OUTCOMES,
  DM_TEXT_PARAM_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { DmColumn, DmParam } from './datamart-output';

/*
 * Данные для дашборда и страница по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке, блок 1, пункты 3 и 7; блок 5, пункт 5; блок 8; этап 0). Организация —
 * `POST /api/dm/dash/data` (право «Смотреть витрину данных»), страница без входа — `/api/d/{адрес}`.
 * Текста запроса в ответах нет; по ссылке — только столбцы, которые есть на дашборде.
 */

const Params = z
  .record(z.string().max(60), z.string().max(DM_TEXT_PARAM_MAX).nullable())
  .default({});

/**
 * Данные для дашборда: шаблон, параметры как в форме, «Обновить данные» (`refresh` — свежий запуск, а не
 * общая память) и номер части (большой результат приходит частями: 0 — первая и сколько их всего).
 */
export const DmDashDataInput = z.object({
  code: z.string().regex(new RegExp(DM_CODE_RE)),
  params: Params,
  refresh: z.boolean().default(false),
  part: z.number().int().min(0).max(999).default(0),
  /** У частей после первой — `at` первой: результат в памяти заменился — 409 `dm_dash_stale`. */
  at: z.string().max(40).nullable().default(null),
});
export type DmDashDataInput = z.infer<typeof DmDashDataInput>;

/**
 * Часть результата шаблона для дашборда: столбцы (без «Контрагента»; по ссылке — только поля дашборда),
 * строки части, сколько частей и строк всего, «Данные на <дата и время>» (`at`), взят ли результат из
 * общей памяти.
 */
export const DmDashData = z.object({
  columns: z.array(DmColumn),
  rows: z.array(z.array(z.unknown())),
  part: z.number().int().nonnegative(),
  parts: z.number().int().positive(),
  rowCount: z.number().int().nonnegative(),
  /** Строк больше `max`: в дашборде — первые (блок 1, пункт 7). */
  more: z.boolean(),
  max: z.number().int().positive(),
  ms: z.number().int().nonnegative(),
  at: z.string(),
  cached: z.boolean(),
  /**
   * Опубликованный дашборд (страницы, элементы, фильтры) и «Версия N» — только у части 0 сотрудника и
   * блока страницы контрагента; по ссылке он приходит со страницей (`DmLinkPage`).
   */
  dash: z
    .object({ body: z.unknown(), number: z.number().int().positive() })
    .nullable()
    .default(null),
});
export type DmDashData = z.infer<typeof DmDashData>;

/** Адрес страницы по ссылке: 22 знака (неверный адрес — как неизвестная ссылка). */
export const DmLinkParams = z.object({ slug: z.string().max(64) });

/**
 * Страница по ссылке (`GET /api/d/{адрес}`): что показать (`state`), до какого времени ждать (`until` у
 * `locked` и `ip_locked`) и, у открытой ссылки, — дашборд: организация, шаблон, имя открывшего, «до <дата>»,
 * закреплённый контрагент, параметры (закреплённые — уже со значениями, менять нельзя), страницы и
 * элементы (`dash`), «Версия N». Название ссылки — внутреннее для организации, наружу не отдаётся.
 */
export const DmLinkPage = z.object({
  state: z.enum(DM_LINK_PAGE_STATES),
  until: z.string().nullable(),
  page: z
    .object({
      orgName: z.string(),
      templateName: z.string(),
      visitor: z.string(),
      till: z.string(),
      contractorName: z.string().nullable(),
      pinned: z.boolean(),
      params: z.array(DmParam),
      dash: z.unknown(),
      number: z.number().int().positive(),
    })
    .nullable(),
});
export type DmLinkPage = z.infer<typeof DmLinkPage>;

/** Ввод кода: код и «Как вас зовут» (до 60 знаков, обязательно). */
export const DmLinkCodeInput = z.object({
  code: z.string().max(40),
  name: z.string().max(200),
});
export type DmLinkCodeInput = z.infer<typeof DmLinkCodeInput>;

/** Итог ввода кода: `wrong` — сколько попыток осталось с адреса; `locked`, `ip_locked` — до какого времени. */
export const DmLinkCodeResult = z.object({
  outcome: z.enum(DM_LINK_TRY_OUTCOMES),
  triesLeft: z.number().int().nonnegative().nullable(),
  until: z.string().nullable(),
});
export type DmLinkCodeResult = z.infer<typeof DmLinkCodeResult>;

/**
 * Данные по ссылке: параметры (у ссылки с закреплёнными — не принимаются), «Обновить данные», часть и `at`
 * первой части. Журнал открытий («Смена параметра», «Обновить данные», блок 6, пункт 2) сервер ведёт сам:
 * смену параметра узнаёт по тому, что этот браузер смотрел в прошлый раз; первая загрузка после кода в
 * журнал не пишется (открытие уже записано).
 */
export const DmLinkDataInput = z.object({
  params: Params,
  refresh: z.boolean().default(false),
  part: z.number().int().min(0).max(999).default(0),
  at: z.string().max(40).nullable().default(null),
});
export type DmLinkDataInput = z.infer<typeof DmLinkDataInput>;
