'use client';

import { addDays, diffDays, formatDateRu, payFree, type PayAbsenceKind } from '@buhuchet/domain';
import { PAY_ABSENCE_KINDS } from '@buhuchet/domain';
import {
  PayCreated,
  type PayOptions,
  type PayPersonView,
  type PayTimesheetView,
} from '@buhuchet/shared';
import { FormGrid, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useT } from '../../l10n/provider';
import { payPersonQuery } from './data';
import { personOptions, WithOptions } from './doc-windows';
import {
  inputSom,
  noErrors,
  numberText,
  parseAmount,
  parseNumber,
  PayForm,
  SelectField,
  som,
  TextField,
  usePaySave,
  useValues,
  type WindowProps,
} from './parts';
import { WithPerson } from './person';
import { usePayWin } from './wins';

/*
 * Окна сотрудника: отсутствие, больничный, отпуск и средний заработок, начало года, продление стажировки,
 * увольнение, работник без входа, день выплаты (доработки 01.01.2027, П7, П11, К4; прототип v229 mgmt-pay.js).
 */

/** Сумма, где ноль — тоже ответ. */
const zeroOr = (text: string): number | null =>
  /^\s*(0([.,]0+)?)?\s*$/.test(text) ? 0 : parseAmount(text);

export function AbsenceWindow(props: WindowProps & { personId?: string }) {
  const t = useT();
  return (
    <WithOptions open={props.open} onClose={props.onClose} title={t('pay.w.absence')}>
      {(o) => <AbsenceForm {...props} options={o} />}
    </WithOptions>
  );
}

function AbsenceForm({
  open,
  onClose,
  personId = '',
  options,
}: WindowProps & { personId?: string; options: PayOptions }) {
  const t = useT();
  const id = useId();
  const form = usePaySave(['personId', 'kind', 'from', 'to', 'amount']);
  // Открыто у сотрудника с замещением — даты оттуда (правило П7).
  const away = options.people.find((p) => p.id === personId)?.away;
  const { v, put, dirty } = useValues(
    {
      personId,
      kind: 'vac' as PayAbsenceKind,
      from: away?.from ?? '',
      to: away?.to ?? '',
      amount: '',
    },
    form.setErrors,
  );
  const ok = async () => {
    const sick = v.kind === 'sick';
    const amount = sick ? (v.amount.trim() ? zeroOr(v.amount) : null) : null;
    if (
      !noErrors(
        {
          personId: !v.personId && t('pay.w.need_who'),
          from: !v.from && t('pay.w.need_date'),
          to: !v.to ? t('pay.w.need_date') : v.from && v.to < v.from && t('pay.w.before_start'),
          amount: sick && amount === null && t('pay.w.need_sum_zero'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'post',
      '/absences',
      { personId: v.personId, kind: v.kind, from: v.from, to: v.to, sickAmount: amount },
      { text: t('pay.w.absence_saved'), icon: 'calendar' },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={t('pay.w.absence')}
      sub={t('pay.w.absence_sub')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <SelectField
          id={id}
          name="personId"
          required
          label={t('pay.w.who')}
          value={v.personId}
          options={personOptions(t, options)}
          error={form.errors.personId}
          onChange={(x) => put({ personId: x })}
        />
        <SelectField
          id={id}
          name="kind"
          required
          label={t('pay.c.kind')}
          value={v.kind}
          options={PAY_ABSENCE_KINDS.map((k) => [k, t(`pay.abs.${k}`)])}
          onChange={(x) => put({ kind: x as PayAbsenceKind })}
        />
        <TextField
          id={id}
          name="from"
          type="date"
          required
          label={t('pay.w.since')}
          value={v.from}
          hint={away && v.from === away.from ? t('pay.w.absence_dates') : undefined}
          error={form.errors.from}
          onChange={(from) => put({ from })}
        />
        <TextField
          id={id}
          name="to"
          type="date"
          required
          label={t('pay.w.till')}
          min={v.from || undefined}
          value={v.to}
          error={form.errors.to}
          onChange={(to) => put({ to })}
        />
        {v.kind === 'sick' ? (
          <TextField
            id={id}
            name="amount"
            numeric
            full
            label={t('pay.w.sick_sum')}
            placeholder={t('pay.w.sick_ph')}
            value={v.amount}
            error={form.errors.amount}
            onChange={(amount) => put({ amount })}
          />
        ) : null}
      </FormGrid>
      {v.personId && v.kind === 'vac' ? (
        <VacationHint personId={v.personId} from={v.from} to={v.to} />
      ) : null}
    </PayForm>
  );
}

function VacationHint({ personId, from, to }: { personId: string; from: string; to: string }) {
  const t = useT();
  const { data: p } = useQuery(payPersonQuery(personId, from || undefined));
  if (!p?.term) return null;
  const days = from && to && to >= from ? diffDays(to, from) + 1 : 0;
  const text = payFree(p.term.kind)
    ? t('pay.w.vac_free', {
        kind: t(`mac.kind.${p.term.kind}`).toLowerCase(),
      })
    : p.vacation
      ? [
          t('pay.w.vac_left', {
            n: numberText(p.vacation.left),
            sum: som(p.vacation.perDay),
            how: p.vacation.how,
          }),
          ...(days
            ? [
                t('pay.w.vac_for', {
                  n: days,
                  sum: som(days * p.vacation.perDay),
                }),
              ]
            : []),
          ...(p.vacation.estimated ? [t('pay.w.vac_manual')] : []),
        ].join(' ')
      : '';
  return <div className="text-[12.5px] text-muted">{text}</div>;
}

export function SickWindow({
  open,
  onClose,
  items,
}: WindowProps & { items: PayTimesheetView['sick'] }) {
  const t = useT();
  const id = useId();
  const form = usePaySave(items.map((x) => x.id));
  const { v, put, dirty } = useValues<Record<string, string>>({}, form.setErrors);
  const ok = async () => {
    const amounts = items.map((x) => ((v[x.id] ?? '').trim() ? zeroOr(v[x.id]!) : null));
    if (
      !noErrors(
        Object.fromEntries(
          items.map((x, i) => [x.id, amounts[i] === null && t('pay.w.need_sum_zero')]),
        ),
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'put',
      '/sick-amounts',
      { items: items.map((x, i) => ({ id: x.id, amount: amounts[i], version: x.version })) },
      { text: t('pay.w.sick_saved') },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={t('pay.w.sick_title')}
      sub={t('pay.w.sick_sub')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        {items.map((x) => (
          <TextField
            key={x.id}
            id={id}
            name={x.id}
            numeric
            required
            label={`${x.name}, ${formatDateRu(x.from)}–${formatDateRu(x.to)}`}
            hint={t('pay.w.zero_ok')}
            value={v[x.id] ?? ''}
            error={form.errors[x.id]}
            onChange={(text) => put({ [x.id]: text })}
          />
        ))}
      </FormGrid>
    </PayForm>
  );
}

/* ── Окна про одного человека: сначала его данные ── */

export function PersonFormWindow({
  kind,
  ...props
}: WindowProps & { id: string; kind: 'vacation' | 'year' | 'extend' | 'dismiss' | 'worker' }) {
  const t = useT();
  const Form = {
    vacation: VacationForm,
    year: YearForm,
    extend: ExtendForm,
    dismiss: DismissForm,
    worker: WorkerForm,
  }[kind];
  return (
    <WithOptions open={props.open} onClose={props.onClose} title={t('pay.w.labour')}>
      {(o) => (
        <WithPerson
          open={props.open}
          onClose={props.onClose}
          title={t('pay.w.labour')}
          id={props.id}
        >
          {(p) => <Form open={props.open} onClose={props.onClose} p={p} options={o} />}
        </WithPerson>
      )}
    </WithOptions>
  );
}
type PersonForm = WindowProps & { p: PayPersonView; options: PayOptions };

function VacationForm({ open, onClose, p, options }: PersonForm) {
  const t = useT();
  const id = useId();
  const form = usePaySave(['vacationLeft', 'averageEarnings']);
  const { v, put, dirty } = useValues(
    {
      vacationLeft: p.opening?.vacationLeft != null ? numberText(p.opening.vacationLeft) : '',
      averageEarnings: inputSom(p.opening?.averageEarnings),
    },
    form.setErrors,
  );
  const ok = async () => {
    const days = parseNumber(v.vacationLeft || '0');
    const average = zeroOr(v.averageEarnings);
    if (
      !noErrors(
        {
          vacationLeft: days === null && t('pay.w.need_days'),
          averageEarnings: average === null && t('pay.w.need_sum'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'put',
      `/people/${p.id}/opening`,
      { version: p.opening?.version ?? null, vacationLeft: days, averageEarnings: average },
      { text: t('pay.w.saved') },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="narrow"
      title={t('pay.w.vac_title')}
      sub={p.name}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <TextField
          id={id}
          name="vacationLeft"
          numeric
          label={t('pay.w.vac_on', {
            date: formatDateRu(options.start),
          })}
          hint={t('pay.w.vac_hint')}
          value={v.vacationLeft}
          error={form.errors.vacationLeft}
          onChange={(vacationLeft) => put({ vacationLeft })}
        />
        <TextField
          id={id}
          name="averageEarnings"
          numeric
          label={t('pay.w.average')}
          hint={t('pay.w.average_hint')}
          value={v.averageEarnings}
          error={form.errors.averageEarnings}
          onChange={(averageEarnings) => put({ averageEarnings })}
        />
      </FormGrid>
    </PayForm>
  );
}

function YearForm({ open, onClose, p, options }: PersonForm) {
  const t = useT();
  const id = useId();
  const form = usePaySave(['ytdGross', 'ytdSocial', 'ytdTax']);
  const fields = [
    ['ytdGross', t('pay.w.gross_som')],
    ['ytdSocial', t('pay.w.soc_som')],
    ['ytdTax', t('pay.w.tax_som')],
  ] as const;
  const { v, put, dirty } = useValues(
    {
      ytdGross: p.opening ? inputSom(p.opening.ytdGross) || '0' : '',
      ytdSocial: p.opening ? inputSom(p.opening.ytdSocial) || '0' : '',
      ytdTax: p.opening ? inputSom(p.opening.ytdTax) || '0' : '',
    },
    form.setErrors,
  );
  const ok = async () => {
    const sums = fields.map(([k]) => (v[k].trim() ? zeroOr(v[k]) : null));
    if (
      !noErrors(
        Object.fromEntries(
          fields.map(([k], i) => [k, sums[i] === null && t('pay.w.need_sum_zero')]),
        ),
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'put',
      `/people/${p.id}/opening`,
      {
        version: p.opening?.version ?? null,
        ytdGross: sums[0],
        ytdSocial: sums[1],
        ytdTax: sums[2],
      },
      { text: t('pay.w.saved') },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="narrow"
      title={t('pay.w.ytd_title')}
      sub={t('pay.w.ytd_sub', { name: p.name, date: formatDateRu(options.start) })}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        {fields.map(([k, label]) => (
          <TextField
            key={k}
            id={id}
            name={k}
            numeric
            required
            label={label}
            value={v[k]}
            error={form.errors[k]}
            onChange={(text) => put({ [k]: text })}
          />
        ))}
      </FormGrid>
    </PayForm>
  );
}

function ExtendForm({ open, onClose, p, options }: PersonForm) {
  const t = useT();
  const id = useId();
  const form = usePaySave(['until']);
  const { v, put, dirty } = useValues({ until: p.term?.trialUntil ?? '' }, form.setErrors);
  const ok = async () => {
    if (
      !noErrors(
        {
          until: (!v.until || v.until <= options.today) && t('pay.w.need_later'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'post',
      `/people/${p.id}/internship`,
      { until: v.until, seen: p.stamp },
      { text: t('pay.w.extended') },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="narrow"
      title={t('pay.w.extend')}
      sub={p.name}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <TextField
        id={id}
        name="until"
        type="date"
        required
        label={t('pay.c.till')}
        min={addDays(options.today, 1)}
        value={v.until}
        error={form.errors.until}
        onChange={(until) => put({ until })}
      />
    </PayForm>
  );
}

function DismissForm({ open, onClose, p, options }: PersonForm) {
  const t = useT();
  const id = useId();
  const win = usePayWin();
  const noVacation = !p.term || payFree(p.term.kind);
  const form = usePaySave(['date', 'days']);
  const { v, put, dirty } = useValues(
    { date: options.today as string, days: numberText(Math.max(0, p.vacation?.left ?? 0)) },
    form.setErrors,
  );
  const ok = async () => {
    const days = noVacation ? 0 : parseNumber(v.days || '0');
    if (
      !noErrors(
        {
          date: !v.date && t('pay.w.need_date'),
          days: days === null && t('pay.w.need_days'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'post',
      `/people/${p.id}/dismissal`,
      { date: v.date, days, seen: p.stamp },
      { text: t('pay.w.dismissed'), icon: 'user' },
    );
    if (!res.ok) return;
    onClose();
    // Вход закрывают и дела передают в «Сотрудниках»: там же, где и раньше.
    if (p.login && p.active && !p.owner && options.can.staff)
      win.open({
        w: 'ask',
        title: t('pay.w.hand_over'),
        text: t('pay.w.hand_over_text', { name: p.name }),
        ok: t('pay.w.hand_over_ok'),
        cancel: t('pay.w.later'),
        run: () => window.location.assign('/app/staff'),
      });
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={t('pay.w.dismiss')}
      sub={p.name}
      ok={t('pay.w.dismiss')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <TextField
          id={id}
          name="date"
          type="date"
          required
          label={t('pay.w.last_day')}
          value={v.date}
          error={form.errors.date}
          onChange={(date) => put({ date })}
        />
        {noVacation ? null : (
          <TextField
            id={id}
            name="days"
            numeric
            label={t('pay.w.comp_days')}
            hint={t('pay.w.comp_hint')}
            value={v.days}
            error={form.errors.days}
            onChange={(days) => put({ days })}
          />
        )}
      </FormGrid>
      <Note>{t('pay.w.dismiss_note')}</Note>
    </PayForm>
  );
}

function WorkerForm({ open, onClose, p }: WindowProps & { p?: PayPersonView }) {
  const t = useT();
  const id = useId();
  const win = usePayWin();
  const form = usePaySave(['name', 'requisites']);
  const { v, put, dirty } = useValues(
    { name: p?.name ?? '', requisites: p?.requisites ?? '' },
    form.setErrors,
  );
  const ok = async () => {
    const name = v.name.trim().replace(/\s+/g, ' ');
    if (!noErrors({ name: name.split(' ').length < 2 && t('pay.w.need_name') }, form.setErrors))
      return;
    const json = { name, requisites: v.requisites.trim() };
    const done = { text: t('pay.w.worker_saved'), icon: 'user' as const };
    const res = p
      ? await form.save('put', `/workers/${p.id}`, { ...json, version: p.version }, done)
      : await form.save('post', '/workers', json, done);
    if (!res.ok) return;
    onClose();
    if (!p) win.open({ w: 'terms', id: PayCreated.parse(res.data).id });
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={p ? t('add.ma.worker') : t('pay.w.worker_new')}
      sub={t('pay.w.worker_sub')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <TextField
          id={id}
          name="name"
          full
          required
          label={t('pay.w.fio')}
          maxLength={200}
          value={v.name}
          error={form.errors.name}
          onChange={(name) => put({ name })}
        />
        <TextField
          id={id}
          name="requisites"
          full
          label={t('pay.w.rq')}
          value={v.requisites}
          error={form.errors.requisites}
          onChange={(requisites) => put({ requisites })}
        />
      </FormGrid>
    </PayForm>
  );
}

export function NewWorkerWindow(props: WindowProps) {
  return <WorkerForm {...props} />;
}

export function PayDayWindow(props: WindowProps) {
  const t = useT();
  return (
    <WithOptions {...props} title={t('pay.w.pay_day')}>
      {(o) => <PayDayForm {...props} payDay={o.payDay} />}
    </WithOptions>
  );
}

function PayDayForm({ open, onClose, payDay }: WindowProps & { payDay: number }) {
  const t = useT();
  const id = useId();
  const form = usePaySave(['payDay']);
  const { v, put, dirty } = useValues({ payDay: String(payDay) }, form.setErrors);
  const ok = async () => {
    const n = Number(v.payDay);
    if (
      !noErrors(
        { payDay: !(Number.isInteger(n) && n >= 1 && n <= 31) && t('pay.w.day_range') },
        form.setErrors,
      )
    )
      return;
    const res = await form.save('put', '/pay-day', { payDay: n }, { text: t('pay.w.saved') });
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="narrow"
      title={t('pay.w.pay_day')}
      sub={t('pay.w.pay_day_sub')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <TextField
        id={id}
        name="payDay"
        numeric
        required
        label={t('pay.w.pay_day_field')}
        hint={t('pay.w.day_range')}
        value={v.payDay}
        error={form.errors.payDay}
        onChange={(x) => put({ payDay: x })}
      />
    </PayForm>
  );
}
