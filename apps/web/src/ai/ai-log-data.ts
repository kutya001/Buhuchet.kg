import { AiLogList, AiLogRecord, AiUndone, ListValues, type AiLogRow } from '@buhuchet/shared';
import { queryOptions } from '@tanstack/react-query';
import { api, apiFailure, callApi } from '../api-client';

/*
 * Журнал обращений через ИИ (доработки 25.12.2026, П7): чьи обращения показать — `mine` только свои (окно
 * «Мой ИИ»), `org` всей организации (владелец), `all` всей платформы (Админка).
 */

export type AiLogScope = 'mine' | 'org' | 'all';

const orgLog = api.api.ai.log;
const adminLog = api.api.admin.ai.log;
const own = (scope: AiLogScope) => (scope === 'mine' ? { mine: '1' as const } : {});

export const AI_LOG_GRID = { mine: 'ai.mylog', org: 'ai.orglog', all: 'ai.log' } as const;

type ListParams = NonNullable<Parameters<typeof adminLog.$get>[0]>['query'];

export async function fetchAiLog(
  scope: AiLogScope,
  params: ListParams,
): Promise<AiLogList & { items: AiLogRow[] }> {
  const res = await (scope === 'all'
    ? adminLog.$get({ query: params })
    : orgLog.$get({ query: { ...params, ...own(scope) } }));
  if (!res.ok) throw await apiFailure(res);
  return AiLogList.parse(await res.json());
}

export async function fetchAiLogValues(scope: AiLogScope, col: string, q?: string) {
  const query = q ? { col, q } : { col };
  const res = await (scope === 'all'
    ? adminLog.values.$get({ query })
    : orgLog.values.$get({ query: { ...query, ...own(scope) } }));
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
}

export const exportAiLog = (scope: AiLogScope, params: ListParams, cols: string) =>
  scope === 'all'
    ? adminLog.export.$get({ query: { ...params, cols } })
    : orgLog.export.$get({ query: { ...params, cols, ...own(scope) } });

/** Сама запись не меняется, а «Отменить изменение» зависит от того, что в записи сейчас: читаем заново. */
export const aiLogRecordQuery = (admin: boolean, id: number) =>
  queryOptions({
    queryKey: ['ai', 'log', admin ? 'all' : 'org', id],
    queryFn: async () => {
      const param = { id: String(id) };
      const res = await (admin ? adminLog : orgLog)[':id'].$get({ param });
      if (!res.ok) throw await apiFailure(res);
      return AiLogRecord.parse(await res.json());
    },
    staleTime: 0,
    retry: false,
  });

/** «Отменить изменение» (П16): возвращает сервер, причина нужна только откату статуса. */
export const undoAiChange = (id: number, reason: string) =>
  callApi(() => orgLog[':id'].undo.$post({ param: { id: String(id) }, json: { reason } }));
export const parseUndone = (v: unknown) => AiUndone.parse(v).undone;
