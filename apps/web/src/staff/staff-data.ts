'use client';

import {
  Employee,
  HandoverPreview,
  ListValues,
  PhoneCodes,
  RoleList,
  StaffTabCounts,
  Substitutions,
} from '@buhuchet/shared';
import type { ShellCount } from '@buhuchet/ui';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure } from '../api-client';

/**
 * Данные окон модуля «Сотрудники» через TanStack Query: карточка сотрудника, все роли для выбора,
 * роль новых сотрудников из учётной политики, коды телефонов. Окно с полями открывается, когда
 * данные уже есть (`fetchQuery`): фокус сразу встаёт в первое поле. После правки —
 * `useStaffRefresh`.
 */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };

const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

/** Справочник «Коды телефонов» — один раз за сеанс страницы. */
export const phoneCodesQuery = queryOptions({
  queryKey: ['phone-codes'],
  queryFn: async () => json(await api.api['phone-codes'].$get(), (v) => PhoneCodes.parse(v).items),
  staleTime: Infinity,
});

/** «Передать дела»: что числится за сотрудником и кому можно передать (право «Сотрудники и роли»). */
export const handoverQuery = (id: string) =>
  queryOptions({
    queryKey: ['staff', 'handover', id],
    queryFn: async () =>
      json(await api.api.staff[':id'].handover.$get({ param: { id } }), (v) =>
        HandoverPreview.parse(v),
      ),
    staleTime: 0,
  });

/** Блок «Замещение»: замещения сотрудника и кого можно выбрать заместителем (версия 223, П4). */
export const substitutionsQuery = (id: string) =>
  queryOptions({
    queryKey: ['staff', 'substitutions', id],
    queryFn: async () =>
      json(await api.api.staff[':id'].substitutions.$get({ param: { id } }), (v) =>
        Substitutions.parse(v),
      ),
  });

/** Все роли организации по названию — для «Роль» в формах (только с правом «Сотрудники и роли»). */
export const allRolesQuery = queryOptions({
  queryKey: ['roles', 'all'],
  queryFn: async () =>
    json(
      await api.api.roles.$get({ query: { size: 'all', sort: 'name.asc' } }),
      (v) => RoleList.parse(v).items,
    ),
});

/**
 * Роли сотрудников списка — столбцы доски «по роли» у того, кто не видит список ролей (без права
 * «Сотрудники и роли»): значения того же списка, что видит сотрудник.
 */
export const boardRoleQuery = queryOptions({
  queryKey: ['staff', 'board-role'],
  queryFn: async () =>
    json(await api.api.staff.values.$get({ query: { col: 'role' } }), (v) =>
      ListValues.parse(v)
        .items.filter((x) => x.value !== '' && x.label !== null)
        .map((x) => ({ key: x.value, label: x.label ?? '' })),
    ),
});

/** Счётчик вкладки; ноль показывается серым, как у вкладок модуля в прототипе; null — вкладки нет. */
const tabCount = (value: number | null): ShellCount | undefined =>
  value === null ? undefined : { value };

/**
 * Счётчики вкладок модуля (прототип staffTabs): у «Сотрудников» — активных сотрудников, у «Ролей» —
 * ролей (с правом «Сотрудники и роли»).
 */
export const staffTabCountsQuery = queryOptions({
  queryKey: ['staff', 'tab-counts'],
  queryFn: async (): Promise<Partial<Record<string, ShellCount>>> => {
    const counts = await json(await api.api.staff['tab-counts'].$get(), (v) =>
      StaffTabCounts.parse(v),
    );
    return { list: tabCount(counts.list), roles: tabCount(counts.roles) };
  },
});

/** Карточка сотрудника. */
export const employeeQuery = (id: string) =>
  queryOptions({
    queryKey: ['staff', id],
    queryFn: async () =>
      json(await api.api.staff[':id'].$get({ param: { id } }), (v) => Employee.parse(v)),
  });

export function useEmployee(id: string) {
  return useQuery(employeeQuery(id));
}

/**
 * После правки сотрудника или роли — перечитать всё, что её показывает: карточки, списки сотрудников
 * и ролей, роли для выбора.
 */
export function useStaffRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: ['staff'] });
    void client.invalidateQueries({ queryKey: ['roles'] });
    void client.invalidateQueries({ queryKey: ['role'] });
    void client.invalidateQueries({ queryKey: ['list', 'staff.list'] });
    void client.invalidateQueries({ queryKey: ['list', 'staff.roles'] });
  }, [client]);
}
