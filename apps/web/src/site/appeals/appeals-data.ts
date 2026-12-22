'use client';

import {
  ListValues,
  SiteAppealCard,
  SiteAppealCounts,
  SiteAppealList,
  SiteAppealReplied,
  type SiteAppealItem,
} from '@buhuchet/shared';
import type { SiteAppealResult } from '@buhuchet/domain';
import { queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, apiFailure, callApi, type ApiResult } from '../../api-client';
import type { FetchListPage } from '../../lists/use-list-page';

/*
 * «Контрагенты» → «Обращения с сайта» (доработки 20.12.2026, сайт П8, П9; прототип v212
 * modules/site-appeals.js). Каждое действие отвечает карточкой целиком — она кладётся в кэш, список, плашки
 * и счётчик вкладки перечитываются.
 */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };
const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

const appeals = api.api['site-appeals'];
const KEY = ['site-appeals'] as const;
export const APPEALS_GRID = 'cps.appeals';

/** Плашки «Новые» и «В работе», число у вкладки и подсказка о неопубликованном сайте. */
export const appealCountsQuery = queryOptions({
  queryKey: [...KEY, 'counts'],
  queryFn: async () => json(await appeals.counts.$get(), (v) => SiteAppealCounts.parse(v)),
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
  staleTime: 0,
});

export const appealCardQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, 'card', id],
    queryFn: async () =>
      json(await appeals[':id'].$get({ param: { id } }), (v) => SiteAppealCard.parse(v)),
    staleTime: 0,
  });

export const fetchAppeals: FetchListPage<SiteAppealItem> = async (params) =>
  json(await appeals.$get({ query: params }), (v) => SiteAppealList.parse(v));

export const fetchAppealValues = async (col: string, q?: string) =>
  json(await appeals.values.$get({ query: { col, ...(q ? { q } : {}) } }), (v) =>
    ListValues.parse(v),
  );

export function refreshAppeals(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: [...KEY, 'counts'] });
  void client.invalidateQueries({ queryKey: ['list', APPEALS_GRID] });
  void client.invalidateQueries({ queryKey: ['bell'] });
}

/** Контрагент создан из обращения: оно закрыто сервером — перечитать и карточку. */
export function appealLinked(client: QueryClient, id: string): void {
  refreshAppeals(client);
  void client.invalidateQueries({ queryKey: [...KEY, 'card', id] });
}

type Send = (version: number) => Promise<ApiResult<unknown>>;

export const appealCalls = {
  take: (id: string) => (version: number) =>
    callApi(() => appeals[':id'].take.$post({ param: { id }, json: { version } })),
  assign: (id: string, userId: string) => (version: number) =>
    callApi(() => appeals[':id'].assign.$post({ param: { id }, json: { version, userId } })),
  close: (id: string, result: SiteAppealResult) => (version: number) =>
    callApi(() => appeals[':id'].close.$post({ param: { id }, json: { version, result } })),
  reopen: (id: string) => (version: number) =>
    callApi(() => appeals[':id'].reopen.$post({ param: { id }, json: { version } })),
  note: (id: string, note: string) => (version: number) =>
    callApi(() => appeals[':id'].note.$post({ param: { id }, json: { version, note } })),
  reply: (id: string, text: string) => (version: number) =>
    callApi(() => appeals[':id'].reply.$post({ param: { id }, json: { version, text } })),
};

/** Очередь действий у каждого обращения одна на все окна: карточка и «Закрыть обращение» — разные компоненты. */
const queues = new Map<string, Promise<unknown>>();

/**
 * Действия над обращением — по одному, друг за другом: уход с поля «Что ответили» сохраняет заметку, и
 * нажатие, которое это вызвало («Взять в работу», «Закрыть»), отправляется следом уже с новой версией.
 */
export function runAppealAct(
  client: QueryClient,
  a: { id: string; version: number },
  send: Send,
): Promise<ApiResult<unknown>> {
  const key = appealCardQuery(a.id).queryKey;
  const run = async () => {
    // Карточка в кэше новее строки списка: версия из неё; строка новее — её версия.
    const version = Math.max(a.version, client.getQueryData(key)?.version ?? 0);
    const res = await send(version);
    if (res.ok) {
      const replied = SiteAppealReplied.safeParse(res.data);
      const card = replied.success ? replied.data.card : SiteAppealCard.parse(res.data);
      // Карточку перечитывали, пока действие шло (открылось окно, вернулся фокус): тот ответ старее нашего и
      // затёр бы новую версию — следующее действие получило бы «запись изменена».
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, card);
    } else if (res.status === 404 || res.status === 409) {
      void client.invalidateQueries({ queryKey: key });
    }
    refreshAppeals(client);
    return res;
  };
  const next = (queues.get(a.id) ?? Promise.resolve()).then(run, run);
  queues.set(a.id, next);
  const forget = () => {
    if (queues.get(a.id) === next) queues.delete(a.id);
  };
  next.then(forget, forget);
  return next;
}

export function useAppealAct() {
  const client = useQueryClient();
  return (a: { id: string; version: number }, send: Send) => runAppealAct(client, a, send);
}
