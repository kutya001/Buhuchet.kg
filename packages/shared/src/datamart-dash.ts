import {
  DASH_AGGS,
  DASH_FILTER_LEVELS,
  DASH_FILTER_OPS,
  DASH_FILTERS_MAX,
  DASH_GRID_COLUMNS,
  DASH_ITEMS_MAX,
  DASH_JSON_MAX,
  DASH_KINDS,
  DASH_LEVELS,
  DASH_MODES,
  DASH_PAGES_MAX,
  DASH_SLICER_STYLES,
  DASH_SORTS,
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

/** Своё представление: дашборд, «Версия N» по умолчанию, на которой сделано, когда изменено. */
export const DmDashOwn = z.object({
  body: z.unknown(),
  number: z.number().int().positive(),
  changedAt: z.string(),
});
export type DmDashOwn = z.infer<typeof DmDashOwn>;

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
    .object({
      body: z.unknown(),
      number: z.number().int().positive(),
      /** Своё представление сотрудника (этап 2, блок 3); у ссылки и Админки — пусто. */
      own: DmDashOwn.nullable().default(null),
      /** Админка: у дашборда есть неопубликованный черновик (плашка во «Выводе»). */
      draft: z.boolean().default(false),
    })
    .nullable()
    .default(null),
});
export type DmDashData = z.infer<typeof DmDashData>;

/*
 * Этап 2 (блоки 2 и 3): конструктор вида по умолчанию в Админке и своё представление сотрудника. Дашборд с
 * браузера проверяется схемой (виды, пределы, длины строк) и `dashProblem` (поля — только столбцы шаблона,
 * элементы — на сетке): в базу не попадает ничего, кроме дашборда.
 */
const Id = z.string().min(1).max(40);
const Field = z.string().min(1).max(60);
const Name = z.string().max(120);
const Cell = z.number().int().min(0).max(1000);

export const DashValueBody = z.object({
  /** Пусто — «Количество строк» (прототип `ddNew`: `{ f: '', a: 'count' }`). */
  f: z.string().max(60),
  a: z.enum(DASH_AGGS),
  n: Name.optional(),
});

export const DashItemBody = z.object({
  id: Id,
  k: z.enum(DASH_KINDS),
  x: z
    .number()
    .int()
    .min(0)
    .max(DASH_GRID_COLUMNS - 1),
  y: Cell,
  w: z.number().int().min(1).max(DASH_GRID_COLUMNS),
  h: z.number().int().min(1).max(40),
  ttl: Name.optional(),
  v: z.array(DashValueBody).max(12).optional(),
  ax: Field.nullable().optional(),
  ax2: Field.nullable().optional(),
  lg: Field.nullable().optional(),
  lv: z.enum(DASH_LEVELS).optional(),
  rows: z.array(Field).max(40).optional(),
  f: Field.nullable().optional(),
  st: z.enum(DASH_SLICER_STYLES).optional(),
  sort: z.enum(DASH_SORTS).optional(),
  tsort: z
    .string()
    .regex(/^[vd]\d{1,2}$/)
    .optional(),
  mode: z.enum(DASH_MODES).optional(),
  rule: z.object({ v: z.number().int().min(0).max(12), gt: z.number().nullable() }).optional(),
  goal: z.number().nullable().optional(),
});

export const DashFilterBody = z.object({
  id: Id.optional(),
  lv: z.enum(DASH_FILTER_LEVELS),
  pg: Id.optional(),
  it: Id.optional(),
  f: Field.nullable(),
  op: z.enum(DASH_FILTER_OPS),
  v: z
    .union([
      z.string().max(DM_TEXT_PARAM_MAX),
      z.number(),
      z.array(z.string().max(DM_TEXT_PARAM_MAX)).max(500),
    ])
    .nullable(),
  hidden: z.boolean().optional(),
});

/** Дашборд целиком: страницы с элементами и фильтры панели «Фильтры». */
export const DashBody = z
  .object({
    pages: z
      .array(
        z.object({
          id: Id,
          n: Name,
          items: z.array(DashItemBody).max(DASH_ITEMS_MAX),
        }),
      )
      .min(1)
      .max(DASH_PAGES_MAX),
    flt: z.array(DashFilterBody).max(DASH_FILTERS_MAX).default([]),
  })
  .refine((d) => JSON.stringify(d).length <= DASH_JSON_MAX, { message: 'dash_too_big' });
export type DashBody = z.infer<typeof DashBody>;

/** «Готово» в режиме «Изменить»: шаблон, дашборд и «Версия N» вида по умолчанию на экране. */
export const DmDashViewInput = z.object({
  code: z.string().regex(new RegExp(DM_CODE_RE)),
  body: DashBody,
  number: z.number().int().positive(),
});
export type DmDashViewInput = z.infer<typeof DmDashViewInput>;

/** Ответ сохранения: своё представление или пусто («совпадает с видом по умолчанию», сброс). */
export const DmDashViewResult = z.object({ own: DmDashOwn.nullable() });
export type DmDashViewResult = z.infer<typeof DmDashViewResult>;

export const DmDashViewParams = z.object({ code: z.string().regex(new RegExp(DM_CODE_RE)) });

/** Админка → шаблон → «Дашборд»: опубликованная версия, черновик и сколько своих представлений. */
export const DmAdminDash = z.object({
  templateId: z.string(),
  name: z.string(),
  code: z.string(),
  audience: z.string(),
  published: z
    .object({
      body: z.unknown(),
      number: z.number().int().positive(),
      at: z.string(),
      by: z.string().nullable(),
    })
    .nullable(),
  draft: z.object({ body: z.unknown(), at: z.string(), version: z.number().int() }).nullable(),
  /** Сотрудников со своим представлением (текст подтверждения «Опубликовать версию N?»). */
  views: z.number().int().nonnegative(),
});
export type DmAdminDash = z.infer<typeof DmAdminDash>;

export const DmAdminDashDraftInput = z.object({
  body: DashBody,
  /** Версия черновика на экране; пусто — черновика не было. */
  version: z.number().int().nullable().default(null),
});
export type DmAdminDashDraftInput = z.infer<typeof DmAdminDashDraftInput>;

export const DmAdminDashPublishInput = z.object({
  body: DashBody,
  /** «Версия N» на экране (0 — ещё не опубликован): другой администратор успел раньше — 409. */
  number: z.number().int().nonnegative(),
});
export type DmAdminDashPublishInput = z.infer<typeof DmAdminDashPublishInput>;

/** Админка: данные для дашборда — шаблон Админки по всем организациям или «глазами организации». */
export const DmAdminDashDataInput = DmDashDataInput.extend({
  orgId: z.uuid().nullable().default(null),
});
export type DmAdminDashDataInput = z.infer<typeof DmAdminDashDataInput>;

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
