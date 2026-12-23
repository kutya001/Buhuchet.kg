import {
  ADMIN_REQUEST_TAB_CODES,
  MY_REQUEST_PLATE_CODES,
  REQUEST_DICT_FORMS,
  REQUEST_KINDS,
  REQUEST_LIMITS,
  REQUEST_SHOWN_STATUS_CODES,
  REQUEST_STATUSES,
} from '@buhuchet/domain';
import { z } from 'zod';
import { Uuid } from './common';
import { ListExportParams, ListQueryParams, ListValuesQuery, listPageSchema } from './list';

/*
 * Запросы пользователей администратору платформы (доработки 28.11.2026, этап 2; прототип v169
 * modules/requests.js): отправка, «Мои запросы», карточка с лентой, переписка; Админка → «Запросы».
 * Ошибки полей — ключи словаря `rq.err.*`, проверка формы справочника — `requestFormProblems` на сервере.
 */

/** Без нулевого символа: PostgreSQL его в тексте не принимает. */
const noNul = (s: string) => !s.includes('\u0000');
/** Есть видимый символ (пробелы и U+200B не считаются). */
const visible = (s: string) => /[^\s\p{Cf}]/u.test(s);
const Text = (max: number) => z.string().trim().max(max).refine(noNul);
const Required = (max: number, message: string) =>
  z.string().trim().max(max).refine(visible, message).refine(noNul);

export const RequestKindCode = z.enum(REQUEST_KINDS);
export const RequestStatusCode = z.enum(REQUEST_STATUSES);
export const RequestShownStatus = z.enum(REQUEST_SHOWN_STATUS_CODES);
export const RequestDictFormCode = z.enum(REQUEST_DICT_FORMS);

/** «Где» (блок 2, пункт 2): сервер оставляет только известные поля и их длины (`requestWhereClean`). */
export const RequestWhereSchema = z.object({
  path: z.string().max(400),
  hash: z.string().max(400),
  ver: z.string().max(40),
  br: z.string().max(80),
  scr: z.string().max(40),
  at: z.string().max(40),
});
export type RequestWhereSchema = z.infer<typeof RequestWhereSchema>;

/** «Запись» справочника у «Добавлено»: справочник, код и название — ссылка в карточке. */
export const RequestAddedLink = z.strictObject({
  dict: z.string().trim().min(1).max(40).refine(noNul),
  code: z.string().trim().min(1).max(100).refine(noNul),
  name: z.string().trim().min(1).max(300).refine(noNul),
});
export type RequestAddedLink = z.infer<typeof RequestAddedLink>;

/** Отправить запрос: вид, форма (поля вида или справочника), «Где» (можно убрать). */
export const RequestCreateBody = z.strictObject({
  kind: RequestKindCode,
  formId: RequestDictFormCode.nullable().default(null),
  form: z
    .record(z.string().regex(/^[a-z]{1,20}$/), z.string().max(REQUEST_LIMITS.text).refine(noNul))
    .refine((x) => Object.keys(x).length <= 20),
  where: RequestWhereSchema.nullable().default(null),
});
export type RequestCreateBody = z.input<typeof RequestCreateBody>;

export const RequestCreated = z.object({ id: Uuid, no: z.number().int() });
export type RequestCreated = z.infer<typeof RequestCreated>;

/** «Похоже, это уже есть»: форма справочника и введённое название (код у ГКЭД). */
export const RequestSimilarQuery = z.object({
  form: RequestDictFormCode,
  q: z.string().max(300).default(''),
});
export const RequestSimilar = z.object({ match: z.string().nullable() });
export type RequestSimilar = z.infer<typeof RequestSimilar>;

/* ───────────── «Мои запросы» ───────────── */

export const MyRequestPlate = z.enum(MY_REQUEST_PLATE_CODES);
const plate = { plate: MyRequestPlate.optional() };
export const MyRequestsQuery = ListQueryParams.extend(plate);
export const MyRequestValuesQuery = ListValuesQuery.extend(plate);
export const MyRequestExportQuery = ListExportParams.extend(plate);

export const MyRequestRow = z.object({
  id: Uuid,
  no: z.number().int(),
  kind: RequestKindCode,
  topic: z.string(),
  status: RequestStatusCode,
  /** Статус на экране: «Ждёт вашего ответа» — автору, «Ждёт ответа автора» — остальным. */
  shown: RequestShownStatus,
  mine: z.boolean(),
  /** Есть ответ администратора, которого автор ещё не видел. */
  unread: z.boolean(),
  formId: RequestDictFormCode.nullable(),
  /** У «Другое» — справочник из формы. */
  dict: z.string(),
  wherePath: z.string(),
  createdAt: z.iso.datetime(),
  lastAt: z.iso.datetime(),
  lastByAdmin: z.boolean(),
  lastBy: z.string().nullable(),
  /** «Отправил» — краткое ФИО автора (скрыт по умолчанию, прототип `reqCols`). */
  createdBy: z.string().nullable(),
});
export type MyRequestRow = z.infer<typeof MyRequestRow>;
export const MyRequestList = listPageSchema(MyRequestRow);
export type MyRequestList = z.infer<typeof MyRequestList>;

/** Числа плашек и непрочитанные ответы (кнопка «Написать администратору» и «Мои запросы»). */
export const MyRequestCounts = z.object({
  open: z.number().int(),
  wait: z.number().int(),
  closed: z.number().int(),
  unread: z.number().int(),
});
export type MyRequestCounts = z.infer<typeof MyRequestCounts>;

/* ───────────── Карточка ───────────── */

export const RequestFeedItem = z.object({
  n: z.number().int(),
  kind: z.enum(['msg', 'ask', 'st']),
  byAdmin: z.boolean(),
  /** Краткое ФИО; у администратора — пусто («Администратор платформы»). */
  author: z.string().nullable(),
  text: z.string(),
  from: RequestStatusCode.nullable(),
  to: RequestStatusCode.nullable(),
  why: z.string(),
  at: z.iso.datetime(),
});
export type RequestFeedItem = z.infer<typeof RequestFeedItem>;

/** Снимок экрана: к самому запросу (`n` пусто) или к сообщению ленты `n`; файл — по временной ссылке. */
export const RequestShot = z.object({
  id: Uuid,
  n: z.number().int().nullable(),
  name: z.string(),
  size: z.number().int(),
});
export type RequestShot = z.infer<typeof RequestShot>;

/**
 * Приложить снимок (тело запроса — сама картинка PNG или JPG): к запросу (`n` = 0) или к сообщению `n`
 * сразу после его отправки; `name` — имя файла.
 */
export const RequestShotQuery = z.object({
  id: Uuid,
  n: z.coerce.number().int().min(0).max(100000),
  name: z.string().max(400).default(''),
});
export const RequestShotParams = z.object({ id: Uuid, shot: Uuid });

const cardBase = {
  id: Uuid,
  no: z.number().int(),
  kind: RequestKindCode,
  topic: z.string(),
  formId: RequestDictFormCode.nullable(),
  form: z.record(z.string(), z.string()),
  where: RequestWhereSchema.nullable(),
  status: RequestStatusCode,
  shown: RequestShownStatus,
  wait: z.boolean(),
  createdByName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  addedLink: RequestAddedLink.nullable(),
  version: z.number().int(),
  feed: z.array(RequestFeedItem),
  shots: z.array(RequestShot),
};

/**
 * Карточка глазами организации: что отправлено, «Где», лента сообщений и истории; «Заметок» нет.
 * `reply` — что будет с сообщением: просто сообщение, вернуть «В работу» или «Запрос закрыт».
 */
export const RequestCard = z.object({
  ...cardBase,
  mine: z.boolean(),
  canWithdraw: z.boolean(),
  reply: z.enum(['post', 'reopen', 'closed']),
});
export type RequestCard = z.infer<typeof RequestCard>;

/** «Написать»: текст или только снимки (`shots` — сколько их пойдёт следом, прототип `reqSay`). */
export const RequestMessageBody = z
  .strictObject({
    text: Text(REQUEST_LIMITS.text).default(''),
    shots: z.number().int().min(0).max(REQUEST_LIMITS.shots).default(0),
  })
  .refine((x) => x.shots > 0 || visible(x.text), { message: 'rq.err.text', path: ['text'] });
export type RequestMessageBody = z.input<typeof RequestMessageBody>;

/* ───────────── Админка → «Запросы» ───────────── */

export const AdminRequestTab = z.enum(ADMIN_REQUEST_TAB_CODES);
const tab = { tab: AdminRequestTab.default('new') };
export const AdminRequestsQuery = ListQueryParams.extend(tab);
export const AdminRequestValuesQuery = ListValuesQuery.extend(tab);
export const AdminRequestExportQuery = ListExportParams.extend(tab);

export const AdminRequestRow = z.object({
  id: Uuid,
  orgId: Uuid,
  orgName: z.string(),
  no: z.number().int(),
  kind: RequestKindCode,
  topic: z.string(),
  status: RequestStatusCode,
  shown: RequestShownStatus,
  formId: RequestDictFormCode.nullable(),
  dict: z.string(),
  wherePath: z.string(),
  whereVer: z.string(),
  createdAt: z.iso.datetime(),
  createdBy: z.string().nullable(),
  leadLogin: z.string().nullable(),
  mineLead: z.boolean(),
  lastAt: z.iso.datetime(),
  lastByAdmin: z.boolean(),
  lastBy: z.string().nullable(),
  /** «Новый» или есть непрочитанное сообщение организации — строка жирным. */
  unread: z.boolean(),
});
export type AdminRequestRow = z.infer<typeof AdminRequestRow>;
export const AdminRequestList = listPageSchema(AdminRequestRow);
export type AdminRequestList = z.infer<typeof AdminRequestList>;

/** Счётчики вкладок, плитка «Запросы пользователей» и «Запросы на добавление: N новых». */
export const AdminRequestCounts = z.object({
  new: z.number().int(),
  work: z.number().int(),
  open: z.number().int(),
  dictNew: z.number().int(),
  unread: z.number().int(),
});
export type AdminRequestCounts = z.infer<typeof AdminRequestCounts>;

export const RequestNote = z.object({
  id: Uuid,
  author: z.string().nullable(),
  text: z.string(),
  at: z.iso.datetime(),
});

/** Карточка Админки: то же, что у организации, плюс организация, «Ведёт», «Заметки» и что можно сделать. */
export const AdminRequestCard = z.object({
  ...cardBase,
  orgId: Uuid,
  orgName: z.string(),
  leadLogin: z.string().nullable(),
  mineLead: z.boolean(),
  notes: z.array(RequestNote),
  can: z.object({
    take: z.boolean(),
    say: z.boolean(),
    solve: z.boolean(),
    add: z.boolean(),
    reject: z.boolean(),
  }),
});
export type AdminRequestCard = z.infer<typeof AdminRequestCard>;

/** «Ответить» и «Спросить у автора». */
export const AdminRequestSayBody = z
  .strictObject({
    kind: z.enum(['msg', 'ask']),
    text: Text(REQUEST_LIMITS.text).default(''),
    shots: z.number().int().min(0).max(REQUEST_LIMITS.shots).default(0),
  })
  .refine((x) => x.shots > 0 || visible(x.text), { message: 'rq.err.text', path: ['text'] });
export type AdminRequestSayBody = z.input<typeof AdminRequestSayBody>;

export const AdminRequestNoteBody = z.strictObject({
  text: Required(REQUEST_LIMITS.text, 'rq.err.text'),
});

/**
 * «Решён», «Добавлено» (ответ по желанию; «Запись» — из окна справочника или календаря), «Отклонить» (причина
 * обязательна).
 */
export const AdminRequestCloseBody = z
  .strictObject({
    to: z.enum(['solved', 'added', 'rejected']),
    text: Text(REQUEST_LIMITS.text).default(''),
    link: RequestAddedLink.nullable().default(null),
  })
  .refine((x) => x.to !== 'rejected' || visible(x.text), {
    message: 'rq.err.reason',
    path: ['text'],
  })
  .refine((x) => x.to !== 'rejected' || x.link === null, {
    message: 'rq.err.link',
    path: ['link'],
  });
export type AdminRequestCloseBody = z.input<typeof AdminRequestCloseBody>;

export const RequestIdParam = z.object({ id: Uuid });
