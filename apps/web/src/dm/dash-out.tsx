'use client';

import type { DmTemplateCard } from '@buhuchet/shared';
import { EmptyState, Note, Segments } from '@buhuchet/ui';
import { useCallback, useSyncExternalStore } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { useDashData, type DashPartInput } from './dash/dash-data';
import { DashView } from './dash/dash-view';
import { outRunFailure } from './out-model';

/*
 * «Витрина данных» → «Вывод»: переключатель «Таблица / Дашборд» и дашборд шаблона (доработки 11.12.2026:
 * дашборды, блок 1, пункты 1–3, идея 1; прототип `ddSwitch`, `ddOut`, `DDV`). У шаблона с опубликованным
 * дашбордом по умолчанию — «Дашборд»; выбор помнится по шаблону на этом устройстве (прототип
 * `store 'dm.vw'`). Тот же запуск, что у «Показать»: параметры формы, данные — частями
 * (`/api/dm/dash/data`). Своё представление и правка вида — этап 2 (docs/deviations.md п. О-178).
 */

export type DmViewChoice = 'table' | 'dash';

const VIEW_KEY = 'bh_dm_vw';
const viewListeners = new Set<() => void>();
let viewCache: Record<string, DmViewChoice> | null = null;

function readViews(): Record<string, DmViewChoice> {
  if (viewCache) return viewCache;
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? '{}');
    viewCache =
      v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, DmViewChoice>) : {};
  } catch {
    viewCache = {};
  }
  return viewCache;
}

/** «Таблица» или «Дашборд» у шаблона (каталог: «Показать» — таблица, «Открыть дашборд» — дашборд). */
export function setDmView(code: string, v: DmViewChoice) {
  viewCache = { ...readViews(), [code]: v };
  try {
    window.localStorage.setItem(VIEW_KEY, JSON.stringify(viewCache));
  } catch {
    // Хранилище браузера закрыто: выбор живёт, пока открыта страница.
  }
  for (const fn of viewListeners) fn();
}

const subscribeViews = (fn: () => void) => {
  viewListeners.add(fn);
  return () => viewListeners.delete(fn);
};

/** Как показать шаблон: у шаблона без дашборда — всегда таблица. */
export function useDmView(tpl: Pick<DmTemplateCard, 'code' | 'dash'>): DmViewChoice {
  const stored = useSyncExternalStore(
    subscribeViews,
    () => readViews()[tpl.code] ?? null,
    () => null,
  );
  if (!tpl.dash) return 'table';
  return stored === 'table' ? 'table' : 'dash';
}

/** Переключатель «Таблица / Дашборд» рядом с «Показать» (прототип `.seg.dd-sw`). */
export function DashSwitch({ tpl }: { tpl: Pick<DmTemplateCard, 'code' | 'dash'> }) {
  const t = useT();
  const v = useDmView(tpl);
  if (!tpl.dash) return null;
  return (
    <div className="max-md:w-full" data-dd-sw={v}>
      <Segments
        label={t('dm.dd.sw.label')}
        value={v}
        onChange={(x) => setDmView(tpl.code, x)}
        options={[
          { value: 'table', label: t('dm.dd.sw.table'), icon: 'table' },
          { value: 'dash', label: t('dm.dd.sw.dash'), icon: 'chart' },
        ]}
      />
    </div>
  );
}

/**
 * Дашборд шаблона организации: загрузка, ошибки как у таблицы («Шаблон временно не работает», неверный
 * параметр), значения срезов — по сотруднику и шаблону (прототип `dm.ds.<сотрудник>.<шаблон>`).
 */
export function DashOut({
  tpl,
  params,
  n,
}: {
  tpl: DmTemplateCard;
  params: Record<string, string | null>;
  /** Номер нажатия «Показать»: повтор — заново из общей памяти результата. */
  n: number;
}) {
  const t = useT();
  const errorText = useErrorText();
  const { userId } = useShell();
  const fetchPart = useCallback(
    (input: DashPartInput) =>
      callApi(() => api.api.dm.dash.data.$post({ json: { code: tpl.code, params, ...input } })),
    [tpl.code, params],
  );
  const st = useDashData(JSON.stringify([tpl.code, params, n]), fetchPart);

  if (st.error && !st.refreshing) {
    const failure = outRunFailure(st.error.code, st.error.details);
    if (failure.kind === 'broken') {
      return (
        <div data-dm-out-broken="">
          <EmptyState icon="alert" title={t('err.dm_template_broken')} />
        </div>
      );
    }
    return (
      <Note tone="bad" icon="alert" alert>
        <span data-dm-out-error="">{errorText(st.error)}</span>
      </Note>
    );
  }
  if (!st.data) {
    return (
      <div
        className="min-h-[200px] rounded-xl border border-line bg-raised"
        aria-busy="true"
        data-dd-loading=""
      />
    );
  }
  if (!st.data.dash) {
    return <EmptyState icon="chart" title={t('dm.dd.empty_title')} text={t('dm.dd.empty_text')} />;
  }
  return (
    <div className={st.loading ? 'opacity-60' : undefined} data-dd-out="">
      <DashView
        mode="org"
        dash={st.data.dash}
        data={st.data}
        label={tpl.name}
        refreshing={st.refreshing}
        onRefresh={st.refresh}
        slicerKey={userId ? `bh_dm_ds.${userId}.${tpl.code}` : null}
      />
    </div>
  );
}
