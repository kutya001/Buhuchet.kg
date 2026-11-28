'use client';

import {
  AdminRequestCard,
  AdminRequestCounts,
  AdminRequestList,
  ListValues,
  MyRequestCounts,
  MyRequestList,
  RequestCard,
  RequestSimilar,
  type AdminRequestCloseBody,
  type AdminRequestRow,
  type MyRequestRow,
} from '@buhuchet/shared';
import type { RequestDictForm } from '@buhuchet/domain';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { api, apiFailure, callApi } from '../api-client';
import type { FetchListPage } from '../lists/use-list-page';

/*
 * Запросы администратору (доработки 28.11.2026: запросы пользователей, этап 2; прототип v169
 * modules/requests.js): «Мои запросы», карточка и Админка → «Запросы». Каждое действие отвечает
 * карточкой целиком — она кладётся в кэш, списки и числа перечитываются (`refreshRequests`).
 */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };
const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

const mine = api.api.requests;
const admin = api.api.admin.requests;

const KEY = ['requests'] as const;

/** Числа «Моих запросов» и непрочитанные ответы — у кнопки «Написать администратору». */
export const myRequestCountsQuery = queryOptions({
  queryKey: [...KEY, 'my', 'counts'],
  queryFn: async () => json(await mine.counts.$get(), (v) => MyRequestCounts.parse(v)),
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
  staleTime: 0,
});

/** Счётчики вкладок Админки, плитка «Запросы пользователей» и «Запросы на добавление». */
export const adminRequestCountsQuery = queryOptions({
  queryKey: [...KEY, 'adm', 'counts'],
  queryFn: async () => json(await admin.counts.$get(), (v) => AdminRequestCounts.parse(v)),
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
  staleTime: 0,
});

/** Карточка глазами организации (открытие отмечает ответы прочитанными — `markRequestRead`). */
export const requestCardQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, 'card', id],
    queryFn: async () =>
      json(await mine[':id'].$get({ param: { id } }), (v) => RequestCard.parse(v)),
    staleTime: 0,
  });

/** Карточка Админки: открытие отмечает сообщения организации прочитанными (сервер). */
export const adminRequestCardQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, 'adm-card', id],
    queryFn: async () =>
      json(await admin[':id'].$get({ param: { id } }), (v) => AdminRequestCard.parse(v)),
    staleTime: 0,
  });

/** «Мои запросы»: страница списка с плашкой (`plate` — параметром списка). */
export const fetchMyRequests: FetchListPage<MyRequestRow> = async (params) =>
  json(await mine.$get({ query: params }), (v) => MyRequestList.parse(v));

export const fetchMyRequestValues = (plate: string | null) => async (col: string, q?: string) =>
  json(
    await mine.values.$get({
      query: { col, ...(q ? { q } : {}), ...(plate ? { plate: plate as 'open' } : {}) },
    }),
    (v) => ListValues.parse(v),
  );

/** Админка → «Запросы»: страница вкладки (`tab` — параметром списка). */
export const fetchAdminRequests: FetchListPage<AdminRequestRow> = async (params) =>
  json(await admin.$get({ query: params }), (v) => AdminRequestList.parse(v));

export const fetchAdminRequestValues = (tab: string) => async (col: string, q?: string) =>
  json(await admin.values.$get({ query: { col, tab: tab as 'all', ...(q ? { q } : {}) } }), (v) =>
    ListValues.parse(v),
  );

/** «Похоже, это уже есть»: значение справочника, похожее на введённое, или null. */
export async function fetchSimilar(form: RequestDictForm, q: string): Promise<string | null> {
  try {
    const res = await mine.similar.$get({ query: { form, q } });
    if (!res.ok) return null;
    return RequestSimilar.parse(await res.json()).match;
  } catch {
    return null;
  }
}

/** Автор открыл карточку: ответы прочитаны (кнопка гаснет). Ошибка не мешает читать карточку. */
export async function markRequestRead(id: string): Promise<void> {
  await mine[':id'].read.$post({ param: { id } }).catch(() => null);
}

/** После любого действия: списки, числа и колокольчик перечитываются (карточку кладёт `putRequestCard`). */
export function refreshRequests(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: [...KEY, 'my'] });
  void client.invalidateQueries({ queryKey: [...KEY, 'adm'] });
  void client.invalidateQueries({ queryKey: ['list', 'req.my'] });
  void client.invalidateQueries({ queryKey: ['list', 'req.adm'] });
  void client.invalidateQueries({ queryKey: ['bell'] });
}

/** Ответ действия — карточка целиком: сразу в кэш, остальное перечитывается. */
export function putRequestCard(client: QueryClient, card: RequestCard | AdminRequestCard): void {
  const key = 'orgName' in card ? adminRequestCardQuery(card.id) : requestCardQuery(card.id);
  client.setQueryData(key.queryKey, card as never);
  refreshRequests(client);
}

/** Действия карточки: ответ — карточка целиком (`RequestCard` или `AdminRequestCard`) или ошибка. */
export const requestCalls = {
  message: (id: string, text: string, shots = 0) =>
    callApi(() => mine[':id'].messages.$post({ param: { id }, json: { text, shots } })),
  withdraw: (id: string) => callApi(() => mine[':id'].withdraw.$post({ param: { id } })),
  take: (id: string) => callApi(() => admin[':id'].take.$post({ param: { id } })),
  say: (id: string, kind: 'msg' | 'ask', text: string, shots = 0) =>
    callApi(() => admin[':id'].say.$post({ param: { id }, json: { kind, text, shots } })),
  note: (id: string, text: string) =>
    callApi(() => admin[':id'].note.$post({ param: { id }, json: { text } })),
  close: (id: string, body: AdminRequestCloseBody) =>
    callApi(() => admin[':id'].close.$post({ param: { id }, json: body })),
  /** Снимок экрана к запросу (`n` = 0) или сообщению `n`: картинка телом запроса, ответ — карточка. */
  shot: (side: 'org' | 'admin', id: string, n: number, file: File, name: string) => {
    const query = { id, n: String(n), name };
    const init = { headers: { 'content-type': file.type }, init: { body: file } };
    return callApi(() =>
      side === 'org' ? mine.shots.$put({ query }, init) : admin.shots.$put({ query }, init),
    );
  },
};

/** Адрес снимка: переход на ссылку хранилища на 15 минут (свой у организации и Админки). */
export const requestShotHref = (side: 'org' | 'admin', id: string, shot: string) =>
  `/api/${side === 'org' ? '' : 'admin/'}requests/${encodeURIComponent(id)}/shots/${encodeURIComponent(shot)}`;
