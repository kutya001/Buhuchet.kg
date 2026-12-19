'use client';

import { AdminBikList, type BikCreate, type BikUpdate } from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi } from '../api-client';

/*
 * Запросы вкладки «БИК банков» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …», П5; прототип v107–v108
 * admin/platform-dicts-bik.js). Ключ — под `['admin', 'pdicts']`: загрузка выгрузки НБКР и её откат
 * перечитывают вкладку вместе с остальными справочниками (`usePdictsRefresh`).
 */

const bik = api.api.admin.bik;

export const BIK_KEY = ['admin', 'pdicts', 'bik'] as const;

/** Вкладка целиком: БИК по порядку, «В реквизитах» и провайдеры для столбца «Банк» и окна. */
export const bikListQuery = queryOptions({
  queryKey: [...BIK_KEY, 'tab'],
  queryFn: async () => {
    const res = await bik.$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminBikList.parse(await res.json());
  },
});

export const createBik = (body: BikCreate) => callApi(() => bik.$post({ json: body }));

export const updateBik = (code: string, body: BikUpdate) =>
  callApi(() => bik[':bik'].$put({ param: { bik: code }, json: body }));

/** После правки БИК: вкладка, её история и справочник для поля «БИК» счетов. */
export function useBikRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: BIK_KEY });
    void client.invalidateQueries({ queryKey: ['list', 'pdicts.bik'] });
  }, [client]);
}
