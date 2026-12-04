'use client';

import {
  AdminAvgWages,
  type AvgWageForm,
  type AvgWageUpdate,
  type IpSelfRateForm,
  type IpSelfRateUpdate,
} from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi } from '../api-client';

/*
 * Запросы вкладки «Среднемесячная зарплата» (доработки 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за
 * себя…», П5; прототип v192 admin/avg-wage.js). Ключ — под `['admin', 'pdicts']`: загрузка из Excel и её
 * откат перечитывают вкладку вместе с остальными справочниками (`usePdictsRefresh`).
 */

const wages = api.api.admin['avg-wages'];
const rates = api.api.admin['ip-self-rates'];

export const AVG_WAGE_KEY = ['admin', 'pdicts', 'smz'] as const;

/** Вкладка целиком: записи, ставки, УГНС для окна и столбца, предупреждения. */
export const avgWagesQuery = queryOptions({
  queryKey: [...AVG_WAGE_KEY, 'tab'],
  queryFn: async () => {
    const res = await wages.$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminAvgWages.parse(await res.json());
  },
});

export const createAvgWage = (body: AvgWageForm) => callApi(() => wages.$post({ json: body }));

export const updateAvgWage = (key: string, body: AvgWageUpdate) =>
  callApi(() => wages[':key'].$put({ param: { key }, json: body }));

export const deleteAvgWage = (key: string, version: number) =>
  callApi(() => wages[':key'].$delete({ param: { key }, query: { version: String(version) } }));

export const createIpSelfRate = (body: IpSelfRateForm) =>
  callApi(() => rates.$post({ json: body }));

export const updateIpSelfRate = (key: string, body: IpSelfRateUpdate) =>
  callApi(() => rates[':key'].$put({ param: { key }, json: body }));

export const deleteIpSelfRate = (key: string, version: number) =>
  callApi(() => rates[':key'].$delete({ param: { key }, query: { version: String(version) } }));

/** После правки записи или ставки: вкладка, её история и список. */
export function useAvgWageRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: AVG_WAGE_KEY });
    void client.invalidateQueries({ queryKey: ['list', 'pdicts.smz'] });
  }, [client]);
}
