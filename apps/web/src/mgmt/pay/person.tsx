'use client';

import {
  formatDateRu,
  monthOf,
  payFree,
  payFullMonth,
  PAY_DEDUCTION,
  type PayTermMethods,
  type PayWorkKind,
} from '@buhuchet/domain';
import type { PayOptions, PayPersonView } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  Fold,
  FormGrid,
  HelpTip,
  Icon,
  iconButtonClass,
  inputClass,
  MiniTable,
  Modal,
  Note,
  SWITCH_CLASS,
  Timeline,
  type ActionEntry,
  type ActionItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { payOptionsQuery, payPersonQuery } from './data';
import { useMenu, WithOptions } from './doc-windows';
import { DoneFooter, KINDS } from './how';
import {
  BigNumber,
  BigNumbers,
  Faint,
  fmt,
  Gate,
  inputSom,
  monthText,
  monthTitle,
  noErrors,
  numberText,
  parseAmount,
  parseNumber,
  PayForm,
  Row,
  SelectField,
  som,
  TextField,
  usePaySave,
  whole,
  type WindowProps,
} from './parts';
import { usePayWin } from './wins';

/*
 * «Оплата труда» сотрудника: одна форма условий в карточке и в окнах «Условия оплаты», «Принять на работу»
 * (доработки 01.01.2027, П5–П7, К2; прототип v229 mgmt-card.js).
 */

const METHODS = ['salary', 'fee', 'cp', 'rep'] as const;
type MethodKey = (typeof METHODS)[number];

/** Поля формы текстом: как набрал человек. */
interface TermsState {
  kind: PayWorkKind;
  post: string;
  hired: string;
  from: string;
  rate: string;
  deduction: string;
  noAvg: boolean;
  trialUntil: string;
  contractNumber: string;
  contractDate: string;
  net: boolean;
  /** Сумма метода; нет ключа — метод выключен. */
  methods: Partial<Record<MethodKey, string>>;
}

const methodText = (k: MethodKey, v: number) => (k === 'fee' ? numberText(v) : inputSom(v) || '0');

function startState(p: PayPersonView, o: PayOptions, hire: boolean): TermsState {
  const x = p.term;
  const now = monthOf(o.today);
  const from = p.from > now ? p.from : x ? now : p.from;
  const methods: TermsState['methods'] = {};
  if (x)
    for (const k of METHODS) {
      const v = x.methods[k]?.v;
      if (v !== undefined) methods[k] = methodText(k, v);
    }
  else if (o.methods.salary.on) methods.salary = methodText('salary', o.methods.salary.v);
  return {
    kind: hire ? 'td' : (x?.kind ?? 'td'),
    post: x?.post ?? '',
    hired: x?.hired ?? o.start,
    from: hire ? o.today : `${from}-01`,
    rate: numberText(x?.rate || 1),
    deduction: inputSom(x?.extraDeduction),
    noAvg: x?.noAvg ?? false,
    trialUntil: x?.trialUntil ?? '',
    contractNumber: x?.contractNumber ?? '',
    contractDate: x?.contractDate ?? '',
    net: x?.methods.salary?.net ?? false,
    methods,
  };
}

const methodValue = (k: MethodKey, text: string): number | null => {
  if (k !== 'fee') return parseAmount(text);
  const n = parseNumber(text);
  return n !== null && n > 0 ? n : null;
};

/** Набранные условия числами — для расчёта «за полный месяц» и для записи. */
function methodsOf(s: TermsState): PayTermMethods {
  const out: PayTermMethods = {};
  for (const k of METHODS) {
    const text = s.methods[k];
    if (text === undefined) continue;
    const v = methodValue(k, text) ?? 0;
    if (k === 'salary') out.salary = payFree(s.kind) || !s.net ? { v } : { v, net: true };
    else out[k] = { v };
  }
  return out;
}

/** Состояние формы условий: поля, проверка и запись. */
export function useTerms(p: PayPersonView, options: PayOptions, hire = false) {
  const t = useT();
  const form = usePaySave([
    ...METHODS,
    'hired',
    'from',
    'rate',
    'kind',
    'trialUntil',
    'contractNumber',
    'contractDate',
  ]);
  const [edited, setEdited] = useState<TermsState | null>(null);
  const s = edited ?? startState(p, options, hire);
  const put = (patch: Partial<TermsState>) => {
    setEdited({ ...s, ...patch });
    form.setErrors({});
  };
  const save = async (): Promise<boolean> => {
    const rate = s.kind === 'st' ? 1 : parseNumber(s.rate || '1');
    const deduction = s.deduction.trim() ? parseAmount(s.deduction) : 0;
    const errors: Record<string, string | false> = {
      hired: !s.hired && t('pay.w.need_hired'),
      from: (!!p.term || hire) && !s.from && t('pay.w.need_date'),
      rate: (rate === null || rate <= 0 || rate > 2) && t('pay.w.rate_range'),
      deduction: deduction === null && t('pay.w.need_sum'),
    };
    for (const k of METHODS) {
      const text = s.methods[k];
      if (text === undefined) continue;
      const v = methodValue(k, text);
      errors[k] =
        v === null ? t('pay.w.need_positive') : k === 'fee' && v > 100 && t('pay.w.max_100');
    }
    if (!noErrors(errors, form.setErrors)) return false;
    const intern = s.kind === 'st';
    const res = await form.save(
      'put',
      `/people/${p.id}/terms`,
      {
        kind: s.kind,
        post: s.post.trim(),
        hired: hire ? s.from : s.hired,
        from: p.term || hire ? s.from : null,
        rate,
        extraDeduction: payFree(s.kind) ? 0 : deduction,
        noAvg: s.kind === 'td' && s.noAvg,
        methods: methodsOf(s),
        trialUntil: intern && s.trialUntil ? s.trialUntil : null,
        contractNumber: intern ? s.contractNumber.trim() : '',
        contractDate: intern && s.contractDate ? s.contractDate : null,
        hire,
        seen: p.stamp,
      },
      {
        text: hire ? t('pay.w.hired') : t('pay.w.terms_saved'),
        icon: 'user',
      },
    );
    if (res.ok) setEdited(null);
    return res.ok;
  };
  return {
    s,
    put,
    save,
    reset: () => {
      setEdited(null);
      form.setErrors({});
    },
    dirty: edited !== null,
    busy: form.busy,
    errors: form.errors,
  };
}
type Terms = ReturnType<typeof useTerms>;

/** «Начислено за полный месяц», «На руки», «Стоит фирме», остаток отпуска. */
function FullMonth({ p, terms: { s } }: { p: PayPersonView; terms: Terms }) {
  const t = useT();
  const noHold = payFree(s.kind);
  const r = payFullMonth(
    {
      kind: s.kind,
      rate: s.kind === 'st' ? 1 : parseNumber(s.rate || '1') || 1,
      extraDeduction: parseAmount(s.deduction) ?? 0,
      noAvg: s.noAvg,
      methods: methodsOf(s),
    },
    p.rates,
    p.mine,
  );
  return (
    <>
      <BigNumbers>
        <BigNumber
          id="gross"
          label={t('pay.w.full_gross')}
          value={whole(r.gross)}
          sub={noHold ? t('pay.w.no_hold') : t('pay.w.before_tax')}
        />
        <BigNumber
          id="net"
          label={t('pay.c.net')}
          value={whole(r.net)}
          sub={noHold ? t('pay.w.same') : t('pay.w.after_tax')}
        />
        <BigNumber
          id="cost"
          label={t('pay.c.cost')}
          value={whole(r.cost)}
          sub={noHold ? t('pay.w.no_soc') : t('pay.w.with_soc')}
        />
        {p.vacation && !noHold ? (
          <BigNumber
            id="vacation"
            label={t('pay.abs.vac')}
            value={numberText(p.vacation.left)}
            sub={t('pay.w.days_left')}
          />
        ) : null}
      </BigNumbers>
      {s.methods.fee !== undefined || s.methods.rep !== undefined ? (
        <div className="text-[12px] text-muted">
          {[
            ...(s.methods.fee !== undefined ? [t('pay.w.full_fee')] : []),
            ...(s.methods.rep !== undefined ? [t('pay.w.full_rep')] : []),
          ].join(' ')}
        </div>
      ) : null}
    </>
  );
}

function Methods({
  terms: { s, put, errors },
  options,
  ro,
}: {
  terms: Terms;
  options: PayOptions;
  ro: boolean;
}) {
  const t = useT();
  const id = useId();
  const shown = METHODS.filter((k) => options.methods[k].on || s.methods[k] !== undefined);
  const set = (k: MethodKey, text: string | undefined) => {
    const methods = { ...s.methods };
    if (text === undefined) delete methods[k];
    else methods[k] = text;
    put({ methods });
  };
  return (
    <div className="flex flex-col">
      {shown.map((k) => {
        const text = s.methods[k];
        const on = text !== undefined;
        return (
          <div
            key={k}
            data-pay-method={k}
            className="flex flex-col gap-2 border-t border-line py-2.5 first:border-t-0 first:pt-0"
          >
            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                className={SWITCH_CLASS}
                checked={on}
                disabled={ro}
                onChange={(e) =>
                  set(k, e.target.checked ? methodText(k, options.methods[k].v) : undefined)
                }
              />
              <span className="flex min-w-0 grow flex-col">
                <b className="text-[13.5px]">{t(`ma.met.${k}`)}</b>
                <span className="text-[12px] text-muted">{t(`ma.met.${k}_x`)}</span>
              </span>
            </label>
            {on ? (
              <div className="pl-12 max-md:pl-0">
                <div className="flex items-center gap-2">
                  <input
                    id={`${id}-${k}`}
                    data-pay-field={k}
                    inputMode="decimal"
                    className={`${inputClass()} max-w-[170px] tabular-nums`}
                    aria-label={t(`ma.met.${k}`)}
                    aria-invalid={!!errors[k]}
                    value={text}
                    disabled={ro}
                    onChange={(e) => set(k, e.target.value)}
                  />
                  {k === 'salary' && !payFree(s.kind) ? (
                    <select
                      data-pay-field="net"
                      aria-label={t('pay.w.which_salary')}
                      className={inputClass({ full: false })}
                      value={s.net ? '1' : '0'}
                      disabled={ro}
                      onChange={(e) => put({ net: e.target.value === '1' })}
                    >
                      <option value="0">{t('pay.w.som_gross')}</option>
                      <option value="1">{t('pay.w.som_net')}</option>
                    </select>
                  ) : (
                    <span className="text-[12px] text-muted">{t(`ma.met.${k}_u`)}</span>
                  )}
                </div>
                {errors[k] ? (
                  <div role="alert" className="pt-0.5 text-[12px] text-danger">
                    {errors[k]}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function Papers({
  terms: { s, put, errors },
  hire,
  ro,
}: {
  terms: Terms;
  hire: boolean;
  ro: boolean;
}) {
  const t = useT();
  const id = useId();
  const intern = s.kind === 'st';
  return (
    <div className="flex flex-col gap-3">
      <FormGrid>
        <SelectField
          id={id}
          name="kind"
          required
          label={t('pay.w.kind')}
          value={s.kind}
          options={KINDS.filter((k) => !hire || k !== 'st').map((k) => [k, t(`mac.kind.${k}`)])}
          disabled={ro}
          error={errors.kind}
          onChange={(kind) => put({ kind: kind as PayWorkKind })}
        />
        <TextField
          id={id}
          name="post"
          label={t('mac.e_post')}
          value={s.post}
          maxLength={200}
          disabled={ro}
          onChange={(post) => put({ post })}
        />
        {hire ? null : (
          <TextField
            id={id}
            name="hired"
            type="date"
            required
            label={t('pay.w.hired_on')}
            value={s.hired}
            disabled={ro}
            error={errors.hired}
            onChange={(hired) => put({ hired })}
          />
        )}
        {intern ? null : (
          <TextField
            id={id}
            name="rate"
            numeric
            label={t('pay.c.rate')}
            hint={t('pay.w.rate_hint')}
            value={s.rate}
            disabled={ro}
            error={errors.rate}
            onChange={(rate) => put({ rate })}
          />
        )}
        {payFree(s.kind) ? null : (
          <TextField
            id={id}
            name="deduction"
            numeric
            label={t('pay.w.deduction_som')}
            hint={
              s.kind === 'sov'
                ? t('pay.w.ded_sov')
                : t('pay.w.ded_hint', {
                    sum: som(PAY_DEDUCTION),
                  })
            }
            placeholder="0"
            value={s.deduction}
            disabled={ro}
            error={errors.deduction}
            onChange={(deduction) => put({ deduction })}
          />
        )}
        {intern ? (
          <>
            <TextField
              id={id}
              name="trialUntil"
              type="date"
              label={t('pay.c.till')}
              hint={t('pay.w.till_hint')}
              value={s.trialUntil}
              disabled={ro}
              error={errors.trialUntil}
              onChange={(trialUntil) => put({ trialUntil })}
            />
            <TextField
              id={id}
              name="contractNumber"
              label={t('pay.w.contract_no')}
              value={s.contractNumber}
              maxLength={60}
              disabled={ro}
              error={errors.contractNumber}
              onChange={(contractNumber) => put({ contractNumber })}
            />
            <TextField
              id={id}
              name="contractDate"
              type="date"
              label={t('pay.w.contract_date')}
              value={s.contractDate}
              disabled={ro}
              error={errors.contractDate}
              onChange={(contractDate) => put({ contractDate })}
            />
          </>
        ) : null}
      </FormGrid>
      {intern ? (
        <div className="text-[12px] text-muted">{t('pay.w.intern_hint')}</div>
      ) : s.kind === 'td' ? (
        <CheckRow
          kind="check"
          data-pay-no-avg=""
          checked={s.noAvg}
          disabled={ro}
          onChange={(noAvg) => put({ noAvg })}
          label={<b className="block">{t('pay.w.no_avg')}</b>}
        >
          {t('pay.w.no_avg_hint')}
        </CheckRow>
      ) : null}
    </div>
  );
}

function FromField({ terms: { s, put, errors } }: { terms: Terms }) {
  const t = useT();
  return (
    <TextField
      id={useId()}
      name="from"
      type="date"
      required
      label={t('pay.w.from')}
      hint={t('pay.w.from_hint')}
      value={s.from}
      error={errors.from}
      onChange={(from) => put({ from })}
    />
  );
}

/* ── Действия с человеком ── */

/** Одни и те же в таблице и в карточке (прототип `maPersActs`). */
export function usePersonActions() {
  const t = useT();
  const win = usePayWin();
  const { data: o } = useQuery(payOptionsQuery);
  return (p: {
    id: string;
    login: boolean;
    kind: PayWorkKind | null;
    dismissed: boolean;
  }): ActionItem[] => {
    if (!o?.can.run) return [];
    if (!p.kind)
      return [
        {
          id: 'terms',
          label: t('pay.w.fill_terms'),
          icon: 'edit',
          run: () => win.open({ w: 'terms', id: p.id }),
        },
      ];
    const intern = p.kind === 'st';
    const on = (ok: boolean, x: ActionItem): ActionItem[] => (ok ? [x] : []);
    const here = !p.dismissed;
    return [
      ...on(here && intern, {
        id: 'hire',
        label: t('pay.w.hire'),
        icon: 'user',
        run: () => win.open({ w: 'terms', id: p.id, hire: true }),
      }),
      ...on(here, {
        id: 'prem',
        label: t('ma.met.prem'),
        icon: 'star',
        run: () => win.open({ w: 'prem', personId: p.id }),
      }),
      ...on(here, {
        id: 'absence',
        label: t('add.ma.absence'),
        icon: 'calendar',
        run: () => win.open({ w: 'absence', personId: p.id }),
      }),
      {
        id: 'corr',
        label: t('add.ma.corr'),
        icon: 'edit',
        sub: t('add.ma.corr.sub'),
        run: () => win.open({ w: 'corr', personId: p.id }),
      },
      ...on(here && intern, {
        id: 'extend',
        label: t('pay.w.extend'),
        icon: 'repeat',
        run: () => win.open({ w: 'extend', id: p.id }),
      }),
      ...on(here && !payFree(p.kind), {
        id: 'vacation',
        label: t('pay.w.vac_avg'),
        icon: 'scale',
        run: () => win.open({ w: 'vacation', id: p.id }),
      }),
      ...on(here && o.askYear, {
        id: 'year',
        label: t('pay.w.ytd'),
        icon: 'history',
        run: () => win.open({ w: 'year', id: p.id }),
      }),
      ...on(here && !p.login, {
        id: 'worker',
        label: t('pay.w.worker_edit'),
        icon: 'edit',
        run: () => win.open({ w: 'worker', id: p.id }),
      }),
      {
        id: 'history',
        label: t('pay.w.pay_history'),
        icon: 'history',
        run: () =>
          win.open({
            w: 'history',
            entity: 'pay_terms',
            id: p.id,
            title: t('pay.w.pay_history'),
          }),
      },
      ...on(here, {
        id: 'dismiss',
        label: t('pay.w.dismiss'),
        icon: 'x',
        danger: true,
        run: () => win.open({ w: 'dismiss', id: p.id }),
      }),
    ];
  };
}

/* ── Содержимое «Оплата труда» ── */

export function PersonPay({ id }: { id: string }) {
  const options = useQuery(payOptionsQuery);
  const person = useQuery(payPersonQuery(id));
  return (
    <Gate query={options}>
      {(o) => <Gate query={person}>{(p) => <PersonBody key={p.id} p={p} options={o} />}</Gate>}
    </Gate>
  );
}

function PersonBody({ p, options }: { p: PayPersonView; options: PayOptions }) {
  const t = useT();
  const win = usePayWin();
  const menu = useMenu(t('pay.w.more'));
  const actionsOf = usePersonActions();
  const terms = useTerms(p, options);
  const run = options.can.run;
  if (!p.term && !run) return <Faint>{t('pay.w.terms_empty')}</Faint>;
  const ro = !run || !!p.dismissal;
  const actions = p.term
    ? actionsOf({ id: p.id, login: p.login, kind: p.term.kind, dismissed: !!p.dismissal })
    : [];
  const quick = p.term?.kind === 'st' ? 4 : 3;
  const events = [
    ...p.premiums.map((x) => ({
      key: `p${x.id}`,
      at: x.month,
      title: `${x.correction ? t('pay.line.corr') : t('pay.line.prem')} ${som(x.sum)}${x.monthly ? t('pay.w.monthly') : ''}`,
      hint: `${monthText(x.month)} · ${x.reason}`,
      shut: x.shut,
      path: `/premiums/${x.id}/delete`,
    })),
    ...p.absences.map((x) => ({
      key: `a${x.id}`,
      at: x.from.slice(0, 7),
      title: `${t(`pay.abs.${x.kind}`)}${x.sum ? ` ${som(x.sum)}` : ''}`,
      hint: `${formatDateRu(x.from)}–${formatDateRu(x.to)}`,
      shut: x.shut,
      path: `/absences/${x.id}/delete`,
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  const changed = terms.dirty || !p.term;
  return (
    <div data-pay-person={p.id} className="flex flex-col gap-3">
      {p.dismissal ? (
        <Note>{t('pay.w.dismissed_on', { date: formatDateRu(p.dismissal.date) })}</Note>
      ) : !p.term ? (
        <Note tone="beta" icon="edit">
          {t('pay.w.terms_first')}
        </Note>
      ) : null}
      {p.term?.kind === 'st' && !p.term.contractNumber ? (
        <Note tone="warn">{t('pay.w.contract_note')}</Note>
      ) : null}
      <FullMonth p={p} terms={terms} />
      {actions.length ? (
        <div className="flex flex-wrap gap-1.5">
          {actions.slice(0, quick).map((a) => (
            <button
              key={a.id}
              type="button"
              data-pay-act={a.id}
              className={buttonClass('default', 'sm')}
              onClick={a.run}
            >
              {a.icon ? <Icon name={a.icon} size="sm" /> : null}
              {a.label}
            </button>
          ))}
          {actions.length > quick ? (
            <button
              type="button"
              data-pay-act="more"
              className={buttonClass('ghost', 'sm')}
              onClick={(e) => menu.show(e.currentTarget, actions.slice(quick) as ActionEntry[])}
            >
              <Icon name="more" size="sm" />
              {t('pay.w.more')}
            </button>
          ) : null}
          {menu.node}
        </div>
      ) : null}
      <div className="grid grid-cols-2 items-start gap-3 max-md:grid-cols-1">
        <Box
          title={
            <>
              {t('pay.c.what')} <HelpTip label={t('pay.c.what')} text={t('pay.w.what_tip')} />
            </>
          }
        >
          <Methods terms={terms} options={options} ro={ro} />
        </Box>
        <Box title={t('pay.w.papers')}>
          <Papers terms={terms} hire={false} ro={ro} />
        </Box>
      </div>
      {!ro && changed ? (
        <div
          data-pay-save-bar=""
          className="sticky bottom-0 z-[4] flex flex-wrap items-center gap-2.5 rounded-lg border border-accent bg-raised px-3.5 py-2.5"
        >
          {p.term ? <FromField terms={terms} /> : null}
          <div className="flex-1 max-md:hidden" />
          {p.term ? (
            <button
              type="button"
              className={`${buttonClass('ghost')} max-md:flex-1`}
              onClick={terms.reset}
            >
              {t('pay.w.revert')}
            </button>
          ) : null}
          <button
            type="button"
            data-pay-terms-save=""
            className={`${buttonClass('cta')} max-md:flex-1`}
            disabled={terms.busy}
            onClick={() => void terms.save()}
          >
            {t('pay.w.save')}
          </button>
        </div>
      ) : null}
      {p.months.length ? (
        <Box
          title={t('pay.w.by_months')}
          actions={
            <span className="text-[12px] font-normal text-muted">{t('pay.w.by_months_hint')}</span>
          }
        >
          <MiniTable
            label={t('pay.w.by_months')}
            empty=""
            columns={[
              { key: 'month', label: t('pay.w.month') },
              { key: 'gross', label: t('pay.c.gross'), numeric: true },
              { key: 'net', label: t('pay.c.net'), numeric: true },
              { key: 'paid', label: t('pay.c.given'), numeric: true },
              { key: 'left', label: t('pay.c.left'), numeric: true },
            ]}
            rows={p.months.map((m) => ({
              key: m.month,
              cells: {
                month: monthTitle(m.month),
                gross: fmt(m.gross),
                net: fmt(m.net),
                paid: fmt(m.paid),
                left: <b>{fmt(m.left)}</b>,
              },
            }))}
            onOpen={(month) => win.open({ w: 'how', personId: p.id, month })}
          />
        </Box>
      ) : null}
      {events.length ? (
        <Box title={t('pay.w.events')}>
          {events.map((x) => (
            <Row key={x.key} name={x.key} title={x.title} hint={x.hint}>
              {run && !x.shut ? (
                <button
                  type="button"
                  data-pay-event-delete={x.key}
                  className={iconButtonClass('sm')}
                  title={t('pay.w.delete')}
                  aria-label={`${t('pay.w.delete')}: ${x.title}`}
                  onClick={() =>
                    win.open({
                      w: 'reason',
                      title: t('pay.w.delete_ask'),
                      sub: x.title,
                      ok: t('pay.w.delete'),
                      path: x.path,
                      done: t('pay.w.deleted'),
                    })
                  }
                >
                  <Icon name="trash" size="sm" />
                </button>
              ) : null}
            </Row>
          ))}
        </Box>
      ) : null}
      {p.terms.length > 1 ? (
        <Fold box title={t('pay.w.terms_log', { n: p.terms.length })}>
          <Timeline
            label={t('pay.w.terms')}
            items={p.terms.map((x) => ({
              id: x.id,
              date: formatDateRu(x.from),
              time: '',
              text: `${t(`mac.kind.${x.kind}`)}: ${x.text}`,
              who: x.author ?? '',
            }))}
          />
        </Fold>
      ) : null}
    </div>
  );
}

export function PersonWindow({ open, onClose, id }: WindowProps & { id: string }) {
  const t = useT();
  const { data } = useQuery(payPersonQuery(id));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="wide"
      title={data?.name ?? t('pay.w.labour')}
      sub={data && !data.login ? t('pay.w.no_login') : t('pay.w.labour')}
      footer={<DoneFooter onClose={onClose} />}
    >
      <PersonPay id={id} />
    </Modal>
  );
}

/** Окно с той же формой: первая настройка и «Принять на работу». */
export function TermsWindow({
  open,
  onClose,
  id,
  hire = false,
}: WindowProps & { id: string; hire?: boolean }) {
  const t = useT();
  const title = hire ? t('pay.w.hire') : t('pay.w.terms');
  return (
    <WithOptions open={open} onClose={onClose} title={title}>
      {(o) => (
        <WithPerson open={open} onClose={onClose} title={title} id={id}>
          {(p) => (
            <TermsForm open={open} onClose={onClose} title={title} p={p} options={o} hire={hire} />
          )}
        </WithPerson>
      )}
    </WithOptions>
  );
}

export function WithPerson({
  open,
  onClose,
  title,
  id,
  children,
}: WindowProps & { title: string; id: string; children: (p: PayPersonView) => ReactNode }) {
  const query = useQuery(payPersonQuery(id));
  return query.data ? (
    children(query.data)
  ) : (
    <Modal open={open} onClose={onClose} title={title}>
      <Gate query={query}>{() => null}</Gate>
    </Modal>
  );
}

function TermsForm({
  open,
  onClose,
  title,
  p,
  options,
  hire,
}: WindowProps & { title: string; p: PayPersonView; options: PayOptions; hire: boolean }) {
  const t = useT();
  const terms = useTerms(p, options, hire);
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="wide"
      title={title}
      sub={p.name}
      ok={hire ? t('pay.w.hire') : undefined}
      busy={terms.busy}
      dirty={terms.dirty}
      onOk={async () => {
        if (await terms.save()) onClose();
      }}
    >
      <FullMonth p={p} terms={terms} />
      <Box title={t('pay.c.what')}>
        <Methods terms={terms} options={options} ro={false} />
      </Box>
      <Box title={t('pay.w.papers')}>
        <Papers terms={terms} hire={hire} ro={false} />
        {p.term || hire ? (
          <FormGrid>
            <FromField terms={terms} />
          </FormGrid>
        ) : null}
      </Box>
    </PayForm>
  );
}
