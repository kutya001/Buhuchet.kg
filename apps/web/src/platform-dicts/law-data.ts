'use client';

import type { LawLinkDict } from '@buhuchet/domain';
import {
  AdminLawActs,
  AdminLawLinks,
  type AdminLawActCreate,
  type AdminLawActUpdate,
  type AdminLawLinksSave,
} from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi } from '../api-client';

/*
 * Запросы вкладки «Акты и редакции» и окна «Ссылки на закон» (доработки 30.11.2026, план разработки
 * 01.12.2026, этап 1, П6–П7). Ключи — под `['admin', 'pdicts']`: загрузка из Excel и её откат
 * перечитывают их вместе с остальными справочниками (`usePdictsRefresh`).
 */

const acts = api.api.admin['law-acts'];
const links = api.api.admin['law-links'][':dict'][':code'];

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };
const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

export const LAW_KEY = ['admin', 'pdicts', 'law'] as const;

/** Ключ `lawCatalogQuery` (`dicts/dicts-data.ts`): ссылки на закон в описаниях записей. */
export const LAW_CATALOG_KEY = ['dicts', 'law'] as const;

/** Акты с числом ссылок по редакциям. */
export const lawActsQuery = queryOptions({
  queryKey: [...LAW_KEY, 'acts'],
  queryFn: async () => json(await acts.$get(), (v) => AdminLawActs.parse(v)),
});

/** Ссылки записи справочника (окно и блок записи). */
export const recordLawQuery = (dict: LawLinkDict, code: string) =>
  queryOptions({
    queryKey: [...LAW_KEY, 'links', dict, code],
    queryFn: async () =>
      json(await links.$get({ param: { dict, code } }), (v) => AdminLawLinks.parse(v)),
  });

export const createLawAct = (body: AdminLawActCreate) => callApi(() => acts.$post({ json: body }));

export const updateLawAct = (key: string, body: AdminLawActUpdate) =>
  callApi(() => acts[':key'].$put({ param: { key }, json: body }));

export const deleteLawAct = (key: string, version: number) =>
  callApi(() => acts[':key'].$delete({ param: { key }, query: { version: String(version) } }));

export const moveLawAct = (key: string, version: number, from: string | null) =>
  callApi(() => acts[':key'].move.$post({ param: { key }, json: { version, from } }));

export const saveRecordLaw = (dict: LawLinkDict, code: string, body: AdminLawLinksSave) =>
  callApi(() => links.$put({ param: { dict, code }, json: body }));

/** После правки акта или ссылок: акты, ссылки записей, история и списки справочников. */
export function useLawRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: ['admin', 'pdicts'] });
    void client.invalidateQueries({ queryKey: ['list', 'pdicts.lawacts'] });
    // Строка «Закон» в описаниях записей и плитка «Акты и редакции» (этап 2, П10).
    void client.invalidateQueries({ queryKey: LAW_CATALOG_KEY });
    void client.invalidateQueries({ queryKey: ['dicts', 'platform'] });
  }, [client]);
}
