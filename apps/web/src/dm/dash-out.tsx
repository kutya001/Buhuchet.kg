'use client';

import {
  bishkekDate,
  bishkekTime,
  dmModuleShared,
  formatDateRu,
  type Dash,
} from '@buhuchet/domain';
import { DmDashViewResult, type DmTemplateCard } from '@buhuchet/shared';
import {
  buttonClass,
  ConfirmDialog,
  EmptyState,
  Icon,
  Note,
  Segments,
  useToast,
} from '@buhuchet/ui';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { useDashData, type DashOwn, type DashPartInput } from './dash/dash-data';
import { DashView } from './dash/dash-view';
import { outRunFailure } from './out-model';

/*
 * «Витрина данных» → «Вывод»: переключатель «Таблица / Дашборд» и дашборд шаблона (доработки 11.12.2026:
 * дашборды, блок 1, пункты 1–3, идея 1; прототип `ddSwitch`, `ddOut`, `DDV`). У шаблона с опубликованным
 * дашбордом по умолчанию — «Дашборд»; выбор помнится по шаблону на этом устройстве (прототип
 * `store 'dm.vw'`). Тот же запуск, что у «Показать»: параметры формы, данные — частями
 * (`/api/dm/dash/data`). Этап 2 (блок 3; прототип `ddOut`, `ddSaveView`): своё представление
 * сотрудника — «Изменить» → «Готово», фильтры и уровень даты зрителя сохраняются в нём сразу; плашки
 * «Ваше представление…» и «Администратор обновил дашборд…» со «Сбросить к виду по умолчанию». Админка
 * смотрит опубликованную версию (`/api/admin/dm/dash/data`), при черновике — плашка.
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

/** Момент изменения своего представления: «11.12.2026 18:05» по Бишкеку. */
function changedText(iso: string): string {
  const d = new Date(iso);
  return `${formatDateRu(bishkekDate(d))} ${bishkekTime(d)}`;
}

/**
 * Дашборд шаблона во «Выводе»: загрузка, ошибки как у таблицы («Шаблон временно не работает», неверный
 * параметр), значения срезов — по человеку и шаблону (прототип `dm.ds.<сотрудник>.<шаблон>`). У
 * сотрудника — своё представление (этап 2, блок 3), у Админки — только смотреть.
 */
export function DashOut({
  tpl,
  params,
  n,
  side = 'org',
  orgId = null,
  canExport = false,
}: {
  tpl: DmTemplateCard;
  params: Record<string, string | null>;
  /** Номер нажатия «Показать»: повтор — заново из общей памяти результата. */
  n: number;
  side?: 'org' | 'admin';
  /** Админка: организация, глазами которой смотрят шаблон организаций. */
  orgId?: string | null;
  canExport?: boolean;
}) {
  const t = useT();
  const errorText = useErrorText();
  const toast = useToast();
  const { userId } = useShell();
  const admin = side === 'admin';
  const fetchPart = useCallback(
    (input: DashPartInput) =>
      admin
        ? callApi(() =>
            api.api.admin.dm.dash.data.$post({
              json: { code: tpl.code, params, orgId, ...input },
            }),
          )
        : callApi(() => api.api.dm.dash.data.$post({ json: { code: tpl.code, params, ...input } })),
    [admin, tpl.code, params, orgId],
  );
  const st = useDashData(JSON.stringify([side, tpl.code, params, orgId, n]), fetchPart);
  // Своё представление после «Готово» и «Сбросить» — без новой загрузки данных; `undefined` — как пришло.
  const [ownLocal, setOwnLocal] = useState<DashOwn | null | undefined>(undefined);
  // Новый номер — новый дашборд на экране (после «Сбросить»: вид по умолчанию с нуля).
  const [mount, setMount] = useState(0);
  const [askReset, setAskReset] = useState(false);
  const [seen, setSeen] = useState(st.data);
  if (st.data !== seen) {
    setSeen(st.data);
    setOwnLocal(undefined);
  }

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
  const data = st.data;
  const published = data.dash!;
  const own = admin ? null : ownLocal !== undefined ? ownLocal : data.own;
  const old = own !== null && own.number < data.number;

  /** Сохранить своё представление (прототип `ddSaveView`): сервер скажет, совпало ли с видом по умолчанию. */
  const save = async (d: Dash, done: boolean) => {
    const res = await callApi(() =>
      api.api.dm.dash.view.$put({ json: { code: tpl.code, body: d, number: data.number } }),
    );
    if (!res.ok) {
      toast(errorText(res.error), { bad: true });
      return;
    }
    const parsed = DmDashViewResult.safeParse(res.data);
    const next = parsed.success ? parsed.data.own : null;
    setOwnLocal(
      next ? { dash: next.body as Dash, number: next.number, changedAt: next.changedAt } : null,
    );
    if (done) toast(t(next ? 'dm.de.saved' : 'dm.de.same'), { icon: 'check' });
  };
  const reset = async () => {
    const res = await callApi(() =>
      api.api.dm.dash.view[':code'].$delete({ param: { code: tpl.code } }),
    );
    if (!res.ok) {
      toast(errorText(res.error), { bad: true });
      return;
    }
    setOwnLocal(null);
    setMount((m) => m + 1);
    toast(t('dm.de.reset_done'), { icon: 'refresh' });
  };

  return (
    <div className={st.loading ? 'opacity-60' : undefined} data-dd-out="">
      {own ? (
        <div className="dd-plq">
          <Note tone={old ? 'warn' : 'info'} icon={old ? 'alert' : 'user'} center>
            <span className="dd-plq-r" data-dd-own={old ? 'old' : 'mine'}>
              <span>
                {old ? t('dm.de.own_old') : t('dm.de.own', { at: changedText(own.changedAt) })}
              </span>
              <button
                type="button"
                className={buttonClass('default', 'sm')}
                data-dd-reset=""
                onClick={() => setAskReset(true)}
              >
                <Icon name="refresh" size="sm" />
                {t('dm.de.reset')}
              </button>
            </span>
          </Note>
        </div>
      ) : admin && data.draft ? (
        <div className="dd-plq">
          <Note tone="info" icon="info">
            <span data-dd-admin-draft="">{t('dm.de.admin_draft', { n: data.number })}</span>
          </Note>
        </div>
      ) : null}
      <DashView
        // Новая опубликованная версия («Обновить данные» после публикации) — дашборд рисуется заново.
        key={`${mount}.${data.number}`}
        mode={admin ? 'admin' : 'org'}
        dash={own ? own.dash : published}
        data={data}
        label={tpl.name}
        refreshing={st.refreshing}
        onRefresh={st.refresh}
        // Срезы запоминаются у сотрудника (прототип `dm.ds.<сотрудник>.<шаблон>`); Админка только смотрит.
        slicerKey={!admin && userId ? `bh_dm_ds.${userId}.${tpl.code}` : null}
        canEdit={!admin}
        // «В Excel» элемента собирает браузер, без строки в «Истории»: у «Учёта» файл — только из «Таблицы».
        canExport={admin || canExport}
        itemExcel={dmModuleShared(tpl.module)}
        onChange={admin ? undefined : (d) => void save(d, false)}
        onDone={(d) => void save(d, true)}
      />
      <ConfirmDialog
        open={askReset}
        onClose={() => setAskReset(false)}
        title={t('dm.de.reset_title')}
        text={t('dm.de.reset_text')}
        ok={t('dm.de.reset_ok')}
        danger
        onConfirm={() => void reset()}
      />
    </div>
  );
}
