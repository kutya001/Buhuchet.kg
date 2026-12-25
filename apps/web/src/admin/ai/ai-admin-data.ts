import type { ListFilterValue } from '@buhuchet/domain';
import {
  AiAdminConnectionList,
  AiAdminSummary,
  ListValues,
  type AiAdminConnection,
  type AiAdminSettingsRequest,
} from '@buhuchet/shared';
import { useToast, type ToastOptions } from '@buhuchet/ui';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, apiFailure, callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import type { FetchListPage } from '../../lists/use-list-page';

/** Админка → «ИИ» (доработки 25.12.2026, П12): запросы и сохранение настроек. */

export const aiAdminSummaryQuery = queryOptions({
  queryKey: ['admin', 'ai-summary'],
  queryFn: async () => {
    const res = await api.api.admin.ai.summary.$get();
    if (!res.ok) throw await apiFailure(res);
    return AiAdminSummary.parse(await res.json());
  },
});

export const AI_CONNECTIONS_KEY = 'ai.conns';

export const fetchAiConnections: FetchListPage<AiAdminConnection> = async (params) => {
  const res = await api.api.admin.ai.connections.$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return AiAdminConnectionList.parse(await res.json());
};

export const fetchAiConnectionValues = async (col: string, q?: string) => {
  const res = await api.api.admin.ai.connections.values.$get({ query: q ? { col, q } : { col } });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};

export const liveConnectionsFilter: Record<string, ListFilterValue> = {
  st: { type: 'enum', vals: ['on', 'stopped'] },
};

/** После отключения и смены настроек — перечитать плашки, число у вкладки и список. */
export function useAiAdminRefresh() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: aiAdminSummaryQuery.queryKey });
    void client.invalidateQueries({ queryKey: ['list', AI_CONNECTIONS_KEY] });
  };
}

/** Одна правка настроек ИИ платформы: переключатель сохраняется сразу, как в прототипе. */
export function useAiAdminSave() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useAiAdminRefresh();
  const [busy, setBusy] = useState(false);
  const save = async (
    version: number,
    set: AiAdminSettingsRequest['set'],
    done: string,
    options: ToastOptions = {},
  ) => {
    if (busy) return;
    setBusy(true);
    const res = await callApi(() => api.api.admin.ai.settings.$patch({ json: { version, set } }));
    setBusy(false);
    if (!res.ok) {
      refresh();
      return toast(errorText(res.error), { bad: true });
    }
    client.setQueryData(aiAdminSummaryQuery.queryKey, AiAdminSummary.parse(res.data));
    void client.invalidateQueries({ queryKey: ['list', AI_CONNECTIONS_KEY] });
    toast(t(done as Parameters<typeof t>[0]), options);
  };
  return { busy, save };
}
