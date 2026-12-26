'use client';

import {
  bishkekDate,
  CP_PARAMS_MAX,
  cpPauseDefault,
  isInfoParam,
  pluralForm,
  type CpParam,
  type YearMonth,
} from '@buhuchet/domain';
import { CP_PARAMS_REASON_MAX, CpBulkParamsResult } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  Field,
  FormGrid,
  Hint,
  inputClass,
  MiniTable,
  Modal,
  MonthInput,
  Note,
  Pill,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { catalogQuery, valueDictsQuery } from '../dicts/dicts-data';
import { useErrorText, useT } from '../l10n/provider';
import { responsibleOptionsQuery } from '../reports/reports-data';
import { useShell } from '../shell/context';
import {
  contractorsText,
  EMPTY_PARAMS_DRAFT,
  infoOptions,
  emptyFeeDraft,
  FDAY_OPTIONS,
  feeDraftErrors,
  MONEY_PARAMS,
  moneyTexts,
  PARAM_OPTIONS,
  paramLabel,
  paramNeed,
  paramsDoneText,
  paramsValues,
  paramValueText,
  reasonNeeded,
  reasonShown,
  rowDebt,
  rowLines,
  shownParams,
  skippedLines,
  type FeeDraft,
  type ParamsDraft,
} from './bulk-params-model';
import { SinceField } from './since';
import { formOptionsQuery, useContractorsRefresh } from './contractor-data';

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`): шаг 1 — что изменить (у каждого поля «Не менять», поле без своего права закрыто с
 * «Нужно право «…»», параметра выключенной функции нет), шаг 2 — «Что изменится» и «Пропускаются» по
 * ответу сервера, «Применить» — одним запросом; сервер ещё раз проверяет права, область и функции и
 * считает изменения заново по свежим данным. Параметры оплаты (доработки 10.12.2026, блок 1, пункт 4;
 * прототип v202 `cpFeeDefs`): свои поля под выбором, «Причина» — одна на всех выбранных, на шаге 2 — «Деньги»
 * и «По контрагентам» с долгом «было → станет».
 */

const HINT: Partial<Record<CpParam, 'cp.params.hint.svc' | 'cp.params.hint.page'>> = {
  svc: 'cp.params.hint.svc',
  page: 'cp.params.hint.page',
};

export function BulkParamsDialog({
  rows,
  open,
  onClose,
  onDone,
}: {
  rows: readonly { id: string; name: string }[];
  open: boolean;
  onClose: () => void;
  /** После «Применить»: снять галочки списка. */
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const { access } = useShell();
  const id = useId();
  const today = bishkekDate(new Date());
  const current = today.slice(0, 7);
  const [draft, setDraft] = useState<ParamsDraft>(EMPTY_PARAMS_DRAFT);
  const [fee, setFee] = useState<FeeDraft>(() => emptyFeeDraft(current));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Partial<Record<CpParam | 'reason', string>>>({});
  const [month, setMonth] = useState(cpPauseDefault(current));
  const [plan, setPlan] = useState<CpBulkParamsResult | null>(null);
  // «Данные изменились» (ТЗ 10.12.2026, блок 4, п. 3): «Применить» ничего не записал, шаг — заново.
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const shown = shownParams((f) => access.feature(f));
  const need = (p: CpParam) => paramNeed(t, p, (perm) => access.can(perm));
  const open_ = shown.filter((p) => !need(p));
  const values = paramsValues(draft, open_, fee);
  const chosen = open_.filter((p) => draft[p]);
  const withReason = reasonShown(draft, open_);
  // Сведения — с общим «Действует с» (доработки 26.12.2026, П5): null — сейчас.
  const [since, setSince] = useState<YearMonth | null>(null);
  const [sinceError, setSinceError] = useState<string | undefined>();
  const withInfo = chosen.some(isInfoParam);
  const from = withInfo && since !== current ? since : null;
  const infoOpen = open_.some(isInfoParam);
  const catalog = useQuery({ ...catalogQuery, enabled: infoOpen }).data;
  const dicts = useQuery({ ...valueDictsQuery, enabled: infoOpen }).data;
  const options =
    catalog && dicts
      ? infoOptions(t, {
          regimes: catalog.regimes,
          benefits: catalog.benefits,
          forms: dicts.forms,
          offices: dicts.offices,
        })
      : null;
  const editFee = (patch: Partial<FeeDraft>, p: CpParam) => {
    setFee({ ...fee, ...patch });
    setErrors((x) => ({ ...x, [p]: undefined, reason: undefined }));
    setError(undefined);
  };
  // Сотрудники для «Ответственного»: форма контрагента — по праву «Создавать и изменять контрагентов»,
  // иначе список для «Назначать отчёты контрагентам» (хватит одного из прав).
  const respOpen = open_.includes('resp');
  const formOptions = useQuery({
    ...formOptionsQuery,
    enabled: respOpen && access.can('createCp'),
  });
  const respOptions = useQuery({
    ...responsibleOptionsQuery,
    enabled: respOpen && !access.can('createCp'),
  });
  const employees = (formOptions.data ?? respOptions.data)?.employees ?? [];
  const n = rows.length;
  // Сервер принимает не больше CP_PARAMS_MAX строк за раз (страница «Все» может дать больше).
  const tooMany = n > CP_PARAMS_MAX;
  const title = t(`cp.params.title.${pluralForm(n)}`, { n });

  /** Запрос окна: без `apply` — «Что изменится», с `apply` — запись. */
  const send = async (apply: boolean, check?: string) => {
    setBusy(true);
    setError(undefined);
    const res = await callApi(() =>
      api.api.contractors['bulk-params'].$post({
        json: {
          ids: rows.map((r) => r.id),
          values,
          ...(values.svc === 'pause' ? { month } : {}),
          ...(from ? { since: from } : {}),
          ...(withReason ? { reason: reason.trim() } : {}),
          apply,
          ...(check ? { check } : {}),
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      const field = (res.error.details as { field?: unknown } | undefined)?.field;
      if (field === 'since') setSinceError(errorText(res.error));
      else setError(errorText(res.error));
      return null;
    }
    return CpBulkParamsResult.parse(res.data);
  };
  const next = async () => {
    const errs = feeDraftErrors(t, draft, open_, fee, reason, today);
    setErrors(errs);
    const noMonth = withInfo && since === '';
    setSinceError(noMonth ? t('since.err.empty') : undefined);
    if (noMonth || Object.values(errs).some(Boolean)) return;
    const out = await send(false);
    if (out) {
      setPlan(out);
      setStale(false);
    }
  };
  const apply = async () => {
    const out = await send(true, plan?.check);
    if (!out) return;
    if (out.stale) {
      setPlan(out);
      setStale(true);
      return;
    }
    refresh();
    onDone();
    onClose();
    toast(paramsDoneText(t, out));
  };

  if (plan) {
    const skipped = skippedLines(t, plan.skipped);
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="mid"
        dirty
        title={title}
        sub={t('cp.params.sub_check')}
        footer={
          <>
            <button
              type="button"
              className={buttonClass('ghost')}
              data-cp-params-back=""
              onClick={() => {
                setPlan(null);
                setStale(false);
                setError(undefined);
              }}
            >
              {t('cp.params.back')}
            </button>
            <div className="flex-1" />
            <button
              type="button"
              className={buttonClass('cta')}
              data-cp-params-apply=""
              disabled={busy || plan.changed === 0}
              onClick={() => void apply()}
            >
              {t('cp.params.apply', { n: plan.changed })}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3" data-cp-params-plan="">
          {stale ? (
            <div data-cp-params-stale="">
              <Note tone="warn" alert>
                {t('cp.params.stale')}
              </Note>
            </div>
          ) : null}
          <Note>{t('cp.params.note')}</Note>
          <Box title={t('cp.params.changes')}>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]">
              {plan.counts.map((c) => (
                <li key={c.param} data-cp-params-change={c.param}>
                  <b>{paramLabel(t, c.param)}</b>
                  {`: ${paramValueText(t, c.param, draft, month, employees, values, today, { options, since: from })} — ${contractorsText(t, c.n)}`}
                </li>
              ))}
            </ul>
          </Box>
          {plan.money ? <MoneyBox money={plan.money} /> : null}
          {plan.rows.length ? (
            <Box title={t('cp.params.rows', { n: plan.rowsTotal })}>
              <div data-cp-params-rows="">
                <MiniTable
                  label={t('cp.params.rows', { n: plan.rowsTotal })}
                  empty=""
                  columns={[
                    { key: 'cp', label: t('cp.params.col.cp') },
                    { key: 'change', label: t('cp.params.col.change') },
                    ...(plan.money
                      ? [{ key: 'debt', label: t('cp.params.col.debt'), numeric: true }]
                      : []),
                  ]}
                  rows={plan.rows.map((r) => {
                    const debt = rowDebt(r);
                    return {
                      key: r.id,
                      wide: ['change'],
                      cells: {
                        cp: r.name,
                        change: (
                          <span className="whitespace-pre-line">
                            {rowLines(t, r, values).join('\n')}
                          </span>
                        ),
                        debt: debt ? (
                          <span className="tabular-nums" data-cp-params-row-debt={r.id}>
                            {debt.from} → <b>{debt.to}</b>
                          </span>
                        ) : (
                          <span className="text-faint">{t('cp.params.row.same')}</span>
                        ),
                      },
                    };
                  })}
                />
                {plan.rowsTotal > plan.rows.length ? (
                  <Hint>{t('cp.params.rows_more', { n: plan.rows.length })}</Hint>
                ) : null}
              </div>
            </Box>
          ) : null}
          {plan.skipped.length ? (
            <Box title={t('cp.params.skipped', { n: plan.skipped.length })}>
              <ul
                className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]"
                data-cp-params-skipped=""
              >
                {skipped.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
                {skipped.more ? (
                  <li className="text-faint">{t('cp.params.skipped_more', { n: skipped.more })}</li>
                ) : null}
              </ul>
            </Box>
          ) : null}
          {error ? (
            <Note tone="bad" alert>
              {error}
            </Note>
          ) : null}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      dirty={chosen.length > 0}
      title={title}
      sub={t('cp.params.sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <div className="flex-1" />
          <button
            type="button"
            className={buttonClass('cta')}
            data-cp-params-next=""
            disabled={busy || chosen.length === 0 || tooMany}
            onClick={() => void next()}
          >
            {t('cp.params.next')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-cp-params-form="">
        <FormGrid>
          {shown.map((p) => {
            const why = need(p);
            const hint = HINT[p];
            return (
              <Field
                key={p}
                id={`${id}-${p}`}
                label={paramLabel(t, p)}
                full
                error={errors[p]}
                hint={
                  why ??
                  (hint
                    ? t(hint)
                    : MONEY_PARAMS.includes(p)
                      ? t('cp.params.hint.money')
                      : undefined)
                }
              >
                {(c) => (
                  <div className="flex flex-col gap-1.5">
                    <select
                      {...c}
                      data-cp-params={p}
                      disabled={!!why}
                      value={why ? '' : draft[p]}
                      onChange={(e) => {
                        setDraft({ ...draft, [p]: e.target.value });
                        setErrors((x) => ({ ...x, [p]: undefined, reason: undefined }));
                        setError(undefined);
                      }}
                      className={`${inputClass()} cursor-pointer`}
                    >
                      <option value="">{t('cp.params.keep')}</option>
                      {p === 'resp'
                        ? employees.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.shortName}
                            </option>
                          ))
                        : p === 'fday'
                          ? FDAY_OPTIONS.map((n) => (
                              <option key={n} value={n}>
                                {t('cp.params.opt.fday', { n })}
                              </option>
                            ))
                          : isInfoParam(p)
                            ? options?.[p].map(([v, label]) => (
                                <option key={v} value={v}>
                                  {label}
                                </option>
                              ))
                            : PARAM_OPTIONS[p].map(([v, key]) => (
                                <option key={v} value={v}>
                                  {t(key)}
                                </option>
                              ))}
                    </select>
                    {p === 'svc' && draft.svc === 'pause' && !why ? (
                      <MonthInput
                        min={current}
                        aria-label={t('cp.params.opt.svc.pause')}
                        data-cp-params-month=""
                        value={month}
                        onChange={(ym) => {
                          // Как в прототипе: прошлый месяц не принимается, остаётся прежний.
                          if (ym >= current) setMonth(ym);
                        }}
                        className={inputClass()}
                      />
                    ) : null}
                    {draft[p] && !why ? (
                      <FeeExtra
                        p={p}
                        value={draft[p]}
                        fee={fee}
                        today={today}
                        onChange={(patch) => editFee(patch, p)}
                      />
                    ) : null}
                  </div>
                )}
              </Field>
            );
          })}
          {withInfo ? (
            <SinceField
              id={`${id}-since`}
              value={since}
              hint={t('cp.params.since_hint')}
              error={sinceError}
              onChange={(v) => {
                setSince(v);
                setSinceError(undefined);
              }}
            />
          ) : null}
          {withReason ? (
            <Field
              id={`${id}-reason`}
              label={t('cp.params.reason')}
              full
              required={reasonNeeded(values, today)}
              error={errors.reason}
              hint={t(
                reasonNeeded(values, today) ? 'cp.params.reason_req' : 'cp.params.reason_opt',
              )}
            >
              {(c) => (
                <input
                  {...c}
                  type="text"
                  data-cp-params-reason=""
                  maxLength={CP_PARAMS_REASON_MAX}
                  placeholder={t('cp.params.reason_ph')}
                  className={inputClass()}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setErrors((x) => ({ ...x, reason: undefined }));
                  }}
                />
              )}
            </Field>
          ) : null}
        </FormGrid>
        <Hint>{t('cp.params.hint')}</Hint>
        {tooMany ? (
          <Note tone="warn" data-cp-params-too-many="">
            {t('cp.params.too_many', { max: CP_PARAMS_MAX })}
          </Note>
        ) : null}
        {error ? (
          <Note tone="bad" alert>
            {error}
          </Note>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * Поля параметра оплаты под выбором (прототип v202 `cpFeeDefs` `ex`): дата начала; сумма, периодичность,
 * месяц и галочки ставки; месяц без обслуживания; месяц и сумма своей суммы.
 */
function FeeExtra({
  p,
  value,
  fee,
  today,
  onChange,
}: {
  p: CpParam;
  value: string;
  fee: FeeDraft;
  today: string;
  onChange: (patch: Partial<FeeDraft>) => void;
}) {
  const t = useT();
  const month = (key: 'from' | 'offMonth' | 'ownMonth', data: string) => (
    <MonthInput
      aria-label={t(key === 'from' ? 'cp.params.fee.from' : 'cp.params.month')}
      {...{ [`data-cp-params-${data}`]: '' }}
      value={fee[key]}
      onChange={(ym) => onChange({ [key]: ym })}
      className={`${inputClass()} w-auto`}
    />
  );
  const amount = (key: 'amount' | 'ownAmount', data: string) => (
    <input
      type="text"
      inputMode="decimal"
      aria-label={t('cp.params.fee.amount')}
      placeholder={t('cp.params.fee.amount')}
      {...{ [`data-cp-params-${data}`]: '' }}
      className={`${inputClass()} w-[140px] tabular-nums`}
      value={fee[key]}
      onChange={(e) => onChange({ [key]: e.target.value })}
    />
  );
  switch (p) {
    case 'start':
      return (
        <input
          type="date"
          max={today}
          aria-label={t('cp.params.label.start')}
          data-cp-params-start=""
          className={inputClass()}
          value={fee.start}
          onChange={(e) => onChange({ start: e.target.value })}
        />
      );
    case 'fee':
      return (
        <>
          <div className="flex flex-wrap gap-1.5">
            {amount('amount', 'fee-amount')}
            <select
              aria-label={t('cp.params.fee.period')}
              data-cp-params-fee-period=""
              className={`${inputClass()} w-auto cursor-pointer`}
              value={fee.period}
              onChange={(e) => onChange({ period: e.target.value === 'Y' ? 'Y' : 'M' })}
            >
              <option value="M">{t('cp.params.fee.per_m')}</option>
              <option value="Y">{t('cp.params.fee.per_y')}</option>
            </select>
            {month('from', 'fee-from')}
          </div>
          <Hint>{t('cp.params.fee.from_hint')}</Hint>
          <CheckRow
            kind="check"
            compact
            plain
            checked={fee.only}
            onChange={(on) => onChange({ only: on })}
            data-cp-params-fee-only=""
            label={t('cp.params.fee.only')}
          />
          {/* ОТКЛОНЕНИЕ: docs/deviations.md#О-163 — у прототипа галочка только при раннем начале. */}
          <CheckRow
            kind="check"
            compact
            plain
            checked={fee.fromStart}
            onChange={(on) => onChange({ fromStart: on })}
            data-cp-params-fee-pre=""
            label={t('cp.params.fee.pre')}
          />
        </>
      );
    case 'off':
      return (
        <>
          {month('offMonth', 'off-month')}
          {value === 'on' ? (
            <>
              <CheckRow
                kind="check"
                compact
                plain
                checked={fee.offRep}
                onChange={(on) => onChange({ offRep: on, offDel: on && fee.offDel })}
                data-cp-params-off-rep=""
                label={t('cp.params.off.rep')}
              />
              <CheckRow
                kind="check"
                compact
                plain
                checked={fee.offRep && fee.offDel}
                disabled={!fee.offRep}
                onChange={(on) => onChange({ offDel: on })}
                data-cp-params-off-del=""
                label={t('cp.params.off.del')}
              >
                <Hint>{t('cp.params.off.del_hint')}</Hint>
              </CheckRow>
            </>
          ) : null}
        </>
      );
    case 'own':
      return (
        <>
          <div className="flex flex-wrap gap-1.5">
            {month('ownMonth', 'own-month')}
            {value === 'set' ? amount('ownAmount', 'own-amount') : null}
          </div>
          {value === 'set' ? <Hint>{t('cp.params.own.hint')}</Hint> : null}
        </>
      );
    default:
      return null;
  }
}

/** «Деньги» шага 2 (прототип `fee-imp`): долг вырастет / уменьшится, станет авансом, у скольких появится долг. */
export function MoneyBox({ money }: { money: NonNullable<CpBulkParamsResult['money']> }) {
  const t = useT();
  const m = moneyTexts(t, money);
  return (
    <Box title={t('cp.params.money')}>
      <div className="flex flex-col gap-1.5" data-cp-params-money="">
        <div className="flex flex-wrap items-center gap-2">
          {m.grow ? (
            <Pill tone="bad" icon="alert">
              {m.grow}
            </Pill>
          ) : null}
          {m.fall ? (
            <Pill tone="ok" icon="ok">
              {m.fall}
            </Pill>
          ) : null}
          {m.advance ? (
            <Pill tone="info" icon="info">
              {m.advance}
            </Pill>
          ) : null}
          {m.none ? <span className="text-faint">{m.none}</span> : null}
          <span className="text-[12.5px] text-muted">{m.newDebt}</span>
        </div>
        {m.late ? <span className="text-[12px] leading-[1.4] text-muted">{m.late}</span> : null}
      </div>
    </Box>
  );
}
