import { AiConnections } from '@buhuchet/shared';
import { queryOptions } from '@tanstack/react-query';
import { api, apiFailure } from '../api-client';

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };

const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

/** Действующие подключения: у владельца — всей организации; и адрес для Claude. */
export const aiConnectionsQuery = queryOptions({
  queryKey: ['ai', 'connections'],
  queryFn: async () =>
    json(await api.api.ai.connections.$get({ query: {} }), (v) => AiConnections.parse(v)),
});
