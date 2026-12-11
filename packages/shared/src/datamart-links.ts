import {
  DM_LINK_NAME_MAX,
  DM_LINK_REFUSALS,
  DM_LINK_STATES,
  DM_MODULES,
  DM_TEXT_PARAM_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { Uuid } from './common';
import { DmParam } from './datamart-output';
import { listPageSchema } from './list';

/*
 * «Витрина данных» → «Ссылки» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
 * блок 5, пункты 1–4; блок 7; этап 1; прототип v207 `modules/vitrina-links.js`: `renderDmLinks`,
 * `dlNewDlg`, `dlReady`, `dlRevoke`, `dlCpSec`, `dlBox`): список ссылок организации, окно «+ Ссылка»,
 * «Ссылка готова», «Отозвать», блок «Дашборды» страницы контрагента. Адрес и код ссылки уходят только
 * в ответе выдачи и на страницу закреплённого контрагента.
 */

export const DmLinkIdParam = z.object({ id: Uuid });

/** Строка вкладки «Ссылки»: состояние посчитано сервером. */
export const DmLinkRow = z.object({
  id: Uuid,
  name: z.string(),
  /** «Сообщать мне об открытиях» — колокольчик у названия. */
  notify: z.boolean(),
  tplName: z.string(),
  /** Закреплённый контрагент; null — «Все контрагенты». */
  cpName: z.string().nullable(),
  state: z.enum(DM_LINK_STATES),
  /** «Действует до» — день по Бишкеку. */
  till: z.string(),
  lastAt: z.iso.datetime().nullable(),
  lastName: z.string().nullable(),
  n30: z.number().int().nonnegative(),
  byName: z.string(),
  createdAt: z.iso.datetime(),
  /** «Отозвать»: не отозвана и срок не вышел (прототип `!k.revoked && dlSt(k) !== 'Истекла'`). */
  canRevoke: z.boolean(),
});
export type DmLinkRow = z.infer<typeof DmLinkRow>;

export const DmLinkList = listPageSchema(DmLinkRow);
export type DmLinkList = z.infer<typeof DmLinkList>;

/** Шаблон в окне «+ Ссылка»: есть ли столбец «Контрагент» и параметры со значениями на сегодня. */
export const DmLinkTemplateOption = z.object({
  id: Uuid,
  code: z.string(),
  name: z.string(),
  module: z.enum(DM_MODULES).nullable(),
  cp: z.boolean(),
  params: z.array(DmParam),
});
export type DmLinkTemplateOption = z.infer<typeof DmLinkTemplateOption>;

/** Окно «+ Ссылка» и строка над списком: что мешает, шаблоны, контрагенты, сроки. */
export const DmLinkForm = z.object({
  /** Что мешает выдаче сейчас (прототип `dlNewDlg`, по порядку); null — можно. */
  refusal: z.enum(DM_LINK_REFUSALS).nullable(),
  demo: z.boolean(),
  /** «Дашборды по ссылке» включены (настройка организации). */
  on: z.boolean(),
  /** Владелец: в строке «выключены» — «Открыть настройки». */
  owner: z.boolean(),
  /** Действующих ссылок организации и предел. */
  live: z.number().int().nonnegative(),
  max: z.number().int().positive(),
  templates: z.array(DmLinkTemplateOption),
  /** Контрагенты организации не в архиве: поле «Контрагент» с поиском по названию и ИНН. */
  contractors: z.array(z.object({ id: Uuid, name: z.string(), inn: z.string() })),
  terms: z.array(z.number().int().positive()),
  defaultTerm: z.number().int().positive(),
});
export type DmLinkForm = z.infer<typeof DmLinkForm>;

const Params = z.record(z.string().max(60), z.string().max(DM_TEXT_PARAM_MAX).nullable());

/**
 * «Создать ссылку»: шаблон, название, срок, контрагент (null — все), закреплённые параметры (null —
 * выбирает тот, кто открыл), код (2 цифры и 2 латинские буквы — случайный из окна или свой),
 * «Сообщать мне об открытиях».
 */
export const DmLinkCreate = z.object({
  templateId: Uuid,
  name: z.string().max(DM_LINK_NAME_MAX * 2),
  term: z.number().int(),
  contractorId: Uuid.nullable().default(null),
  params: Params.nullable().default(null),
  code: z.string().max(16),
  notify: z.boolean().default(false),
});
export type DmLinkCreate = z.infer<typeof DmLinkCreate>;

/** «Ссылка готова»: адрес и код — один раз в ответе выдачи (и потом — у окна ссылки, этап 2). */
export const DmLinkReady = z.object({
  id: Uuid,
  name: z.string(),
  tplName: z.string(),
  till: z.string(),
  /** Полный адрес `https://buhuchet.kg/d/<22 знака>`. */
  url: z.string(),
  /** Путь на сайте `/d/<22 знака>` — «Открыть как посетитель». */
  path: z.string(),
  code: z.string(),
  pinned: z.boolean(),
});
export type DmLinkReady = z.infer<typeof DmLinkReady>;

/**
 * Дашборд блока «Дашборды» страницы контрагента (блок 7, пункт 2; прототип `dlCpSec`): шаблон, название
 * ссылки, «действует до», адрес и код — «Открыть отдельно» на другом устройстве.
 */
export const PageDashLink = z.object({
  id: Uuid,
  templateName: z.string(),
  name: z.string(),
  till: z.string(),
  path: z.string(),
  code: z.string(),
});
export type PageDashLink = z.infer<typeof PageDashLink>;

/**
 * Данные дашборда в блоке страницы контрагента: «Обновить данные», часть и `at` первой части. Параметры
 * не принимаются: закреплённые ссылкой или значения по умолчанию (прототип `dlCpMount`).
 */
export const PageDashDataInput = z.object({
  refresh: z.boolean().default(false),
  part: z.number().int().min(0).max(999).default(0),
  at: z.string().max(40).nullable().default(null),
});
export type PageDashDataInput = z.infer<typeof PageDashDataInput>;

/** «Дашборды по ссылке» на вкладке «Настройки»: демо-организация и действующие ссылки. */
export const OrgDashLinks = z.object({
  demo: z.boolean(),
  live: z.number().int().nonnegative(),
});
export type OrgDashLinks = z.infer<typeof OrgDashLinks>;
