'use client';

import { dashHas, dmValue, type Dash, type DashCol, type DashRow } from '@buhuchet/domain';
import { DmDashData } from '@buhuchet/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ApiResult } from '../../api-client';
import type { ApiErrorLike } from '../../l10n/translate';
import { dashColsOf } from './dash-model';

/*
 * Данные дашборда частями (доработки 11.12.2026, блок 1, пункты 3 и 7; этап 0 — сервер): первая часть
 * говорит, сколько частей всего и «Данные на …» (`at`); остальные часть за частью с тем же `at`. Пока
 * шли части, результат в памяти сменился (`dm_dash_stale`) — всё заново. Один загрузчик на «Вывод»
 * (`/api/dm/dash/data`), страницу по ссылке (`/api/d/<адрес>/data`) и блок страницы контрагента
 * (`/api/page/…/dash/<номер>/data`): у них разные пути, ответ один. Без React Query — страницы вне
 * программы его не подключают.
 */

export interface DashPartInput {
  refresh: boolean;
  part: number;
  at: string | null;
}

export type DashFetch = (input: DashPartInput) => Promise<ApiResult<unknown>>;

/** Загруженный результат: столбцы, строки (деньги — тыйыны), «Данные на», опубликованный дашборд. */
export interface DashLoaded {
  cols: DashCol[];
  rows: DashRow[];
  at: string;
  rowCount: number;
  more: boolean;
  max: number;
  /** Дашборд из первой части (у «Вывода» и блока страницы контрагента); по ссылке — со страницей. */
  dash: Dash | null;
  /** «Версия N» опубликованного дашборда; 0 — дашборд пришёл не с данными (ссылка). */
  number: number;
  /** Своё представление сотрудника (этап 2, блок 3): его дашборд и версия, от которой оно сделано. */
  own: DashOwn | null;
  /** Админка: у дашборда есть неопубликованный черновик. */
  draft: boolean;
}

/** Своё представление: дашборд, версия вида по умолчанию, от которой оно сделано, когда изменено. */
export interface DashOwn {
  dash: Dash;
  number: number;
  changedAt: string;
}

export type DashLoadResult = { ok: true; data: DashLoaded } | { ok: false; error: ApiErrorLike };

/**
 * Идёт прежний запрос этого человека или заняты места запуска — ждать, как «Показать» (`out-data.ts`);
 * по ссылке — занято место ссылок (`dm_link_busy`, сервер уже ждал 2 с).
 */
const BUSY = new Set(['dm_busy', 'dm_busy_all', 'dm_link_busy']);
const BUSY_RETRIES = 20;
const BUSY_DELAY_MS = 1_000;
const STALE_RETRIES = 2;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Все части результата; `refresh` — «Обновить данные» (только у первой части). */
export async function loadDash(fetchPart: DashFetch, refresh: boolean): Promise<DashLoadResult> {
  let stale = 0;
  let busy = 0;
  let fresh = refresh;
  for (;;) {
    const first = await fetchPart({ refresh: fresh, part: 0, at: null });
    if (!first.ok) {
      if (BUSY.has(first.error.code) && busy++ < BUSY_RETRIES) {
        await pause(BUSY_DELAY_MS);
        continue;
      }
      return { ok: false, error: first.error };
    }
    const head = DmDashData.safeParse(first.data);
    if (!head.success) return { ok: false, error: { code: 'unknown', message: '' } };
    const cols = dashColsOf(head.data.columns);
    const raw: unknown[][] = [...head.data.rows];
    let broken: ApiErrorLike | null = null;
    for (let part = 1; part < head.data.parts; part++) {
      const next = await fetchPart({ refresh: false, part, at: head.data.at });
      if (!next.ok) {
        broken = next.error;
        break;
      }
      const parsed = DmDashData.safeParse(next.data);
      if (!parsed.success) {
        broken = { code: 'unknown', message: '' };
        break;
      }
      raw.push(...parsed.data.rows);
    }
    if (broken) {
      if (broken.code === 'dm_dash_stale' && stale++ < STALE_RETRIES) {
        fresh = false;
        continue;
      }
      return { ok: false, error: broken };
    }
    const meta = head.data.dash;
    const body = meta?.body;
    const own = meta?.own && dashHas(meta.own.body as Dash | null) ? meta.own : null;
    return {
      ok: true,
      data: {
        cols,
        rows: raw.map((r) => cols.map((c, i) => dmValue(c.type, r[i]))),
        at: head.data.at,
        rowCount: head.data.rowCount,
        more: head.data.more,
        max: head.data.max,
        dash: dashHas(body as Dash | null) ? (body as Dash) : null,
        number: meta?.number ?? 0,
        own: own ? { dash: own.body as Dash, number: own.number, changedAt: own.changedAt } : null,
        draft: meta?.draft ?? false,
      },
    };
  }
}

export interface DashDataState {
  data: DashLoaded | null;
  error: ApiErrorLike | null;
  loading: boolean;
  refreshing: boolean;
  refresh: () => void;
}

/**
 * Данные дашборда для экрана: грузятся при открытии и при смене `key` (шаблон, параметры); «Обновить
 * данные» — `refresh()`. Ответ старого запроса после нового не показывается; пока грузится новый `key`,
 * на экране — прежние данные (`loading`). `enabled = false` — запроса нет (например, конструктор Админки
 * ещё не знает организацию предпросмотра), экран ждёт (`loading`).
 */
export function useDashData(key: string, fetchPart: DashFetch, enabled = true): DashDataState {
  const [state, setState] = useState<{
    key: string | null;
    data: DashLoaded | null;
    error: ApiErrorLike | null;
  }>({ key: null, data: null, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);
  const fetchRef = useRef(fetchPart);
  const keyRef = useRef(key);
  const enabledRef = useRef(enabled);
  useLayoutEffect(() => {
    fetchRef.current = fetchPart;
    keyRef.current = key;
    enabledRef.current = enabled;
  });
  const apply = useCallback((n: number, k: string, res: DashLoadResult) => {
    if (n !== seq.current) return;
    setState((old) =>
      res.ok
        ? { key: k, data: res.data, error: null }
        : { key: k, data: old.data, error: res.error },
    );
    setRefreshing(false);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const n = ++seq.current;
    void loadDash(fetchRef.current, false).then((res) => apply(n, key, res));
  }, [key, apply, enabled]);
  const refresh = useCallback(() => {
    if (!enabledRef.current) return;
    const n = ++seq.current;
    setRefreshing(true);
    void loadDash(fetchRef.current, true).then((res) => apply(n, keyRef.current, res));
  }, [apply]);
  return {
    data: state.data,
    error: state.error,
    loading: state.key !== key,
    refreshing,
    refresh,
  };
}
