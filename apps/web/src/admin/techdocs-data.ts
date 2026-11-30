import type { TdocList } from '@buhuchet/domain';
import {
  AdminApiMethodCard,
  AdminApiMethodList,
  AdminApiSchemaFields,
  AdminTdocAbout,
  AdminTdocList,
  AdminTdocModule,
  AdminTechDb,
  AdminTechDocsMeta,
  ListValues,
  type AdminApiMethod,
  type AdminTdocRow,
} from '@buhuchet/shared';
import { queryOptions } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { api, apiFailure } from '../api-client';
import type { FetchListPage } from '../lists/use-list-page';
import { schemaHash } from './techdocs-model';

/*
 * Данные «Технической документации» (прототип admin/techdocs.js): описание собрано при сборке сайта и
 * до следующей выкладки не меняется, поэтому ответы живут в кэше страницы без перечитывания.
 */
const KEY = ['admin', 'tech-docs'] as const;
const FOREVER = { staleTime: Infinity, retry: false } as const;

/** По какой версии продукта собрано описание и таблицы для фильтра «Таблица». */
export const techDocsMetaQuery = queryOptions({
  queryKey: [...KEY, 'meta'],
  queryFn: async () => {
    const res = await api.api.admin['tech-docs'].$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminTechDocsMeta.parse(await res.json());
  },
  ...FOREVER,
});

export const apiMethodCardQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, 'method', id],
    queryFn: async () => {
      const res = await api.api.admin['tech-docs'].method.$get({ query: { id } });
      if (!res.ok) throw await apiFailure(res);
      return AdminApiMethodCard.parse(await res.json());
    },
    ...FOREVER,
  });

export const apiSchemaFieldsQuery = (name: string) =>
  queryOptions({
    queryKey: [...KEY, 'zod', name],
    queryFn: async () => {
      const res = await api.api.admin['tech-docs'].zod.$get({ query: { name } });
      if (!res.ok) throw await apiFailure(res);
      return AdminApiSchemaFields.parse(await res.json());
    },
    ...FOREVER,
  });

export const fetchApiMethods: FetchListPage<AdminApiMethod> = async (params) => {
  const res = await api.api.admin['tech-docs'].methods.$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return AdminApiMethodList.parse(await res.json());
};

/** Значения столбца для фильтра-галочек — среди методов выбранной таблицы. */
export const fetchApiMethodValues = (table: string) => async (col: string, q?: string) => {
  const res = await api.api.admin['tech-docs'].methods.values.$get({
    query: { col, ...(q ? { q } : {}), ...(table ? { table } : {}) },
  });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};

/** Описание базы и методы для окон таблицы, списка значений и функции (доработки 29.11.2026). */
export const techDbQuery = queryOptions({
  queryKey: [...KEY, 'db'],
  queryFn: async () => {
    const res = await api.api.admin['tech-docs'].db.$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminTechDb.parse(await res.json());
  },
  ...FOREVER,
});

/** «О платформе»: числа плашек и статья — статья правится в «Материалах», поэтому перечитывается. */
export const tdocAboutQuery = queryOptions({
  queryKey: [...KEY, 'about'],
  queryFn: async () => {
    const res = await api.api.admin['tech-docs'].about.$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminTdocAbout.parse(await res.json());
  },
  staleTime: 0,
  retry: false,
});

/** Окно модуля: статья, экран, уроки и видео, таблицы и методы. */
export const tdocModuleQuery = (key: string) =>
  queryOptions({
    queryKey: [...KEY, 'module', key],
    queryFn: async () => {
      const res = await api.api.admin['tech-docs'].module.$get({ query: { key } });
      if (!res.ok) throw await apiFailure(res);
      return AdminTdocModule.parse(await res.json());
    },
    staleTime: 0,
    retry: false,
  });

/** Страница списков «Таблицы», «Все поля», «Значения полей», «Функции базы», «Модули». */
export const fetchTdocList =
  (list: TdocList): FetchListPage<AdminTdocRow> =>
  async (params) => {
    const res = await api.api.admin['tech-docs'].lists[':list'].$get({
      param: { list },
      query: params,
    });
    if (!res.ok) throw await apiFailure(res);
    return AdminTdocList.parse(await res.json());
  };

export const fetchTdocValues = (list: TdocList) => async (col: string, q?: string) => {
  const res = await api.api.admin['tech-docs'].lists[':list'].values.$get({
    param: { list },
    query: { col, ...(q ? { q } : {}) },
  });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};

/** Адрес страницы схемы для рамки: тема программы и место, на котором страницу оставили. */
export const schemaPageSrc = (theme: string, hash: string) =>
  `/api/admin/tech-docs/schema-page?theme=${encodeURIComponent(theme)}${hash}`;

/*
 * Общее у вкладок (прототип TDOC): место холста — «Схема связей» открывается там, где её оставили, и
 * «Показать на схеме связей» ведёт туда же; выбранная таблица фильтра «API»; режим «На весь экран» —
 * один на весь модуль; «Таблицы / Все поля»; плашка «О платформе», с которой открыли «Модули». Живёт,
 * пока открыта страница.
 */
interface TechDocsState {
  hash: string;
  table: string;
  full: boolean;
  view: 'tables' | 'fields';
  /** «Модули» открыли с плашки «О платформе»: только модули организаций или Админки. */
  modf: '' | 'biz' | 'adm';
}
let state: TechDocsState = {
  hash: schemaHash.start,
  table: '',
  full: false,
  view: 'tables',
  modf: '',
};
const listeners = new Set<() => void>();
/** Рамка схемы на экране: ей можно сразу отправить переход. */
let frameGo: ((hash: string) => void) | null = null;
let framePost: ((message: Record<string, unknown>) => void) | null = null;

function update(next: Partial<TechDocsState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const techDocsStore = {
  get: () => state,
  /** Страница схемы сообщила свой адрес. */
  setHash: (hash: string) => {
    if (hash !== state.hash) update({ hash });
  },
  setTable: (table: string) => update({ table }),
  setFull: (full: boolean) => {
    if (full !== state.full) update({ full });
  },
  setView: (view: TechDocsState['view']) => update({ view }),
  setModf: (modf: TechDocsState['modf']) => {
    if (modf !== state.modf) update({ modf });
  },
  /** Перейти на странице схемы: рамка на экране — сразу, иначе — при её открытии. */
  go: (hash: string) => {
    update({ hash });
    frameGo?.(hash);
  },
  /** Рамка на экране: переход на холсте можно отправить сразу. */
  hasFrame: () => frameGo !== null,
  /** Сообщение рамке (режим «На весь экран»), если она на экране. */
  post: (message: Record<string, unknown>) => framePost?.(message),
  /** Рамка появилась на экране; ответ — снять её (если её не сменила другая). */
  bindFrame: (post: (message: Record<string, unknown>) => void) => {
    const go = (hash: string) => post({ go: hash });
    frameGo = go;
    framePost = post;
    return () => {
      if (frameGo === go) {
        frameGo = null;
        framePost = null;
      }
    };
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useTechDocsState(): TechDocsState {
  return useSyncExternalStore(subscribe, techDocsStore.get, techDocsStore.get);
}
