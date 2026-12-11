'use client';

import {
  bishkekDate,
  bishkekTime,
  dashEmpty,
  dashHas,
  dashItemCount,
  dmParamDefault,
  formatDateRu,
  type Dash,
} from '@buhuchet/domain';
import {
  DmAdminDash,
  type DmAdminTemplateCard,
  type DmParam,
  type DmTemplateEditorForm,
} from '@buhuchet/shared';

type OrgOption = DmTemplateEditorForm['orgs'][number];
import {
  buttonClass,
  ConfirmDialog,
  EmptyState,
  Field,
  Icon,
  iconButtonClass,
  inputClass,
  Note,
  useBackClose,
  useToast,
} from '@buhuchet/ui';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, apiFailure, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { useDashData, type DashPartInput } from './dash/dash-data';
import { ddSame } from './dash/dash-edit';
import { DashView } from './dash/dash-view';
import { outRunFailure } from './out-model';
import { ParamInput } from './param-input';
import {
  outParamProblems,
  outParamsOf,
  outParamsToSend,
  type DmParamProblem,
  type DmParamValues,
} from './param-model';
import { DM_TPL_GRID, templateFormQuery } from './tpl-admin-data';

/*
 * Админка → шаблон → «Дашборд» (доработки 11.12.2026: дашборды в Витрине данных, блок 2; этап 2; прототип
 * v207 `ddDesign`): конструктор вида по умолчанию поверх программы. Черновик видит только Админка;
 * «Опубликовать» — новая версия для организаций из доступа шаблона (своё представление сотрудника само не
 * сбрасывается — плашка «Администратор обновил дашборд»). Данные — по всем организациям у шаблона
 * Админки и «глазами организации» у шаблона организаций (выбор «Предпросмотр как организация», запись
 * в истории организации). На телефоне конструктора нет — его не открывают (прототип `isMobile`).
 */

const dashQuery = (id: string) =>
  queryOptions({
    queryKey: ['dm', 'admin', 'tpl-dash', id],
    queryFn: async () => {
      const res = await api.api.admin.dm.templates[':id'].dash.$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return DmAdminDash.parse(await res.json());
    },
    staleTime: 0,
  });

/** Параметры шаблона для формы: значение по умолчанию на сегодня по Бишкеку (как у «Вывода»). */
function paramsOf(card: DmAdminTemplateCard): DmParam[] {
  const today = bishkekDate(new Date());
  return card.params.map((p) => ({
    code: p.code,
    name: p.name,
    type: p.type,
    required: p.required,
    default: p.default,
    value: dmParamDefault(p.default, today),
  }));
}

/** Организации предпросмотра: демо — первой, с пометкой «(демо)» (прототип `ddDesign`). */
function orgOptions(orgs: readonly OrgOption[]): OrgOption[] {
  return [...orgs].sort((a, b) => Number(b.demo) - Number(a.demo));
}

function momentText(iso: string): string {
  const d = new Date(iso);
  return `${formatDateRu(bishkekDate(d))} ${bishkekTime(d)}`;
}

export function DashDesign({ card, onClose }: { card: DmAdminTemplateCard; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const meta = useQuery(dashQuery(card.id));
  const form = useQuery({ ...templateFormQuery, enabled: card.audience === 'org' });
  const orgs = useMemo(() => orgOptions(form.data?.orgs ?? []), [form.data]);
  const params = useMemo(() => paramsOf(card), [card]);
  const [org, setOrg] = useState<string | null>(null);
  const orgId = card.audience === 'org' ? (org ?? orgs[0]?.id ?? null) : null;
  const [values, setValues] = useState<DmParamValues>(() => outParamsOf(params, null));
  const [errors, setErrors] = useState<Record<string, DmParamProblem>>({});
  const [sent, setSent] = useState(() => outParamsToSend(params, values));
  const [n, setN] = useState(0);
  // Номер нарисованного дашборда: после «Сохранить», «Отменить черновик», «Опубликовать» — с сервера.
  const [mount, setMount] = useState(0);
  const current = useRef<Dash | null>(null);
  const [ask, setAsk] = useState<'close' | 'undo' | 'publish' | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchPart = useCallback(
    (input: DashPartInput) =>
      callApi(() =>
        api.api.admin.dm.dash.data.$post({
          json: { code: card.code, params: sent, orgId, ...input },
        }),
      ),
    [card.code, sent, orgId],
  );
  // Шаблон «Для организаций» — только с организацией предпросмотра: без неё запрос не уходит.
  const live = card.audience !== 'org' || orgId !== null;
  const st = useDashData(JSON.stringify([card.code, sent, orgId, n]), fetchPart, live);

  const info = meta.data ?? null;
  const start: Dash = useMemo(() => {
    const body = (info?.draft?.body ?? info?.published?.body ?? null) as Dash | null;
    return dashHas(body) ? body : dashEmpty(t('dm.de.page_name', { n: 1 }));
  }, [info, t]);
  // Нарисован новый вид с сервера — правок нет.
  useEffect(() => {
    current.current = start;
  }, [start, mount]);

  const close = useCallback(() => {
    const d = current.current;
    if (d && !ddSame(d, start)) {
      setAsk('close');
      return false;
    }
    onClose();
    return true;
  }, [start, onClose]);
  useBackClose(true, close);

  useEffect(() => {
    document.body.classList.add('dd-ov-on');
    return () => document.body.classList.remove('dd-ov-on');
  }, []);

  const apply = (res: { ok: true; data: unknown } | { ok: false; error: { code: string } }) => {
    if (!res.ok) {
      toast(errorText(res.error as Parameters<typeof errorText>[0]), { bad: true });
      void meta.refetch();
      return false;
    }
    const parsed = DmAdminDash.safeParse(res.data);
    if (parsed.success) client.setQueryData(dashQuery(card.id).queryKey, parsed.data);
    void client.invalidateQueries({ queryKey: ['list', DM_TPL_GRID] });
    setMount((m) => m + 1);
    return true;
  };

  const saveDraft = async () => {
    const body = current.current ?? start;
    setBusy(true);
    const res = await callApi(() =>
      api.api.admin.dm.templates[':id'].dash.draft.$put({
        param: { id: card.id },
        json: { body, version: info?.draft?.version ?? null },
      }),
    );
    setBusy(false);
    if (apply(res)) toast(t('dm.de.ds.saved'), { icon: 'edit' });
  };
  const undoDraft = async () => {
    setBusy(true);
    const res = await callApi(() =>
      api.api.admin.dm.templates[':id'].dash.draft.$delete({ param: { id: card.id } }),
    );
    setBusy(false);
    apply(res);
  };
  const publish = async () => {
    const body = current.current ?? start;
    const number = info?.published?.number ?? 0;
    setBusy(true);
    const res = await callApi(() =>
      api.api.admin.dm.templates[':id'].dash.publish.$post({
        param: { id: card.id },
        json: { body, number },
      }),
    );
    setBusy(false);
    if (apply(res)) toast(t('dm.de.ds.published', { n: number + 1 }), { icon: 'check' });
  };
  const askPublish = () => {
    const d = current.current ?? start;
    if (!dashItemCount(d)) {
      toast(t('err.dm_dash_empty'), { icon: 'alert' });
      return;
    }
    setAsk('publish');
  };

  const show = () => {
    const problems = outParamProblems(params, values);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setSent(outParamsToSend(params, values));
    setN((x) => x + 1);
  };

  const ver = info?.published?.number ?? 0;
  const hint = [
    ver ? t('dm.de.ds.ver', { n: ver, at: momentText(info!.published!.at) }) : t('dm.de.ds.never'),
  ];

  let body: React.ReactNode;
  if (meta.error) {
    body = (
      <Note tone="bad" icon="alert" alert>
        {errorText({ code: 'unknown', message: '' })}
      </Note>
    );
  } else if (!info || (st.data === null && !st.error)) {
    body = (
      <div
        className="min-h-[200px] rounded-xl border border-line bg-raised"
        aria-busy="true"
        data-dd-loading=""
      />
    );
  } else if (st.error && !st.data) {
    const failure = outRunFailure(st.error.code, st.error.details);
    body =
      failure.kind === 'broken' ? (
        <EmptyState icon="alert" title={t('err.dm_template_broken')} />
      ) : (
        <Note tone="bad" icon="alert" alert>
          <span data-dm-out-error="">{errorText(st.error)}</span>
        </Note>
      );
  } else {
    body = (
      <div className={st.loading ? 'opacity-60' : undefined}>
        <DashView
          key={`${mount}`}
          mode="admin"
          design
          canExport
          dash={start}
          data={st.data!}
          label={card.name}
          refreshing={st.refreshing}
          onRefresh={st.refresh}
          onChange={(d) => {
            current.current = d;
          }}
        />
      </div>
    );
  }

  return createPortal(
    <div
      className="dd-ov"
      role="dialog"
      aria-modal="true"
      aria-label={t('dm.de.ds.aria')}
      data-dd-design={card.code}
    >
      <div className="dd-ovh">
        <div className="min-w-0 grow">
          <h2>{t('dm.de.ds.title', { name: card.name })}</h2>
          <span className="dd-hint" data-dd-design-ver={ver}>
            {hint[0]}
            {info?.draft ? (
              <>
                {' · '}
                <span className="rounded-full bg-sel px-2 text-[11.5px]">
                  {t('dm.de.ds.has_draft')}
                </span>
              </>
            ) : null}
            {` · ${t('dm.de.ds.orgs_see')}`}
          </span>
        </div>
        {card.audience === 'org' ? (
          <label className="dd-fld">
            <span className="dd-fld-l">{t('dm.de.ds.org')}</span>
            <select
              className={inputClass()}
              data-dd-org=""
              value={orgId ?? ''}
              onChange={(e) => setOrg(e.target.value)}
            >
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.demo ? t('dm.de.ds.demo', { name: o.name }) : o.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {info?.draft && info.published ? (
          <button
            type="button"
            className={buttonClass('default')}
            data-dd-undo=""
            disabled={busy}
            onClick={() => setAsk('undo')}
          >
            {t('dm.de.ds.undo')}
          </button>
        ) : null}
        <button
          type="button"
          className={buttonClass('default')}
          data-dd-save=""
          disabled={busy || !info || !st.data}
          onClick={() => void saveDraft()}
        >
          {t('dm.de.ds.save')}
        </button>
        <button
          type="button"
          className={buttonClass('cta')}
          data-dd-pub=""
          disabled={busy || !info || !st.data}
          onClick={askPublish}
        >
          <Icon name="check" size="sm" />
          {t('dm.de.ds.publish')}
        </button>
        <button
          type="button"
          className={iconButtonClass()}
          data-dd-close=""
          aria-label={t('dm.de.ds.close')}
          title={t('dm.de.ds.close')}
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="dd-ovb">
        {params.length ? (
          <div className="dd-ovp" data-dd-design-params="">
            {params.map((p) => (
              <div key={p.code} className="min-w-[180px]">
                <Field
                  id={`ddp-${p.code}`}
                  label={p.name}
                  required={p.required}
                  error={errors[p.code] ? t(`dm.par.err.${errors[p.code]!}`) : undefined}
                >
                  {(c) => (
                    <ParamInput
                      t={t}
                      param={p}
                      control={c}
                      value={values[p.code] ?? ''}
                      onChange={(v) => {
                        setValues((old) => ({ ...old, [p.code]: v }));
                        setErrors((old) => {
                          const next = { ...old };
                          delete next[p.code];
                          return next;
                        });
                      }}
                    />
                  )}
                </Field>
              </div>
            ))}
            <button type="button" className={buttonClass('default')} data-dd-go="" onClick={show}>
              <Icon name="play" size="sm" />
              {t('dm.de.ds.show')}
            </button>
          </div>
        ) : null}
        {body}
      </div>
      <ConfirmDialog
        open={ask === 'close'}
        onClose={() => setAsk(null)}
        title={t('dm.de.ds.close_title')}
        text={t('dm.de.ds.close_text')}
        ok={t('dm.de.ds.close_ok')}
        cancel={t('dm.de.ds.stay')}
        danger
        onConfirm={onClose}
      />
      <ConfirmDialog
        open={ask === 'undo'}
        onClose={() => setAsk(null)}
        title={t('dm.de.ds.undo_title')}
        text={t('dm.de.ds.undo_text')}
        ok={t('dm.de.ds.undo')}
        danger
        onConfirm={() => void undoDraft()}
      />
      <ConfirmDialog
        open={ask === 'publish'}
        onClose={() => setAsk(null)}
        title={t('dm.de.ds.pub_title', { n: ver + 1 })}
        text={
          info?.views
            ? `${t('dm.de.ds.pub_text')} ${t('dm.de.ds.pub_views', { n: info.views })}`
            : t('dm.de.ds.pub_text')
        }
        ok={t('dm.de.ds.publish')}
        onConfirm={() => void publish()}
      />
    </div>,
    document.body,
  );
}
