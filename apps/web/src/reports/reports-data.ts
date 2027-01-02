'use client';

import {
  AssignmentMassOptions,
  ContractorMonthPay,
  DueChangeReasons,
  ManualReportOptions,
  PastReports,
  ReportCard,
  ReportIpSelf,
  ReportList,
  ReportMatrix,
  ReportMonthOverview,
  ReportMonthSummary,
  ReportTabCounts,
  ResponsibleOptions,
} from '@buhuchet/shared';
import type { ShellCount } from '@buhuchet/ui';
import { queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { REFERENCE_STALE_TIME } from '../query';
import { useCallback } from 'react';
import { api, apiFailure } from '../api-client';

/**
 * Данные модуля «Отчеты для сдачи» через TanStack Query: счётчики вкладок, плашки и числа быстрого
 * фильтра, карточка отчёта, списки окна «Разовый отчёт», причины изменения срока, сетка «Кто что
 * сдаёт», окно массового назначения, числа «Календаря», сотрудники для «сменить». После действия —
 * `useReportsRefresh`.
 */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };

const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

/** Вкладки списка с плашками и быстрым фильтром (прототип repTabs). */
export const REPORT_LIST_TABS = ['week', 'overdue', 'waiting', 'all'] as const;
export type ReportListTab = (typeof REPORT_LIST_TABS)[number];

const summaryFn = async () =>
  json(await api.api.reports['tab-counts'].$get(), (v) => ReportTabCounts.parse(v));

/** Счётчики вкладок, плашки, числа «Все / Сдать / Уплатить» (прототип counts, renderReports). */
export const reportSummaryQuery = queryOptions({
  queryKey: ['reports', 'summary'],
  queryFn: summaryFn,
});

/** Итог месяца вкладки «По месяцам» и числа «Все / Сдать / Уплатить» (прототип v90 `rmRender`). */
export const reportMonthSummaryQuery = (month: string) =>
  queryOptions({
    queryKey: ['reports', 'months', month],
    queryFn: async () =>
      json(await api.api.reports['month-summary'].$get({ query: { month } }), (v) =>
        ReportMonthSummary.parse(v),
      ),
  });

/** Обзор «Какие отчёты в каком месяце» (доработки 29.11.2026): 12 месяцев вокруг выбранного. */
export const reportMonthOverviewQuery = (month: string, quick: 'all' | 'sub' | 'pay') =>
  queryOptions({
    queryKey: ['reports', 'months-overview', month, quick],
    queryFn: async () =>
      json(await api.api.reports['month-overview'].$get({ query: { month, quick } }), (v) =>
        ReportMonthOverview.parse(v),
      ),
  });

/**
 * Все отчёты контрагента для «По месяцам» вкладки «Отчёты к сдаче» его карточки (прототип v90
 * `rmCardHtml`): тот же метод списка, «Все записи»; план по месяцам строит правило `monthPlan` домена.
 * Ключ — под списком `cps.reports`: после действия с отчётом перечитывается вместе с ним.
 */
export const contractorMonthReportsQuery = (contractorId: string) =>
  queryOptions({
    queryKey: ['list', 'cps.reports', 'months', contractorId],
    queryFn: async () =>
      json(
        await api.api.reports.$get({ query: { tab: 'all', contractorId, size: 'all' } }),
        (v) => ReportList.parse(v).items,
      ),
  });

/**
 * «К оплате клиенту» месяца в карточке контрагента (задача К4; прототип v94 `rmToPay`, `rmPayText`):
 * строки, итог, реквизит для налогов и текст для клиента — с сервера. Ключ — под планом месяцев
 * карточки: после действия с отчётом перечитывается вместе с ним.
 */
export const contractorMonthPayQuery = (contractorId: string, month: string) =>
  queryOptions({
    queryKey: ['list', 'cps.reports', 'months', contractorId, 'pay', month],
    queryFn: async () =>
      json(
        await api.api.contractors[':id']['month-pay'].$get({
          param: { id: contractorId },
          query: { month },
        }),
        (v) => ContractorMonthPay.parse(v),
      ),
  });

/**
 * Числа у вкладок (прототип repTabs): «В этом месяце» (прототип v186 `c.month`), «Просрочено» — красным,
 * «Ожидают подтверждения»; у «Все отчёты» числа нет. Ноль — серым, как в прототипе (`badge` без цвета).
 */
export const reportTabCounts = (
  s: Pick<ReportTabCounts, 'thisMonth' | 'overdue' | 'waiting'>,
): Partial<Record<string, ShellCount>> => ({
  week: { value: s.thisMonth },
  overdue: { value: s.overdue, tone: 'red' },
  waiting: { value: s.waiting },
});

/**
 * Подсказка «Подключите виды отчётов» (прототип modules/tax-pick.js, `txNote`): пока нет ни одного
 * подключённого вида — с кнопкой «Выбрать налоги» у права «Вести справочники организации», без него —
 * «Подключает владелец»; вид подключён — подсказки нет.
 */
export const noTypesHint = (
  items: readonly { enabled: boolean }[],
  canDicts: boolean,
): 'pick' | 'owner' | null => (items.some((x) => x.enabled) ? null : canDicts ? 'pick' : 'owner');

export const reportTabCountsQuery = queryOptions({
  queryKey: ['reports', 'summary'],
  queryFn: summaryFn,
  select: reportTabCounts,
});

/** Карточка отчёта: поля строки, сдача, строки суммы, файлы, история. */
export function reportQuery(id: string) {
  return queryOptions({
    queryKey: ['reports', 'card', id],
    queryFn: async () =>
      json(await api.api.reports[':id'].$get({ param: { id } }), (v) => ReportCard.parse(v)),
  });
}

/**
 * «Взнос ИП за себя» окон «Сумма к уплате» и «Сдан» (доработки 04.12.2026); ключ — под карточкой отчёта:
 * перечитывается вместе с ней после действия с отчётом.
 */
export const reportIpSelfQuery = (id: string) =>
  queryOptions({
    queryKey: ['reports', 'card', id, 'ip-self'],
    queryFn: async () =>
      json(await api.api.reports[':id']['ip-self'].$get({ param: { id } }), (v) =>
        ReportIpSelf.parse(v),
      ),
    staleTime: 0,
  });

/** Списки окна «Разовый отчёт»: контрагенты в области и подключённые виды. */
export const manualOptionsQuery = queryOptions({
  queryKey: ['reports', 'manual-options'],
  queryFn: async () =>
    json(await api.api.reports['manual-options'].$get(), (v) => ManualReportOptions.parse(v)),
});

/** Справочник платформы «Причины изменения срока отчёта» — действующие, по порядку справочника. */
export const dueReasonsQuery = queryOptions({
  queryKey: ['reports', 'due-reasons'],
  queryFn: async () =>
    json(await api.api['due-change-reasons'].$get({ query: {} }), (v) =>
      DueChangeReasons.parse(v).items.filter((r) => r.active),
    ),
  staleTime: REFERENCE_STALE_TIME,
});

/** Сетка «Кто что сдаёт» с поиском оболочки по названию и ИНН (прототип renderMatrix). */
export function reportMatrixQuery(q: string) {
  return queryOptions({
    queryKey: ['reports', 'matrix', q],
    queryFn: async () =>
      json(await api.api.reports.matrix.$get({ query: q ? { q } : {} }), (v) =>
        ReportMatrix.parse(v),
      ),
  });
}

/**
 * Окно «Назначить отчёт нескольким контрагентам»: виды, выбранный вид и контрагенты в области; `fromMonth` —
 * выбранный прошлый период (доработки 03.12.2026, часть Б, П1), пусто — с текущего.
 */
export function massAssignQuery(type: string | null, fromMonth: string | null = null) {
  return queryOptions({
    queryKey: ['reports', 'mass', type ?? '', fromMonth ?? ''],
    queryFn: async () =>
      json(
        await api.api.assignments.mass.$get({
          query: { ...(type ? { type } : {}), ...(fromMonth ? { fromMonth } : {}) },
        }),
        (v) => AssignmentMassOptions.parse(v),
      ),
    staleTime: 30_000,
  });
}

/** Действующие сотрудники для «сменить» ответственного в карточке отчёта. */
export const responsibleOptionsQuery = queryOptions({
  queryKey: ['reports', 'responsible-options'],
  queryFn: async () =>
    json(await api.api.assignments['responsible-options'].$get(), (v) =>
      ResponsibleOptions.parse(v),
    ),
  staleTime: 60_000,
});

/**
 * После действия с отчётом — перечитать карточки, списки вкладок и дня «Календаря», счётчики, сетку
 * «Кто что сдаёт», числа «Календаря» и блоки «Файлы»; у контрагента — «Отчёты к сдаче» карточки (сумма
 * к уплате и новый статус видны сразу, без переключения вкладок), число просроченных на вкладке,
 * «Деньги», «Файлы», «История» и столбцы списка (прототип refreshAll: перерисовывает экран и все
 * открытые карточки).
 */
export function refreshReports(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ['reports', 'summary'] });
  void client.invalidateQueries({ queryKey: ['reports', 'card'] });
  void client.invalidateQueries({ queryKey: ['reports', 'past'] });
  void client.invalidateQueries({ queryKey: ['reports', 'matrix'] });
  void client.invalidateQueries({ queryKey: ['reports', 'months'] });
  void client.invalidateQueries({ queryKey: ['files', 'report'] });
  for (const tab of [...REPORT_LIST_TABS, 'calendar', 'months'])
    void client.invalidateQueries({ queryKey: ['list', `reports.${tab}`] });
  // Списки «Контрагентов» — вкладки модуля и «Отчёты к сдаче» карточки: ключи `['list', 'cps.<вкладка>', …]`.
  void client.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] === 'list' &&
      typeof q.queryKey[1] === 'string' &&
      q.queryKey[1].startsWith('cps.'),
  });
  void client.invalidateQueries({ queryKey: ['contractors', 'card'] });
  void client.invalidateQueries({ queryKey: ['contractors', 'summary'] });
  void client.invalidateQueries({ queryKey: ['contractors', 'tab-counts'] });
  void client.invalidateQueries({ queryKey: ['contractors', 'history'] });
  void client.invalidateQueries({ queryKey: ['files', 'contractor'] });
  void client.invalidateQueries({ queryKey: ['money', 'contractor'] });
}

export function useReportsRefresh() {
  const client = useQueryClient();
  return useCallback(() => refreshReports(client), [client]);
}

/** «Закрыть прошлые отчёты»: что закрыть и что отменить — по всей организации, только владельцу. */
export const pastReportsQuery = {
  queryKey: ['reports', 'past'],
  queryFn: async () => json(await api.api.reports.past.$get(), (v) => PastReports.parse(v)),
};
