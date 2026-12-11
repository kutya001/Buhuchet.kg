import {
  DmAdminLinkList,
  DmLinkCard,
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
import type { DmSide } from './tokens-data';

/*
 * «Витрина данных» → «Ссылки» (доработки 11.12.2026: дашборды, блоки 5 и 6): список, окно «Новая
 * ссылка на дашборд», окно ссылки с журналом, «Сменить код», «Сообщать мне об открытиях», «Отозвать» —
 * `/api/dm/links` (право «Выдавать ссылки на дашборды»); в Админке — ссылки всех организаций, окно без
 * адреса и кода и «Отозвать» — `/api/admin/dm/links`; выключатель «Дашборды по ссылке» на вкладке
 * «Настройки» — `/api/org/dash-links`.
 */

/** Ключ списка (`GRID_KEYS`; прототип `'dm-links'`): у Админки — со столбцом «Организация». */
export const DM_LINK_GRID = { org: 'dm.lnk', admin: 'dm.lnk.adm' } as const;

/** Строка списка: у Админки — с организацией. */
export type LinkRow = DmLinkRow & { orgName?: string | null };

const client = () => api.api.dm.links;
const adminClient = () => api.api.admin.dm.links;

export const fetchLinks =
  (side: DmSide): FetchListPage<LinkRow> =>
  async (params) => {
    if (side === 'admin') {
      const res = await adminClient().$get({ query: params });
      if (!res.ok) throw await apiFailure(res);
      return DmAdminLinkList.parse(await res.json());
    }
    const res = await client().$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return DmLinkList.parse(await res.json());
  };

export const fetchLinkValues = (side: DmSide) => async (col: string, q?: string) => {
  const query = q ? { col, q } : { col };
  const res = await (side === 'admin'
    ? adminClient().values.$get({ query })
    : client().values.$get({ query }));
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

export const revokeLink = (side: DmSide, id: string) =>
  callApi(() =>
    side === 'admin'
      ? adminClient()[':id'].revoke.$post({ param: { id } })
      : client()[':id'].revoke.$post({ param: { id } }),
  );

/**
 * Окно ссылки (прототип `dlDlg`): у организации — с адресом и кодом, у Админки — без них. Ответ с кодом
 * не задерживается в памяти после закрытия окна (`gcTime: 0`).
 */
export const linkCardQuery = (side: DmSide, id: string) =>
  queryOptions({
    queryKey: ['dm', side, 'link-card', id],
    queryFn: async () => {
      const res = await (side === 'admin'
        ? adminClient()[':id'].$get({ param: { id } })
        : client()[':id'].$get({ param: { id } }));
      if (!res.ok) throw await apiFailure(res);
      return DmLinkCard.parse(await res.json());
    },
    gcTime: 0,
  });

/** «Сменить код» (прототип `dlRecode`): новый код и адрес — окно «Новый код». */
export const recodeLink = (id: string) =>
  callApi(() => client()[':id'].code.$post({ param: { id } }));

/** «Сообщать мне об открытиях» в окне ссылки (только выдавшему). */
export const setLinkNotify = (id: string, notify: boolean) =>
  callApi(() => client()[':id'].notify.$post({ param: { id }, json: { notify } }));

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
