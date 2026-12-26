'use client';

import {
  addMonths,
  bishkekDate,
  formatDateRu,
  formatMomentRu,
  monthLabel,
  monthLabelGen,
  monthOf,
  reportPickAuto,
  type ReportStatus,
  type YearMonth,
} from '@buhuchet/domain';
import {
  ContractorInfoOut,
  SincePreview,
  type Contractor,
  type ContractorInfoPatch,
  type PlannedChange,
  type SincePreviewRequest,
  type SinceSaved,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  ConfirmDialog,
  Field,
  Fold,
  FormGrid,
  Icon,
  inputClass,
  MiniTable,
  miniWide,
  Modal,
  MonthInput,
  Note,
  useToast,
} from '@buhuchet/ui';
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { catalogQuery } from '../dicts/dicts-data';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useReportActions } from '../reports/report-actions';
import { useShell } from '../shell/context';
import { openContractorCard } from './card-store';
import { useContractorsRefresh } from './contractor-data';
import { ReportPickDialog, reportPickCalcOf } from './report-pick';
import { reportPickQuery } from './report-pick-data';

/*
 * «Действует с» (доработки 26.12.2026, П5; прототип modules/cp-plan.js): поле месяца и блок «Что изменится» в окнах,
 * подбор отчётов для будущего месяца, «Проверьте отчёты» для прошлого, плашки перемен и «Сведения по месяцам» в
 * карточке. Что изменится, считает сервер.
 */

export const currentMonth = (): YearMonth => monthOf(bishkekDate(new Date()));

export const contractorInfoQuery = (id: string) =>
  queryOptions({
    queryKey: ['contractors', 'info', id],
    queryFn: async () => {
      const res = await api.api.contractors[':id'].info.$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return ContractorInfoOut.parse(await res.json());
    },
  });

const sincePreviewQuery = (id: string, req: SincePreviewRequest) =>
  queryOptions({
    queryKey: ['contractors', 'since', id, req],
    queryFn: async () => {
      const res = await api.api.contractors[':id'].since.$post({ param: { id }, json: req });
      if (!res.ok) throw await apiFailure(res);
      return SincePreview.parse(await res.json());
    },
    placeholderData: keepPreviousData,
    retry: false,
  });

/** Поле «Действует с» (прототип `sinceFld`): `value` null — сейчас, иначе месяц (пусто — не указан). */
export function SinceField({
  id,
  value,
  hint,
  error,
  onChange,
}: {
  id: string;
  value: YearMonth | null;
  hint: string;
  error?: string | undefined;
  onChange: (value: YearMonth | null) => void;
}) {
  const t = useT();
  const cur = currentMonth();
  return (
    <Field id={id} label={t('since.label')} full hint={hint} error={error}>
      {(control) => (
        <div className="flex flex-wrap items-center gap-2">
          <select
            {...control}
            data-since=""
            className={`${inputClass({ full: false })} cursor-pointer`}
            value={value === null ? 'now' : 'm'}
            onChange={(e) => onChange(e.target.value === 'm' ? addMonths(cur, 1) : null)}
          >
            <option value="now">{t('since.now', { month: monthLabel(cur) })}</option>
            <option value="m">{t('since.month')}</option>
          </select>
          {value === null ? null : (
            <MonthInput
              aria-label={t('since.month_label')}
              data-since-month=""
              value={value}
              onChange={onChange}
              className={inputClass({ full: false })}
            />
          )}
        </div>
      )}
    </Field>
  );
}

/** «Что изменится» с выбранного месяца и ошибка поля; `fields` null — сведения не меняли. */
export function useSincePreview(
  contractorId: string,
  fields: ContractorInfoPatch | null,
  since: YearMonth | null,
  planId?: string,
): { preview: SincePreview | null; error: string | undefined } {
  const t = useT();
  const failText = useFailText();
  const month = since ?? currentMonth();
  const query = useQuery({
    ...sincePreviewQuery(contractorId, {
      month,
      fields: fields ?? {},
      ...(planId ? { planId } : {}),
    }),
    enabled: !!fields && !!month,
  });
  if (!month) return { preview: null, error: t('since.err.empty') };
  if (!fields) return { preview: null, error: undefined };
  return query.error
    ? { preview: null, error: since === null ? undefined : failText(query.error) }
    : { preview: query.data ?? null, error: undefined };
}

/** Блок «Что изменится» (прототип `cpSinceHtml`). */
export function SinceImpact({
  preview: p,
  since,
}: {
  preview: SincePreview | null;
  since: YearMonth | null;
}) {
  const t = useT();
  if (!p?.rows.length) return null;
  const month = monthLabelGen(since || currentMonth());
  const notes = [
    p.mode === 'plan' ? t('since.note_plan', { month }) : '',
    p.mode === 'past'
      ? p.made
        ? t('since.note_made', { month, n: p.made })
        : t('since.note_none', { month })
      : '',
    p.inside.length ? t('since.note_inside', { names: p.inside.join(', ') }) : '',
  ].filter(Boolean);
  return (
    <Box title={p.mode === 'now' ? t('since.what_now') : t('since.what_from', { month })}>
      <ul
        data-since-impact={p.mode}
        className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] [overflow-wrap:anywhere]"
      >
        {p.rows.map((r) => (
          <li key={r.kind} data-since-kind={r.kind}>
            {`${t(`since.kind.${r.kind}`)}: ${r.was} → `}
            <b>{r.now}</b>
            {(['replaces', 'keeps'] as const).map((k) => {
              const other = r[k];
              return other ? (
                <span key={k} className="text-faint">
                  {' '}
                  {t(k === 'replaces' ? 'since.repl' : 'since.keep', {
                    month: monthLabelGen(other.month),
                    value: other.value,
                  })}
                </span>
              ) : null;
            })}
          </li>
        ))}
        {notes.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </Box>
  );
}

/** «С какого месяца действует» после окна льгот в карточке (прототип `cpSinceDlg`). */
export function SinceDialog({
  contractor: c,
  fields,
  open,
  busy,
  onClose,
  onSave,
}: {
  contractor: Pick<Contractor, 'id' | 'name'>;
  fields: ContractorInfoPatch;
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (since: YearMonth | null) => void;
}) {
  const t = useT();
  const id = useId();
  const [since, setSince] = useState<YearMonth | null>(null);
  const { preview, error } = useSincePreview(c.id, fields, since);
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('since.dlg.title')}
      sub={c.name}
      dirty
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-since-save=""
            className={buttonClass('cta')}
            disabled={busy || !!error}
            onClick={() => onSave(since === currentMonth() ? null : since)}
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-since-dialog="">
        <FormGrid>
          <SinceField
            id={`${id}-since`}
            value={since}
            hint={t('since.hint_short')}
            error={error}
            onChange={setSince}
          />
        </FormGrid>
        <SinceImpact preview={preview} since={since} />
      </div>
    </Modal>
  );
}

type SinceContractor = Pick<Contractor, 'id' | 'name' | 'kind'>;
type Check = { c: SinceContractor; saved: SinceSaved };

/**
 * Что открыть после сохранения (прототип `cpSinceNext`): будущий месяц — подбор отчётов, прошлый — «Проверьте отчёты».
 * `dialogs` ставит тот, кто сохраняет: окно формы к этому времени закрыто.
 */
export function useSinceNext(): {
  next: (c: SinceContractor, saved: SinceSaved | null) => void;
  pick: (c: SinceContractor, planId: string) => void;
  dialogs: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const { access } = useShell();
  const [pick, setPick] = useState<DialogSlot<{ c: SinceContractor; planId: string }> | null>(null);
  const [check, setCheck] = useState<DialogSlot<Check> | null>(null);
  const openPick = (c: SinceContractor, planId: string) => setPick(openSlot({ c, planId }));
  return {
    pick: openPick,
    next: (c, s) => {
      if (!s) return;
      if (s.mode === 'past') {
        if (s.made.length || s.inside.length || s.hidden) setCheck(openSlot({ c, saved: s }));
      } else if (s.planId) {
        if (access.can('assign')) openPick(c, s.planId);
        else toast(t('since.pick_other'), { icon: 'info' });
      }
    },
    dialogs: (
      <>
        {pick ? (
          <PlanPickDialog
            key={`plan-pick-${pick.n}`}
            {...pick.data}
            open={pick.open}
            onClose={() => setPick(closeSlot)}
          />
        ) : null}
        {check ? (
          <SinceCheckDialog
            key={`since-check-${check.n}`}
            {...check.data}
            open={check.open}
            onClose={() => setCheck(closeSlot)}
          />
        ) : null}
      </>
    ),
  };
}

/** «Проверьте отчёты» (прототип `cpSinceCheck`): уже созданные отчёты прошлых месяцев, нажатие открывает отчёт. */
function SinceCheckDialog({
  c,
  saved: s,
  open,
  onClose,
}: Check & { open: boolean; onClose: () => void }) {
  const t = useT();
  const { access } = useShell();
  const reports = useReportActions();
  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="mid"
        title={t('since.check.title')}
        sub={t('since.check.sub', { name: c.name, month: monthLabelGen(s.month) })}
        footer={
          <>
            {c.kind === 'regular' && access.can('assign') && access.can('repView') ? (
              <button
                type="button"
                data-since-check-pick=""
                className={buttonClass('default')}
                onClick={() => {
                  onClose();
                  openContractorCard({ id: c.id }, 'pick');
                }}
              >
                <Icon name="list" size="sm" />
                {t('since.check.pick')}
              </button>
            ) : null}
            <div className="flex-1" />
            <button type="button" className={buttonClass('cta')} onClick={onClose}>
              {t('since.check.done')}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3" data-since-check="">
          <p className="m-0 text-muted">{t('since.check.text')}</p>
          {s.inside.length ? (
            <Note tone="warn" icon="alert">
              {t('since.check.inside', { names: s.inside.join(', ') })}
            </Note>
          ) : null}
          <div className="flex flex-col gap-1.5">
            {s.made.map((r) => (
              <button
                key={r.id}
                type="button"
                data-since-report={r.id}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-raised px-3 py-2 text-left text-[13.5px] hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={() => reports.openCard({ id: r.id })}
              >
                <span className="min-w-0 flex-1">
                  <b>{r.title}</b>
                  <span className="block text-[12px] text-muted">
                    {t('since.check.due', { date: formatDateRu(r.dueDate) })}
                  </span>
                </span>
                <span className="text-muted">{t(`status.report.${r.status as ReportStatus}`)}</span>
                <Icon name="right" size="sm" />
              </button>
            ))}
            {s.made.length || s.hidden ? null : (
              <span className="text-faint">{t('since.check.none')}</span>
            )}
            {s.hidden ? (
              <span className="text-[12.5px] text-muted">
                {t('since.check.hidden', { n: s.hidden })}
              </span>
            ) : null}
          </div>
        </div>
      </Modal>
      {reports.dialogs}
    </>
  );
}

/**
 * Отчёты для запланированной перемены (прототип `cpPlanPick`): отмечены назначенные, кроме неподходящих, и те, что
 * появились в подборе из-за новых сведений; выбранное раньше — как выбрано.
 */
function PlanPickDialog({
  c,
  planId,
  open,
  onClose,
}: {
  c: SinceContractor;
  planId: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const info = useQuery(contractorInfoQuery(c.id));
  // Перемена на момент открытия: пока окно открыто, её могли изменить — сервер это проверит по версии.
  const [plan, setPlan] = useState<PlannedChange | null>(null);
  if (!plan && info.data && !info.isFetching) {
    const found = info.data.plans.find((p) => p.id === planId);
    if (found) setPlan(found);
  }
  const { benefits, ...fields } = plan?.fields ?? {};
  const request = {
    contractorId: c.id,
    ...fields,
    ...(benefits ? { benefits: benefits.map((b) => b.code) } : {}),
  };
  const catalog = useQuery(catalogQuery).data;
  const now = useQuery({ ...reportPickQuery({ contractorId: c.id }), enabled: !!plan }).data;
  const then = useQuery({ ...reportPickQuery(request), enabled: !!plan }).data;
  if (!plan || !catalog || !now || !then) return null;
  const { assigned } = now;
  const next = reportPickCalcOf(catalog, then, t).pick;
  const had = new Set([...assigned, ...reportPickAuto(reportPickCalcOf(catalog, now, t).pick)]);
  const month = monthLabelGen(plan.month);
  const sel = plan.reports
    ? [...assigned.filter((x) => !plan.reports!.remove.includes(x)), ...plan.reports.add]
    : [
        ...assigned.filter((x) => !next.off.has(x)),
        ...reportPickAuto(next).filter((x) => !had.has(x)),
      ];
  return (
    <ReportPickDialog
      open={open}
      onClose={onClose}
      request={request}
      assigned={assigned}
      initial={{ sel, bases: then.subject.bases }}
      title={t('since.pick.title', { name: c.name, month })}
      onApply={({ sel: codes }) =>
        void callApi(() =>
          api.api.contractors[':id']['planned-changes'][':planId'].reports.$put({
            param: { id: c.id, planId },
            json: { assigned, codes, version: plan.version },
          }),
        ).then((res) => {
          refresh();
          if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
          toast(t('since.pick.saved', { month }));
        })
      }
    />
  );
}

/** Плашки «С января 2027: …» и «Отчёты не выбраны» карточки (прототип `cpPlanHtml`). */
export function PlannedChanges({
  c,
  onEdit,
  onPick,
}: {
  c: Contractor;
  onEdit: ((c: Contractor, plan: PlannedChange) => void) | null;
  onPick: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const { access } = useShell();
  const info = useQuery(contractorInfoQuery(c.id)).data;
  const since = useSinceNext();
  const [cancel, setCancel] = useState<PlannedChange | null>(null);
  const [busy, setBusy] = useState(false);
  const live = c.serviceStatus !== 'archived';
  const regular = c.kind === 'regular';
  const assign = access.can('assign') && live;
  const edit = access.can('createCp') && live ? onEdit : null;
  if (!info) return null;

  const run = async (
    call: () => ReturnType<typeof keep> | ReturnType<typeof drop>,
    done: string,
  ) => {
    setBusy(true);
    const res = await callApi(call);
    setBusy(false);
    refresh();
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(done);
  };
  const param = { id: c.id };
  const keep = () => api.api.contractors[':id']['planned-changes'].keep.$post({ param });
  const drop = (planId: string) =>
    api.api.contractors[':id']['planned-changes'][':planId'].cancel.$post({
      param: { ...param, planId },
    });
  const small = (kind: 'cta' | 'default') => `${buttonClass(kind, 'sm')} max-md:min-h-11`;
  const buttons = 'mt-2 flex flex-wrap gap-1.5';

  return (
    <>
      {info.plans.map((p) => (
        <div key={p.id} data-plan={p.id}>
          <Note tone={p.problem ? 'warn' : 'info'} icon={p.problem ? 'alert' : 'calendar'}>
            <b>{t('since.plan.line', { month: monthLabelGen(p.month), what: p.what })}</b>
            {p.problem ? <div>{t('since.plan.bad', { why: p.problem })}</div> : null}
            {regular ? (
              p.reportsText === null ? (
                <div>{t('since.plan.none')}</div>
              ) : (
                <div className="text-muted">{t('since.plan.reports', { text: p.reportsText })}</div>
              )
            ) : null}
            {(regular && assign) || edit ? (
              <div className={buttons}>
                {regular && assign ? (
                  <button
                    type="button"
                    data-plan-pick=""
                    className={small(p.reports ? 'default' : 'cta')}
                    onClick={() => since.pick(c, p.id)}
                  >
                    {t(p.reports ? 'since.plan.picked' : 'since.plan.pick')}
                  </button>
                ) : null}
                {edit ? (
                  <>
                    <button
                      type="button"
                      data-plan-edit=""
                      className={small('default')}
                      onClick={() => edit(c, p)}
                    >
                      {t('since.plan.edit')}
                    </button>
                    <button
                      type="button"
                      data-plan-cancel=""
                      className={small('default')}
                      onClick={() => setCancel(p)}
                    >
                      {t('since.plan.cancel')}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </Note>
        </div>
      ))}
      {info.waitFrom && live && regular ? (
        <div data-plan-wait="">
          <Note tone="warn" icon="alert">
            <b>{t('since.plan.none')}</b>
            <div>{t('since.wait.text', { month: monthLabelGen(info.waitFrom) })}</div>
            {assign ? (
              <div className={buttons}>
                <button type="button" className={small('cta')} onClick={onPick}>
                  {t('since.plan.pick')}
                </button>
                <button
                  type="button"
                  data-plan-keep=""
                  className={small('default')}
                  disabled={busy}
                  onClick={() => void run(keep, t('since.wait.kept'))}
                >
                  {t('since.wait.keep')}
                </button>
              </div>
            ) : null}
          </Note>
        </div>
      ) : null}
      {since.dialogs}
      <ConfirmDialog
        open={cancel !== null}
        onClose={() => setCancel(null)}
        title={t('since.plan.cancel_title')}
        text={t('since.plan.cancel_text', {
          month: cancel ? monthLabelGen(cancel.month) : '',
          what: cancel?.what ?? '',
        })}
        ok={t('since.plan.cancel_ok')}
        danger
        onConfirm={() => cancel && void run(() => drop(cancel.id), t('since.plan.cancelled'))}
      />
    </>
  );
}

/** «Сведения по месяцам · N» карточки (прототип `cpInfoHtml`). */
export function InfoJournal({ contractorId }: { contractorId: string }) {
  const t = useT();
  const rows = useQuery(contractorInfoQuery(contractorId)).data?.journal ?? [];
  if (!rows.length) return null;
  const title = t('since.log.title', { n: rows.length });
  return (
    <Fold title={title} data-cp-det="info-log">
      <MiniTable
        label={title}
        empty=""
        columns={[
          { key: 'month', label: t('since.log.month') },
          { key: 'what', label: t('since.log.what') },
          { key: 'was', label: t('since.log.was') },
          { key: 'now', label: t('since.log.now') },
          { key: 'by', label: t('since.log.by') },
        ]}
        rows={rows.map((r, i) => ({
          key: String(i),
          wide: miniWide({ was: r.was, now: r.now }),
          cells: {
            month: monthLabel(r.month),
            what: t(`since.kind.${r.kind}`),
            was: r.was,
            now: <b>{r.now}</b>,
            by: (
              <>
                {r.by ?? t('since.log.system')}
                <span className="block text-[12px] text-muted">
                  {formatMomentRu(new Date(r.at))}
                </span>
              </>
            ),
          },
        }))}
      />
    </Fold>
  );
}
