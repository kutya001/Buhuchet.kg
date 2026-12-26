'use client';

import {
  addMonths,
  bishkekDate,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  monthLabelGen,
  monthNameIn,
  neverServed,
  parseSom,
  PAUSE_REASON_MAX,
  TARIFF_PERIODS,
  type TariffPeriod,
} from '@buhuchet/domain';
import {
  ArchiveContractorsResult,
  ContractorServiceSaved,
  ContractorUnarchived,
  type ContractorService,
  type TaxRegime,
  type ToOneoffImpact,
} from '@buhuchet/shared';
import {
  buttonClass,
  Field,
  FormGrid,
  inputClass,
  Modal,
  MonthInput,
  Note,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { ApiErrorLike } from '../l10n/translate';
import { useShell } from '../shell/context';
import { serviceQuery } from './service-data';
import {
  isPastMonth,
  ServiceImpactBox,
  ServiceImpactTable,
  useServiceImpact,
} from './service-impact';
import { servicePeriodsText } from './service-periods-text';

/*
 * Окна обслуживания контрагента (задача 2.12; прототип modules/services.js: pauseDlg, resumeDlg,
 * toRegularDlg): поля месяца — с идущего месяца, отказ сервера по полю — под полем, «Запись изменена
 * другим пользователем» — над окном с «Перечитать» (новая версия, введённое остаётся).
 */

/** Окно действия с обслуживанием: контрагент, обслуживание, открыто ли, после сохранения. */
interface ServiceDialogProps {
  name: string;
  service: ContractorService;
  open: boolean;
  onClose: () => void;
  onDone: (saved: ContractorServiceSaved) => void;
}

type Send = (version: number) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Сохранение окна: ответ — обслуживание и что стало с отчётами (`onDone`, окно закрывается,
 * уведомление); отказ по полю — под полем; устаревшая версия — отметка с «Перечитать».
 */
function useServiceSave({
  service: initial,
  onClose,
  onDone,
}: Pick<ServiceDialogProps, 'service' | 'onClose' | 'onDone'>) {
  const toast = useToast();
  const errorText = useErrorText();
  const t = useT();
  const failText = useFailText();
  const client = useQueryClient();
  const [service, setService] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const save = async (
    send: Send,
    done: ((saved: ContractorServiceSaved) => string) | null,
    icon: 'pause' | 'play' | 'repeat',
    onError?: (error: ApiErrorLike) => void,
  ) => {
    setBusy(true);
    const res = await callApi(() => send(service.version));
    setBusy(false);
    if (res.ok) {
      const saved = ContractorServiceSaved.safeParse(res.data);
      if (!saved.success) return void toast(t('err.unknown'), { bad: true });
      onDone(saved.data);
      onClose();
      if (done) toast(done(saved.data), { icon });
      return;
    }
    if (res.error.code === 'record_changed') return setChanged(true);
    onError?.(res.error);
    const field = (res.error.details as { field?: unknown } | undefined)?.field;
    const message = errorText(res.error);
    if (typeof field === 'string') return setErrors((e) => ({ ...e, [field]: message }));
    toast(message, { bad: true });
  };

  const reload = async () => {
    setReloading(true);
    try {
      setService(await client.fetchQuery({ ...serviceQuery(service.id), staleTime: 0 }));
      setChanged(false);
    } catch (e) {
      toast(failText(e), { bad: true });
    } finally {
      setReloading(false);
    }
  };

  const notice = changed ? (
    <RecordChangedNotice
      message={t('err.record_changed')}
      reloadLabel={t('form.reload')}
      onReload={() => void reload()}
      reloading={reloading}
    />
  ) : null;

  const setError = (field: string, message: string | undefined) =>
    setErrors((e) => ({ ...e, [field]: message }));

  return { service, busy, changed, notice, errors, setError, save };
}

/** Нижняя строка окна: «Отмена» и кнопка действия. */
function Footer({
  onClose,
  label,
  disabled,
  danger = false,
  onOk,
}: {
  onClose: () => void;
  label: string;
  disabled: boolean;
  danger?: boolean;
  onOk: () => void;
}) {
  const t = useT();
  return (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={onClose}>
        {t('btn.cancel')}
      </button>
      <button
        type="button"
        data-service-ok=""
        className={buttonClass(danger ? 'danger' : 'cta')}
        disabled={disabled}
        onClick={onOk}
      >
        {label}
      </button>
    </>
  );
}

/** Поле месяца (`MonthInput`, прототип — поле месяца браузера). */
function MonthField({
  id,
  label,
  required = false,
  hint,
  error,
  value,
  min,
  max,
  onChange,
  data,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error: string | undefined;
  value: string;
  min: string;
  max?: string;
  onChange: (value: string) => void;
  data: string;
}) {
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      {(control) => (
        <MonthInput
          {...control}
          data-service-month={data}
          className={inputClass()}
          min={min}
          max={max}
          value={value}
          onChange={(ym) => onChange(ym)}
        />
      )}
    </Field>
  );
}

/** «Причина»: обязательна, когда выбран прошлый месяц (версия 223, П2). */
function ReasonField({
  id,
  past,
  placeholder,
  error,
  value,
  onChange,
}: {
  id: string;
  past: boolean;
  placeholder: string;
  error: string | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useT();
  return (
    <Field
      id={id}
      label={t('svc.pause.reason')}
      full
      hint={past ? t('svc.past.reason_hint') : undefined}
      error={error}
    >
      {(control) => (
        <input
          {...control}
          data-service-reason=""
          className={inputClass()}
          placeholder={placeholder}
          maxLength={PAUSE_REASON_MAX}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/**
 * Прошлый месяц в окнах обслуживания (версия 223, П2): доступен с правом «Менять журнал тарифов» — от него
 * меняются начисления. `hint` — подсказка поля месяца.
 */
function usePastMonths() {
  const { access } = useShell();
  const t = useT();
  const allowed = access.can('tariff');
  return { allowed, hint: t(allowed ? 'svc.past.hint' : 'svc.past.no_right') };
}

/**
 * «Приостановить обслуживание» (прототип `pauseDlg`): с какого месяца (по умолчанию — следующий; прошлый — не
 * раньше начала обслуживания, с причиной и «Что изменится»), необязательное возобновление (позже паузы) и
 * причина. После — «Приостановлено с …» и сколько отчётов стали «Не требуется».
 */
export function PauseServiceDialog(props: ServiceDialogProps) {
  const { name, open, onClose } = props;
  const t = useT();
  const id = useId();
  const s = useServiceSave(props);
  const pastMonths = usePastMonths();
  const month = s.service.month;
  const start = s.service.periods.at(-1)?.from ?? month;
  const min = pastMonths.allowed && start < month ? start : month;
  const [from, setFrom] = useState(addMonths(month, 1));
  const [resume, setResume] = useState('');
  const [reason, setReason] = useState('');
  const past = isPastMonth(from, month);

  const fromError = !from
    ? t('svc.month_required')
    : past && !pastMonths.allowed
      ? t('svc.past.no_right')
      : from < min
        ? t('svc.past.before_start', { month: monthLabel(min) })
        : undefined;
  const resumeError =
    from && resume && resume <= from ? t('err.service_resume_before_pause') : undefined;
  const impact = useServiceImpact(
    past && !fromError && !resumeError
      ? { kind: 'pause', ids: [s.service.id], from, resume: resume || null }
      : null,
  );

  const submit = () => {
    const reasonError = past && !reason.trim() ? t('svc.past.reason_required') : undefined;
    s.setError('from', fromError);
    s.setError('resume', resumeError);
    s.setError('reason', reasonError);
    if (fromError || resumeError || reasonError) return;
    void s.save(
      (version) =>
        api.api.contractors[':id'].pause.$post({
          param: { id: s.service.id },
          json: { from, resume: resume || null, reason: reason.trim(), version },
        }),
      ({ effect }) =>
        effect.notRequired
          ? t('svc.pause.done_off', { month: monthLabelGen(from), n: effect.notRequired })
          : t('svc.pause.done', { month: monthLabelGen(from) }),
      'pause',
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('svc.pause.title')}
      sub={name}
      dirty={resume !== '' || reason.trim() !== ''}
      footer={
        <Footer
          onClose={onClose}
          label={t('svc.pause.ok')}
          disabled={s.busy || s.changed}
          onOk={submit}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-service-dialog="pause">
        {s.notice}
        <FormGrid>
          <MonthField
            id={`${id}-from`}
            data="from"
            label={t('svc.pause.from')}
            required
            hint={pastMonths.hint}
            error={s.errors.from}
            value={from}
            min={min}
            onChange={(v) => {
              setFrom(v);
              s.setError('from', undefined);
              s.setError('reason', undefined);
            }}
          />
          <MonthField
            id={`${id}-resume`}
            data="resume"
            label={t('svc.pause.resume')}
            hint={t('svc.pause.resume_hint')}
            error={s.errors.resume}
            value={resume}
            min={min}
            onChange={(v) => {
              setResume(v);
              s.setError('resume', undefined);
            }}
          />
          <ReasonField
            id={`${id}-reason`}
            past={past && pastMonths.allowed}
            placeholder={t('svc.pause.reason_ph')}
            error={s.errors.reason}
            value={reason}
            onChange={(v) => {
              setReason(v);
              s.setError('reason', undefined);
            }}
          />
        </FormGrid>
        <ServiceImpactBox {...impact} />
        <Note>{t('svc.pause.note')}</Note>
      </div>
    </Modal>
  );
}

/** Начало паузы контрагента: действующей или запланированной; null — паузы нет. */
export function pauseStart(service: Pick<ContractorService, 'periods' | 'month'>): string | null {
  const last = service.periods.at(-1);
  const planned = !!last && last.to === null && last.from > service.month;
  const before = planned ? service.periods.at(-2) : last;
  return before?.to ? addMonths(before.to, 1) : null;
}

/**
 * Месяцы окна «Возобновить» (прототип `resumeDlg`): `min` — следующий за началом паузы (без права на прошлые
 * месяцы — не раньше идущего), `initial` — запланированный или ближайший возможный.
 */
export function resumeMonths(
  service: Pick<ContractorService, 'periods' | 'month'>,
  pastAllowed: boolean,
): { min: string; initial: string } {
  const last = service.periods.at(-1);
  const pause = pauseStart(service);
  const first = pause ? addMonths(pause, 1) : (last?.from ?? service.month);
  const min = pastAllowed || first > service.month ? first : service.month;
  // Возобновление уже запланировано (и после запланированной приостановки) — его месяц.
  if (last && last.to === null && last.from > service.month) return { min, initial: last.from };
  return { min, initial: min > service.month ? min : service.month };
}

/**
 * «Возобновить обслуживание» и «Изменить возобновление» (прототип `resumeDlg`): с какого месяца — позже начала
 * паузы, прошлый — с причиной и «Что изменится»; тому, кто видит плату, — по какой ставке она начисляется.
 * После — «Обслуживание возобновится с …» и сколько отчётов вернулось в работу.
 */
export function ResumeServiceDialog({
  tariff,
  ...props
}: ServiceDialogProps & {
  /** Текущая ставка, если сотрудник видит плату за обслуживание. */
  tariff: { amount: number; period: TariffPeriod } | null;
}) {
  const { name, open, onClose } = props;
  const t = useT();
  const id = useId();
  const s = useServiceSave(props);
  const pastMonths = usePastMonths();
  const month = s.service.month;
  const pause = pauseStart(s.service);
  const { min } = resumeMonths(s.service, pastMonths.allowed);
  const [initial] = useState(() => resumeMonths(props.service, pastMonths.allowed).initial);
  const [from, setFrom] = useState(initial);
  const [reason, setReason] = useState('');
  const past = isPastMonth(from, month);

  const fromError = !from
    ? t('svc.month_required')
    : pause && from <= pause
      ? t('svc.resume.too_early', {
          month: monthLabelGen(addMonths(pause, 1)),
          pause: monthLabelGen(pause),
        })
      : past && !pastMonths.allowed
        ? t('svc.past.no_right')
        : from < min
          ? t('svc.past.min', { month: monthLabelGen(min) })
          : undefined;
  const impact = useServiceImpact(
    past && !fromError ? { kind: 'resume', ids: [s.service.id], from } : null,
  );

  const submit = () => {
    const reasonError = past && !reason.trim() ? t('svc.past.reason_required') : undefined;
    s.setError('from', fromError);
    s.setError('reason', reasonError);
    if (fromError || reasonError) return;
    void s.save(
      (version) =>
        api.api.contractors[':id'].resume.$post({
          param: { id: s.service.id },
          json: { from, reason: reason.trim(), version },
        }),
      ({ effect }) => {
        const params = { month: monthLabelGen(from), n: effect.restored };
        return from > month
          ? t(effect.restored ? 'svc.resume.done_on' : 'svc.resume.done', params)
          : t(effect.restored ? 'svc.resume.done_past_on' : 'svc.resume.done_past', params);
      },
      'play',
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('svc.resume.title')}
      sub={s.service.periodsText ? `${name} · ${servicePeriodsText(t, s.service)}` : name}
      dirty={from !== initial || reason.trim() !== ''}
      footer={
        <Footer
          onClose={onClose}
          label={t('svc.resume.ok')}
          disabled={s.busy || s.changed}
          onOk={submit}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-service-dialog="resume">
        {s.notice}
        <FormGrid>
          <MonthField
            id={`${id}-from`}
            data="from"
            label={t('svc.resume.from')}
            required
            hint={
              pause
                ? `${t('svc.resume.paused_from', { month: monthLabelGen(pause) })} ${pastMonths.hint}`
                : pastMonths.hint
            }
            error={s.errors.from}
            value={from}
            min={min}
            onChange={(v) => {
              setFrom(v);
              s.setError('from', undefined);
              s.setError('reason', undefined);
            }}
          />
          <ReasonField
            id={`${id}-reason`}
            past={past && pastMonths.allowed}
            placeholder={t('svc.resume.reason_ph')}
            error={s.errors.reason}
            value={reason}
            onChange={(v) => {
              setReason(v);
              s.setError('reason', undefined);
            }}
          />
        </FormGrid>
        <ServiceImpactBox {...impact} />
        <Note>
          {t('svc.resume.note')}
          {tariff
            ? ` ${t('svc.resume.fee_note', {
                sum: formatSom(tariff.amount, 'auto'),
                per: t(tariff.period === 'Y' ? 'svc.per.year' : 'svc.per.month'),
              })}`
            : ''}
        </Note>
      </div>
    </Modal>
  );
}

/** Контрагент окна «В архив»: у разового месяца обслуживания нет. */
export interface ArchiveTarget {
  id: string;
  name: string;
  oneOff: boolean;
  /** Начало обслуживания, если известно (меню карточки): раньше него месяц не выбрать. */
  start?: string;
}

/**
 * «В архив» (прототип `archiveDlg`): «Обслуживание закончилось» — последний месяц обслуживания, не позже
 * идущего; прошлый — с причиной и «Что изменится». У нескольких месяц и причина одни на всех, отправляются все
 * или никто: кого нельзя, видно в сводке.
 */
export function ArchiveDialog({
  targets,
  open,
  onClose,
  onDone,
}: {
  targets: readonly ArchiveTarget[];
  open: boolean;
  onClose: () => void;
  onDone: (result: ArchiveContractorsResult) => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const pastMonths = usePastMonths();
  const month = bishkekDate(new Date()).slice(0, 7);
  const regular = targets.filter((c) => !c.oneOff);
  const many = targets.length > 1;
  const start =
    regular
      .map((c) => c.start ?? '')
      .sort()
      .at(-1) || null;
  const min = !pastMonths.allowed || (start && start > month) ? month : (start ?? '2000-01');
  const [end, setEnd] = useState(month);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ end?: string; reason?: string }>({});
  const [busy, setBusy] = useState(false);
  const past = regular.length > 0 && isPastMonth(end, month);

  const endError = !regular.length
    ? undefined
    : !end
      ? t('svc.month_required')
      : end > month
        ? t('svc.past.future')
        : past && !pastMonths.allowed
          ? t('svc.past.no_right')
          : end < min
            ? t('svc.past.before_start', { month: monthLabel(min) })
            : undefined;
  const impact = useServiceImpact(
    past && !endError ? { kind: 'archive', ids: regular.map((c) => c.id), end } : null,
  );
  const refused = impact.items?.filter((x) => x.refusal) ?? [];

  const submit = async () => {
    const next = {
      end:
        endError ??
        (past && refused.length
          ? t('svc.archive.refused', { names: refused.map((x) => x.name).join(', ') })
          : undefined),
      reason: past && !reason.trim() ? t('svc.past.reason_required') : undefined,
    };
    setErrors(next);
    if (next.end || next.reason) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.contractors.archive.$post({
        json: {
          ids: targets.map((c) => c.id),
          ...(regular.length ? { end } : {}),
          reason: reason.trim(),
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      const field = (res.error.details as { field?: unknown } | undefined)?.field;
      const message = errorText(res.error);
      if (field === 'end' || field === 'reason') return setErrors({ [field]: message });
      return toast(message, { bad: true });
    }
    const done = ArchiveContractorsResult.safeParse(res.data);
    if (!done.success) return toast(t('err.unknown'), { bad: true });
    onClose();
    onDone(done.data);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={
        many
          ? t('svc.archive.title_many', { n: targets.length })
          : t('svc.archive.title_one', { name: targets[0]?.name ?? '' })
      }
      dirty={end !== month || reason.trim() !== ''}
      footer={
        <Footer
          onClose={onClose}
          label={t('svc.archive.ok')}
          danger
          disabled={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-service-dialog="archive">
        {regular.length ? (
          <FormGrid>
            <MonthField
              id={`${id}-end`}
              data="end"
              label={t('svc.archive.end')}
              required
              hint={`${t('svc.archive.end_hint')} ${pastMonths.hint}`}
              error={errors.end}
              value={end}
              min={min}
              max={month}
              onChange={(v) => {
                setEnd(v);
                setErrors({});
              }}
            />
            <ReasonField
              id={`${id}-reason`}
              past={past && pastMonths.allowed}
              placeholder={t('svc.archive.reason_ph')}
              error={errors.reason}
              value={reason}
              onChange={(v) => {
                setReason(v);
                setErrors((e) => ({ ...e, reason: undefined }));
              }}
            />
          </FormGrid>
        ) : null}
        {many ? <ServiceImpactTable {...impact} /> : <ServiceImpactBox {...impact} />}
        <Note>{t('svc.archive.text')}</Note>
      </div>
    </Modal>
  );
}

/**
 * «Вернуть из архива» (прототип `unarchiveCp`): «Обслуживать с месяца» — идущий или прошлый, позже окончания
 * прежнего обслуживания; у разового — только вопрос. Место в пакете проверено до окна и ещё раз сервером.
 */
export function UnarchiveDialog({
  name,
  service,
  open,
  onClose,
  onDone,
  onFail,
}: {
  name: string;
  service: ContractorService;
  open: boolean;
  onClose: () => void;
  onDone: (card: ContractorUnarchived) => void;
  /** Отказ, который показывает своё окно («нет мест»): true — показан. */
  onFail: (error: ApiErrorLike) => boolean;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const pastMonths = usePastMonths();
  const oneOff = service.kind === 'oneoff';
  const month = service.month;
  const last = service.periods.at(-1);
  const after = last?.to ? addMonths(last.to, 1) : (last?.from ?? '2000-01');
  const min = pastMonths.allowed && after < month ? after : month;
  const [from, setFrom] = useState(month);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ from?: string; reason?: string }>({});
  const [busy, setBusy] = useState(false);
  const past = !oneOff && isPastMonth(from, month);

  const fromError = oneOff
    ? undefined
    : !from
      ? t('svc.month_required')
      : from > month
        ? t('svc.past.future')
        : past && !pastMonths.allowed
          ? t('svc.past.no_right')
          : from < min
            ? last?.to
              ? t('svc.past.min_ended', {
                  month: monthLabelGen(min),
                  end: monthNameIn(last.to),
                })
              : t('svc.past.min', { month: monthLabelGen(min) })
            : undefined;
  const impact = useServiceImpact(
    past && !fromError ? { kind: 'unarchive', ids: [service.id], from } : null,
  );

  const submit = async () => {
    const next = {
      from: fromError,
      reason: past && !reason.trim() ? t('svc.past.reason_required') : undefined,
    };
    setErrors(next);
    if (next.from || next.reason) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.contractors[':id'].unarchive.$post({
        param: { id: service.id },
        json: {
          version: service.version,
          ...(oneOff ? {} : { from }),
          reason: reason.trim(),
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      if (onFail(res.error)) return onClose();
      const field = (res.error.details as { field?: unknown } | undefined)?.field;
      const message = errorText(res.error);
      if (field === 'from' || field === 'reason') return setErrors({ [field]: message });
      return toast(message, { bad: true });
    }
    const card = ContractorUnarchived.safeParse(res.data);
    if (!card.success) return toast(t('err.unknown'), { bad: true });
    onClose();
    onDone(card.data);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('svc.unarchive.title')}
      sub={!oneOff && service.periodsText ? `${name} · ${servicePeriodsText(t, service)}` : name}
      dirty={from !== month || reason.trim() !== ''}
      footer={
        <Footer
          onClose={onClose}
          label={t('svc.unarchive.title')}
          disabled={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-service-dialog="unarchive">
        {oneOff ? (
          <p className="m-0">{t('svc.unarchive.oneoff')}</p>
        ) : (
          <>
            <FormGrid>
              <MonthField
                id={`${id}-from`}
                data="from"
                label={t('svc.unarchive.from')}
                required
                hint={pastMonths.hint}
                error={errors.from}
                value={from}
                min={min}
                max={month}
                onChange={(v) => {
                  setFrom(v);
                  setErrors({});
                }}
              />
              <ReasonField
                id={`${id}-reason`}
                past={past && pastMonths.allowed}
                placeholder={t('svc.unarchive.reason_ph')}
                error={errors.reason}
                value={reason}
                onChange={(v) => {
                  setReason(v);
                  setErrors((e) => ({ ...e, reason: undefined }));
                }}
              />
            </FormGrid>
            <ServiceImpactBox {...impact} />
            <Note>{t('svc.unarchive.note')}</Note>
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * «Перевести в постоянное обслуживание» (прототип `toRegularDlg`): начало обслуживания (не раньше
 * идущего месяца), режим налогообложения из действующих и — тому, кто видит плату, — стоимость
 * обслуживания (обязательна, 0 — допустимо). Вопрос о праве на режим по ГКЭД — как в форме
 * контрагента: «Подтверждаю» и сохранить снова. После — выбор отчётов (`onDone`, «Дальше: выбрать
 * отчёты»).
 */
export function ToRegularDialog({
  regimeCode,
  regimes,
  feeVisible,
  canTariff,
  tariff,
  ...props
}: ServiceDialogProps & {
  regimeCode: string | null;
  regimes: readonly Pick<TaxRegime, 'code' | 'name' | 'fullName'>[];
  feeVisible: boolean;
  /** Право «Менять журнал тарифов»: без него прежнюю ставку бывшего постоянного не изменить. */
  canTariff: boolean;
  /** Прежняя ставка бывшего постоянного (доработки 25.12.2026, часть 2, П2): подставляется в поле. */
  tariff: { amount: number; period: TariffPeriod } | null;
}) {
  const { name, open, onClose } = props;
  const t = useT();
  const id = useId();
  const s = useServiceSave(props);
  const month = s.service.month;
  const [from, setFrom] = useState(month);
  const [regime, setRegime] = useState(regimeCode ?? '');
  // Был на постоянном обслуживании: прежние месяцы остаются, ставка подставлена (прототип v222 `toRegularDlg`).
  const wasRegular = !neverServed(s.service);
  const before = wasRegular ? tariff : null;
  const amount0 = before ? formatSom(before.amount, 'auto') : '';
  const [amount, setAmount] = useState(amount0);
  const [period, setPeriod] = useState<TariffPeriod>(before?.period ?? 'M');
  const feeLocked = !!before && !canTariff;
  const [ask, setAsk] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const submit = () => {
    if (!from) return s.setError('from', t('svc.month_required'));
    if (from < month) return s.setError('from', t('err.service_month_in_past'));
    const sum = feeVisible && !feeLocked ? parseSom(amount) : null;
    if (feeVisible && !feeLocked && (sum === null || sum < 0)) {
      return s.setError('tariff', t('err.tariff_required'));
    }
    void s.save(
      (version) =>
        api.api.contractors[':id']['to-regular'].$post({
          param: { id: s.service.id },
          json: {
            from,
            regimeCode: regime || null,
            ...(sum !== null ? { tariff: { amount: sum, period } } : {}),
            ...(confirmed ? { gkedConfirm: true } : {}),
            version,
          },
        }),
      // Уведомления нет: следом открывается выбор отчётов (прототип toRegularDlg).
      null,
      'play',
      // Вопрос о праве на режим приходит отказом по полю режима с текстом вопроса.
      (error) => {
        const question = (error.details as { ask?: unknown } | undefined)?.ask;
        if (error.code === 'gked_confirm_required' && typeof question === 'string') {
          setAsk(question);
        }
      },
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t('svc.regular.title')}
      sub={name}
      dirty={amount !== amount0 || regime !== (regimeCode ?? '')}
      footer={
        <Footer
          onClose={onClose}
          label={t('svc.regular.ok')}
          disabled={s.busy || s.changed}
          onOk={submit}
        />
      }
    >
      {s.notice}
      <FormGrid>
        <MonthField
          id={`${id}-from`}
          data="from"
          label={t('svc.regular.from')}
          required
          error={s.errors.from}
          value={from}
          min={month}
          onChange={(v) => {
            setFrom(v);
            s.setError('from', undefined);
          }}
        />
        <Field id={`${id}-regime`} label={t('svc.regular.regime')} error={s.errors.regimeCode}>
          {(control) => (
            <select
              {...control}
              data-service-regime=""
              className={`${inputClass()} cursor-pointer`}
              value={regime}
              onChange={(e) => {
                setRegime(e.target.value);
                setConfirmed(false);
                setAsk(null);
                s.setError('regimeCode', undefined);
              }}
            >
              <option value="">{t('svc.regular.regime_none')}</option>
              {regimes.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.fullName || r.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {feeVisible ? (
          <Field
            id={`${id}-fee`}
            label={t('svc.regular.fee')}
            required
            hint={before ? t('svc.regular.fee_hint') : undefined}
            error={s.errors.tariff}
          >
            {(control) => (
              <div className="flex gap-2">
                <input
                  {...control}
                  data-service-fee=""
                  disabled={feeLocked}
                  className={`${inputClass()} tabular-nums`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    s.setError('tariff', undefined);
                  }}
                />
                <select
                  aria-label={t('svc.regular.fee')}
                  disabled={feeLocked}
                  className={`${inputClass({ full: false })} w-auto cursor-pointer`}
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as TariffPeriod)}
                >
                  {TARIFF_PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {t(p === 'Y' ? 'svc.per.year' : 'svc.per.month')}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </Field>
        ) : null}
      </FormGrid>
      {ask ? (
        <label className="flex cursor-pointer items-start gap-2 text-[13px]">
          <input
            type="checkbox"
            data-service-gked-confirm=""
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
              s.setError('regimeCode', undefined);
            }}
          />
          <span>
            {ask} — {t('svc.regular.gked_confirm')}
          </span>
        </label>
      ) : null}
      <Note>{t(wasRegular ? 'svc.regular.note_back' : 'svc.regular.note')}</Note>
    </Modal>
  );
}

/**
 * «Перевести в разовые» (доработки 25.12.2026, часть 2, П2; прототип v222 `toOneoffDlg`): со следующего месяца (по
 * умолчанию) или с начала идущего, причина и «Что изменится» — сколько отчётов останется к сдаче, сколько станет
 * «Не требуется», остаётся ли долг. За месяц без прежнего обслуживания с оплатой перевести нельзя.
 */
export function ToOneoffDialog({
  impact,
  ...props
}: ServiceDialogProps & { impact: ToOneoffImpact }) {
  const { name, open, onClose } = props;
  const t = useT();
  const id = useId();
  const s = useServiceSave(props);
  const month = s.service.month;
  const [from, setFrom] = useState(impact.options[0]?.from ?? addMonths(month, 1));
  const [reason, setReason] = useState('');
  const what = impact.options.find((x) => x.from === from);

  const submit = () =>
    void s.save(
      (version) =>
        api.api.contractors[':id']['to-oneoff'].$post({
          param: { id: s.service.id },
          json: { from, reason: reason.trim(), version },
        }),
      ({ effect }) =>
        effect.notRequired
          ? t('svc.oneoff.done_off', { month: monthLabelGen(from), n: effect.notRequired })
          : t('svc.oneoff.done', { month: monthLabelGen(from) }),
      'repeat',
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t('svc.oneoff.title')}
      sub={name}
      dirty={reason.trim() !== ''}
      footer={
        <Footer
          onClose={onClose}
          label={t('svc.oneoff.ok')}
          disabled={s.busy || s.changed || !!what?.blocked}
          onOk={submit}
        />
      }
    >
      {s.notice}
      <FormGrid>
        <Field id={`${id}-from`} label={t('svc.oneoff.from')} required full error={s.errors.from}>
          {(control) => (
            <select
              {...control}
              data-service-month="from"
              className={`${inputClass()} cursor-pointer`}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                s.setError('from', undefined);
              }}
            >
              {impact.options.map((x) => (
                <option key={x.from} value={x.from}>
                  {t(x.from > month ? 'svc.oneoff.from_next' : 'svc.oneoff.from_now', {
                    month: monthLabel(x.from),
                  })}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id={`${id}-reason`} label={t('svc.pause.reason')} full error={s.errors.reason}>
          {(control) => (
            <input
              {...control}
              data-service-reason=""
              className={inputClass()}
              placeholder={t('svc.oneoff.reason_ph')}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </FormGrid>
      <section
        data-service-impact=""
        className="rounded-(--radius-card) border border-line bg-soft p-3"
      >
        <h3 className="mb-1.5 text-[13px] font-bold">
          {t('svc.oneoff.what', { month: monthLabelGen(from) })}
        </h3>
        <ul className="list-disc space-y-1 pl-4 text-[13px]">
          <li>{t('svc.oneoff.what_fee')}</li>
          <li>{t('svc.oneoff.what_left', { n: what?.left ?? 0 })}</li>
          {what?.notRequired ? <li>{t('svc.oneoff.what_off', { n: what.notRequired })}</li> : null}
          <li>
            {impact.debt
              ? t('svc.oneoff.what_debt', { sum: formatSomWithUnit(impact.debt) })
              : t('svc.oneoff.what_past')}
          </li>
        </ul>
      </section>
      {what?.blocked ? (
        <Note tone="warn">
          {t(impact.debt === null ? 'err.service_next_only' : 'err.service_month_paid')}
        </Note>
      ) : (
        <Note>{t('svc.oneoff.note')}</Note>
      )}
    </Modal>
  );
}
