import {
  DmLinkForm,
  DmLinkList,
  DmLinkReady,
  ListValues,
  OrgDashLinks,
  type DmLinkCreate,
  type DmLinkRow,
} from '@buhuchet/shared';
import { queryOptions } from '@tanstack/react-query';
import { api, apiFailure, callApi } from '../api-client';
import type { FetchListPage } from '../lists/use-list-page';

/*
 * «Витрина данных» → «Ссылки» (доработки 11.12.2026: дашборды, блок 5, пункты 1–4; этап 1): список,
 * окно «Новая ссылка на дашборд», «Отозвать» — `/api/dm/links` (право «Выдавать ссылки на дашборды»);
 * выключатель «Дашборды по ссылке» на вкладке «Настройки» — `/api/org/dash-links`.
 */

/** Ключ списка (`GRID_KEYS`; прототип `'dm-links'`). */
export const DM_LINK_GRID = 'dm.lnk';

const client = () => api.api.dm.links;

export const fetchLinks: FetchListPage<DmLinkRow> = async (params) => {
  const res = await client().$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return DmLinkList.parse(await res.json());
};

export const fetchLinkValues = async (col: string, q?: string) => {
  const res = await client().values.$get({ query: q ? { col, q } : { col } });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};

export const exportLinks = (query: Record<string, string> & { cols: string }) =>
  client().export.$get({ query });

/** Что мешает выдаче, шаблоны, контрагенты и сроки: строка над списком и окно «+ Ссылка». */
export const linkFormQuery = () =>
  queryOptions({
    queryKey: ['dm', 'org', 'link-form'],
    queryFn: async () => {
      const res = await client().form.$get();
      if (!res.ok) throw await apiFailure(res);
      return DmLinkForm.parse(await res.json());
    },
  });

export const issueLink = (body: DmLinkCreate) => callApi(() => client().$post({ json: body }));

export const revokeLink = (id: string) =>
  callApi(() => client()[':id'].revoke.$post({ param: { id } }));

/** Ответ выдачи: адрес и код — один раз. */
export const readyOf = (data: unknown) => DmLinkReady.safeParse(data);

/** «Дашборды по ссылке» на вкладке «Настройки»: демо и сколько ссылок действует. */
export const orgDashLinksQuery = () =>
  queryOptions({
    queryKey: ['org', 'dash-links'],
    queryFn: async () => {
      const res = await api.api.org['dash-links'].$get();
      if (!res.ok) throw await apiFailure(res);
      return OrgDashLinks.parse(await res.json());
    },
  });
