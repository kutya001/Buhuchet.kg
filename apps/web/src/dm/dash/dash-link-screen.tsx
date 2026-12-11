'use client';

import {
  bishkekTime,
  dashHas,
  DM_LINK_IP_MAX,
  DM_LINK_TRIES,
  DM_LINK_VISITOR_MAX,
  formatDateRu,
  orgLogoLetters,
  type Dash,
} from '@buhuchet/domain';
import { DmLinkCodeResult, DmLinkPage, type DmParam } from '@buhuchet/shared';
import { buttonClass, Field, Icon, inputClass, MONO_CLASS, Note, useMounted } from '@buhuchet/ui';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { api, callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { parseMaxPrefs } from '../../shell/prefs';
import { UiProviders } from '../../shell/ui-providers';
import {
  outParamProblems,
  outParamsOf,
  outParamsToSend,
  type DmParamProblem,
  type DmParamValues,
} from '../param-model';
import { ParamInput } from '../param-input';
import { useDashData, type DashPartInput } from './dash-data';
import { DashView } from './dash-view';
import './dash.css';

/*
 * Дашборд по ссылке с кодом без входа (доработки 11.12.2026: дашборды, блок 5, пункт 5; блок 6; прототип
 * v207 `dlDraw`, `dlSubmit`): ввод кода и имени, отказы («Слишком много неверных кодов», «Ввод кода
 * временно закрыт», «Ссылка закрыта», «Ссылка временно не работает») и открытый дашборд — параметры
 * (закреплённые ссылкой менять нельзя), «Обновить данные», «Выйти». Состояние, код и журнал — на
 * сервере (`/api/d/<адрес>`): браузер с верным кодом сервер помнит cookie этой ссылки 1 день.
 */

const timeOf = (iso: string | null) => (iso ? bishkekTime(new Date(iso)) : '');

type Loaded = { kind: 'page'; page: DmLinkPage } | { kind: 'error'; code: string; message: string };

/** Что показать по ссылке: состояние от сервера (`GET /api/d/<адрес>`). */
async function loadLinkPage(slug: string): Promise<Loaded> {
  const res = await callApi(() => api.api.d[':slug'].$get({ param: { slug } }));
  if (!res.ok) return { kind: 'error', code: res.error.code, message: res.error.message };
  const page = DmLinkPage.safeParse(res.data);
  return page.success
    ? { kind: 'page', page: page.data }
    : { kind: 'error', code: 'unknown', message: '' };
}

export function DashLinkScreen({ slug }: { slug: string }) {
  const t = useT();
  const ready = useMounted();
  const [state, setState] = useState<Loaded | null>(null);

  useEffect(() => {
    let alive = true;
    void loadLinkPage(slug).then((x) => {
      if (alive) setState(x);
    });
    return () => {
      alive = false;
    };
  }, [slug]);
  const reload = useCallback(() => void loadLinkPage(slug).then(setState), [slug]);

  let main: ReactNode = <div className="dl-gate" aria-busy="true" data-dl-loading="" />;
  if (state?.kind === 'error') {
    main = <LoadFailed code={state.code} message={state.message} onRetry={reload} />;
  } else if (state?.kind === 'page') {
    const p = state.page;
    switch (p.state) {
      case 'ip_locked':
        main = (
          <Gate
            title={t('dm.pub.ip_title')}
            text={t('dm.pub.ip_text', { n: DM_LINK_IP_MAX })}
            state="ip_locked"
          />
        );
        break;
      case 'locked':
        main = (
          <Gate
            title={t('dm.pub.lock_title')}
            text={t('dm.pub.lock_text', { n: DM_LINK_TRIES, time: timeOf(p.until) })}
            state="locked"
          />
        );
        break;
      case 'closed':
        main = (
          <Gate title={t('dm.pub.closed_title')} text={t('dm.pub.closed_text')} state="closed" />
        );
        break;
      case 'paused':
        main = (
          <Gate title={t('dm.pub.paused_title')} text={t('dm.pub.paused_text')} state="paused" />
        );
        break;
      case 'code':
        main = (
          <CodeGate
            slug={slug}
            onOpen={reload}
            onState={(next) => setState({ kind: 'page', page: next })}
          />
        );
        break;
      case 'open':
        main = p.page ? (
          <OpenLink slug={slug} page={p.page} onGate={reload} />
        ) : (
          <Gate title={t('dm.pub.paused_title')} text={t('dm.pub.paused_text')} state="paused" />
        );
        break;
    }
  }
  return (
    <UiProviders initialMax={parseMaxPrefs(undefined)}>
      <main className="dl-page" data-dl-page="" data-dl-ready={ready ? '' : undefined}>
        {main}
      </main>
    </UiProviders>
  );
}

/** Знак платформы на экранах до кода: организацию без кода не показываем (как страница контрагента). */
function Brand() {
  return (
    <div className="flex items-center gap-2 text-[15px] text-accent">
      <Icon name="book" />
      <b>Buhuchet.kg</b>
    </div>
  );
}

function Gate({
  title,
  text,
  state,
  children,
}: {
  title: string;
  text?: string;
  state: string;
  children?: ReactNode;
}) {
  return (
    <div className="dl-gate" role="status" data-dl-gate={state}>
      <Brand />
      <h1>{title}</h1>
      {text ? <p className="text-muted">{text}</p> : null}
      {children}
    </div>
  );
}

function LoadFailed({
  code,
  message,
  onRetry,
}: {
  code: string;
  message: string;
  onRetry: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  return (
    <Gate title={t('dm.pub.title')} text={errorText({ code, message })} state="error">
      <button type="button" className={buttonClass('default')} onClick={onRetry} data-dl-retry="">
        <Icon name="refresh" size="sm" />
        {t('dm.pub.retry')}
      </button>
    </Gate>
  );
}

/**
 * Код и имя (прототип `dlSubmit`): пустые поля — подсказка у поля; неверный код — «Осталось попыток с
 * вашего адреса»; перерыв, закрытие — экран отказа; отозванная или истёкшая — «Ссылка больше не
 * действует» у поля кода. Верный — сервер запомнил браузер, страница перечитывается.
 */
function CodeGate({
  slug,
  onOpen,
  onState,
}: {
  slug: string;
  onOpen: () => void;
  onState: (page: DmLinkPage) => void;
}) {
  const t = useT();
  const id = useId();
  const errorText = useErrorText();
  const ready = useMounted();
  const codeRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<{ code?: string; name?: string }>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const k = code.trim();
    const nm = name.trim().replace(/\s+/g, ' ');
    const next = {
      code: k ? undefined : t('err.dm_link_code_required'),
      name: nm ? undefined : t('err.dm_link_name_required'),
    };
    setErrors(next);
    if (next.code || next.name) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.d[':slug'].code.$post({ param: { slug }, json: { code: k, name: nm } }),
    );
    setBusy(false);
    if (!res.ok) return setErrors({ code: errorText(res.error) });
    const r = DmLinkCodeResult.safeParse(res.data);
    if (!r.success) return setErrors({ code: t('err.unknown') });
    switch (r.data.outcome) {
      case 'ok':
        return onOpen();
      case 'wrong':
        setErrors({ code: t('dm.pub.wrong', { n: r.data.triesLeft ?? 0 }) });
        codeRef.current?.select();
        return;
      case 'gone':
        return setErrors({ code: t('err.dm_link_gone') });
      case 'locked':
      case 'ip_locked':
      case 'closed':
        return onState({ state: r.data.outcome, until: r.data.until, page: null });
    }
  };

  return (
    <form className="dl-gate" onSubmit={submit} noValidate autoComplete="off" data-dl-gate="code">
      <Brand />
      <h1>{t('dm.pub.title')}</h1>
      <p className="text-muted">{t('dm.pub.lead')}</p>
      <Field
        id={`${id}-k`}
        label={t('dm.pub.code')}
        required
        hint={t('dm.pub.code_hint')}
        error={errors.code}
      >
        {(control) => (
          <input
            {...control}
            ref={codeRef}
            className={`${inputClass()} ${MONO_CLASS} dl-in`}
            value={code}
            maxLength={4}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            data-dl-code=""
            onChange={(e) => {
              setCode(e.target.value);
              setErrors((x) => ({ ...x, code: undefined }));
            }}
          />
        )}
      </Field>
      <Field id={`${id}-n`} label={t('dm.pub.name')} required error={errors.name}>
        {(control) => (
          <input
            {...control}
            className={inputClass()}
            value={name}
            maxLength={DM_LINK_VISITOR_MAX}
            autoComplete="name"
            data-dl-visitor=""
            onChange={(e) => {
              setName(e.target.value);
              setErrors((x) => ({ ...x, name: undefined }));
            }}
          />
        )}
      </Field>
      <button
        type="submit"
        className={`${buttonClass('cta')} justify-center`}
        disabled={busy || !ready}
        data-dl-open=""
      >
        <Icon name="eye" size="sm" />
        {t('dm.pub.open')}
      </button>
      <p className="flex items-start gap-1.5 text-[12px] leading-[1.4] text-muted">
        <Icon name="info" size="sm" className="mt-px flex-none" />
        <span>{t('dm.pub.journal')}</span>
      </p>
    </form>
  );
}

type OpenPageData = NonNullable<DmLinkPage['page']>;

/** Открытый дашборд по ссылке (прототип `dlDraw` → `.dl-body`). */
function OpenLink({
  slug,
  page,
  onGate,
}: {
  slug: string;
  page: OpenPageData;
  onGate: () => void;
}) {
  const t = useT();
  const id = useId();
  const editable = !page.pinned && page.params.length > 0;
  const [values, setValues] = useState<DmParamValues>(() => outParamsOf(page.params, null));
  const [errors, setErrors] = useState<Record<string, DmParamProblem>>({});
  const [shown, setShown] = useState<Record<string, string | null>>(() =>
    editable ? outParamsToSend(page.params, outParamsOf(page.params, null)) : {},
  );
  const [leaving, setLeaving] = useState(false);
  const dash = dashHas(page.dash as Dash | null) ? (page.dash as Dash) : null;

  const show = () => {
    const problems = outParamProblems(page.params, values);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setShown(outParamsToSend(page.params, values));
  };

  const leave = async () => {
    setLeaving(true);
    await callApi(() => api.api.d[':slug'].leave.$post({ param: { slug } }));
    onGate();
  };

  return (
    <div className="dl-body" data-dl-body="">
      <header className="dl-h">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid h-9 w-9 flex-none place-items-center rounded-[10px] bg-accent text-[13px] font-bold text-on-accent"
          >
            {orgLogoLetters(page.orgName)}
          </span>
          <b className="overflow-hidden text-ellipsis whitespace-nowrap" data-dl-org="">
            {page.orgName}
          </b>
        </div>
        <span className="grow" />
        <span className="text-[12px] text-muted" data-dl-who="">
          {t('dm.pub.who', { name: page.visitor, date: formatDateRu(page.till) })}
        </span>
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          disabled={leaving}
          onClick={() => void leave()}
          data-dl-leave=""
        >
          {t('dm.pub.leave')}
        </button>
      </header>
      <h1 className="dl-t">{page.templateName}</h1>
      {page.contractorName ? (
        <div className="flex items-center gap-1 text-[12.5px] text-muted" data-dl-cp="">
          <Icon name="lock" size="sm" />
          {t('dm.pub.cp', { name: page.contractorName })}
        </div>
      ) : null}
      {editable ? (
        <section
          data-dl-pars=""
          className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2.5 rounded-xl border border-line bg-raised px-4 py-3.5"
        >
          {page.params.map((p: DmParam) => (
            <div
              key={p.code}
              className="min-w-[150px] flex-[0_1_auto] max-md:min-w-0 max-md:flex-[1_1_100%]"
            >
              <Field
                id={`${id}-${p.code}`}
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
          <button
            type="button"
            className={`${buttonClass('default')} min-h-9 max-md:w-full max-md:justify-center`}
            onClick={show}
            data-dl-show=""
          >
            <Icon name="play" size="sm" />
            {t('dm.pub.show')}
          </button>
        </section>
      ) : null}
      {dash ? (
        <LinkDash
          slug={slug}
          dash={dash}
          label={page.templateName}
          cpName={page.contractorName}
          params={shown}
          onGate={onGate}
        />
      ) : (
        <Note tone="warn" icon="alert">
          {t('dm.pub.paused_text')}
        </Note>
      )}
      <p className="mt-1 text-[12px] text-muted" data-dl-foot="">
        {t('dm.pub.foot', { org: page.orgName })}
      </p>
    </div>
  );
}

/** Данные дашборда по ссылке: код забыт или ссылка остановлена — снова экран кода или отказа. */
function LinkDash({
  slug,
  dash,
  label,
  cpName,
  params,
  onGate,
}: {
  slug: string;
  dash: Dash;
  label: string;
  cpName: string | null;
  params: Record<string, string | null>;
  onGate: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const fetchPart = useCallback(
    (input: DashPartInput) =>
      callApi(() => api.api.d[':slug'].data.$post({ param: { slug }, json: { params, ...input } })),
    [slug, params],
  );
  const st = useDashData(JSON.stringify(params), fetchPart);
  const gone = st.error?.code === 'dm_link_code' || st.error?.code === 'dm_link_paused';
  useEffect(() => {
    if (gone) onGate();
  }, [gone, onGate]);

  if (st.error && !st.refreshing) {
    return (
      <Note tone="bad" icon="alert" alert>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 grow" data-dl-error="">
            {errorText(st.error)}
          </span>
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={st.refresh}
            data-dl-retry=""
          >
            {t('dm.pub.retry')}
          </button>
        </div>
      </Note>
    );
  }
  if (!st.data) {
    return (
      <div
        className="min-h-[240px] rounded-xl border border-line bg-raised"
        aria-busy="true"
        data-dd-loading=""
      />
    );
  }
  return (
    <div className={st.loading ? 'opacity-60' : undefined} data-dd-out="">
      <DashView
        mode="link"
        dash={dash}
        data={st.data}
        label={label}
        cpName={cpName}
        refreshing={st.refreshing}
        onRefresh={st.refresh}
      />
    </div>
  );
}
