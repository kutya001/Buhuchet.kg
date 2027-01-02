'use client';

import {
  bishkekDate,
  bishkekTime,
  firmMoveTextKey,
  FIRM_MOVE_KINDS,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  pluralForm,
  type FirmMoveKind,
  type UiTextKey,
} from '@buhuchet/domain';
import { isRecordChanged, type FirmHistoryItem, type FirmOp } from '@buhuchet/shared';
import {
  Field,
  FormFooter,
  Icon,
  inputClass,
  Modal,
  Note,
  useToast,
  type IconName,
  type TimelineItem,
} from '@buhuchet/ui';
import { useState, type ReactNode } from 'react';
import { ApiFailure } from '../../api-client';
import { fileHistoryText } from '../../files/file-history';
import { useErrorText, useT } from '../../l10n/provider';
import type { ApiErrorLike, Translate } from '../../l10n/translate';
import { KindDot, type MoneyDir } from '../icons';

/* Общие части окон денег фирмы: форма, выбор счёта, сумма, строка операции, история (прототип v229 maForm). */

export const todayBishkek = () => bishkekDate(new Date());

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

/** Отказ сервера: к полю, если он про него, иначе всплывающим сообщением. */
export function useFirmFail<K extends string>(
  fields: Readonly<Record<string, K>>,
  setErrors: (e: FieldErrors<K>) => void,
) {
  const toast = useToast();
  const errorText = useErrorText();
  return (error: ApiErrorLike & { details?: unknown }) => {
    const message = errorText(error);
    const named = (error.details as { field?: string } | undefined)?.field;
    const field = fields[error.code] ?? (named ? fields[named] : undefined);
    if (field) return setErrors({ [field]: message } as FieldErrors<K>);
    toast(message, { bad: true, icon: isRecordChanged(error) ? 'refresh' : 'alert' });
  };
}

/** Окно-форма модуля: «Отмена» и кнопка действия внизу. */
export function FirmFormModal({
  title,
  sub,
  size = 'mid',
  open,
  onClose,
  ok,
  busy,
  onOk,
  dirty,
  danger,
  children,
}: {
  title: string;
  sub?: ReactNode;
  size?: 'narrow' | 'mid' | 'wide';
  open: boolean;
  onClose: () => void;
  ok: string;
  busy: boolean;
  onOk: () => unknown;
  dirty?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size={size}
      title={title}
      sub={sub}
      dirty={dirty}
      footer={
        <FormFooter
          cancel={t('ma.cancel')}
          okAttr="data-ma-ok"
          label={ok}
          busy={busy}
          danger={danger}
          onClose={onClose}
          onOk={onOk}
        />
      }
    >
      <div data-ma-form="" className="flex min-w-0 flex-col gap-3.5">
        {children}
      </div>
    </Modal>
  );
}

/** Данные окна ещё грузятся или не пришли. */
export function WindowState({ error }: { error: unknown }) {
  const t = useT();
  const errorText = useErrorText();
  if (!error) return <div aria-busy="true" data-screen-loading="" className="min-h-24" />;
  return (
    <Note tone="bad">
      {error instanceof ApiFailure ? errorText(error.error) : t('ma.load_error')}
    </Note>
  );
}

/** Поле текста или суммы. */
export function TextField({
  id,
  name,
  label,
  value,
  onChange,
  required,
  hint,
  error,
  full,
  type = 'text',
  money,
  max,
  maxLength,
  placeholder,
  disabled,
}: {
  id: string;
  /** Имя поля для тестов: `data-ma-field`. */
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  full?: boolean;
  type?: 'text' | 'date' | 'tel';
  money?: boolean;
  max?: string;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <Field
      id={`${id}-${name}`}
      label={label}
      required={required}
      hint={hint}
      error={error}
      full={full}
    >
      {(control) => (
        <input
          {...control}
          type={type}
          data-ma-field={name}
          inputMode={money ? 'decimal' : undefined}
          max={max}
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={disabled}
          className={`${inputClass()}${money ? ' tabular-nums' : ''}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/** Поле выбора из короткого списка. */
export function SelectField({
  id,
  name,
  label,
  value,
  options,
  onChange,
  required,
  hint,
  tip,
  error,
  full,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
  required?: boolean;
  hint?: ReactNode;
  tip?: ReactNode;
  error?: string;
  full?: boolean;
}) {
  return (
    <Field
      id={`${id}-${name}`}
      label={label}
      required={required}
      hint={hint}
      tip={tip}
      error={error}
      full={full}
    >
      {(control) => (
        <select
          {...control}
          data-ma-field={name}
          className={inputClass()}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Строка «подпись — сумма» расчёта (прототип `.ma-t`). */
export function TotalLine({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'bad' | 'ok';
}) {
  return (
    <div
      data-ma-total=""
      className="flex items-baseline justify-between gap-3.5 border-b border-line py-[5px] last:border-b-0"
    >
      <span>{label}</span>
      <b
        className={`whitespace-nowrap tabular-nums ${tone === 'bad' ? 'text-danger' : tone === 'ok' ? 'text-ok' : ''}`}
      >
        {value}
      </b>
    </div>
  );
}

const DOT = {
  green: 'bg-ok-bg text-ok',
  red: 'bg-danger-bg text-danger',
  blue: 'bg-info-bg text-info',
  yellow: 'bg-warn-bg text-warn',
  purple: 'bg-violet-bg text-violet',
  gray: 'bg-sel text-muted',
} as const;
export type DotColor = keyof typeof DOT;

export function Dot({ icon, color }: { icon: IconName; color: DotColor }) {
  return (
    <span
      className={`inline-grid h-[30px] w-[30px] flex-none place-items-center rounded-full ${DOT[color]}`}
    >
      <Icon name={icon} size="sm" />
    </span>
  );
}

/** Цвет значка: пришли, ушли или перевод. */
export const opDir = (x: Pick<FirmOp, 'kind'>): MoneyDir =>
  x.kind === 'tr' ? 0 : x.kind === 'in' ? 1 : -1;
export const OP_ICON = { in: 'dn', out: 'up', tr: 'repeat' } as const;

/** Сумма операции: приход с «+», расход с «−», перевод без знака. */
export const opSumText = (x: Pick<FirmOp, 'kind' | 'sum'>): string =>
  x.kind === 'tr'
    ? formatSom(Math.abs(x.sum))
    : `${x.sum > 0 ? '+' : '−'}${formatSom(Math.abs(x.sum))}`;

export function OpSum({ op }: { op: Pick<FirmOp, 'kind' | 'sum'> }) {
  return (
    <span
      className={`whitespace-nowrap tabular-nums ${op.kind !== 'tr' && op.sum > 0 ? 'text-ok' : ''}`}
    >
      {opSumText(op)}
    </span>
  );
}

/** Строка операции в «Последних операциях», окне счёта и на телефоне (прототип `maOpRow`). */
export function OpLine({ op, onOpen }: { op: FirmOp; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-ma-op={op.id}
      onClick={onOpen}
      className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 border-0 border-b border-line bg-transparent py-2 text-left text-ink last:border-b-0 hover:bg-row-hover focus-visible:bg-row-hover"
    >
      <KindDot icon={op.icon} dir={opDir(op)} />
      <span className="min-w-0 grow">
        <span className="block truncate text-[13.5px] font-semibold max-md:whitespace-normal">
          {op.title}
        </span>
        <span className="block text-[12px] text-muted">
          {formatDateRu(op.date)} · {op.group} · {op.account}
        </span>
      </span>
      <b className="flex-none text-[13.5px]">
        <OpSum op={op} />
      </b>
    </button>
  );
}

/** Кнопка-строка выбора: значок, название, пояснение (прототип `.ma-go`). */
export function GoRow({
  icon,
  color,
  title,
  hint,
  sum,
  onClick,
  attr,
}: {
  icon?: IconName;
  color?: DotColor;
  title: string;
  hint?: string;
  sum?: string;
  onClick: () => void;
  attr: string;
}) {
  return (
    <button
      type="button"
      data-ma-go={attr}
      onClick={onClick}
      className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2.5 border-0 border-b border-line bg-transparent py-2 text-left text-ink last:border-b-0 hover:bg-row-hover focus-visible:bg-row-hover"
    >
      {icon ? <Dot icon={icon} color={color ?? 'gray'} /> : null}
      <span className="min-w-0 grow">
        <b className="block text-[13.5px] font-semibold">{title}</b>
        {hint ? <span className="block text-[12px] text-muted">{hint}</span> : null}
      </span>
      {sum ? <b className="flex-none tabular-nums">{sum}</b> : null}
      {icon ? <Icon name="right" size="sm" className="flex-none text-faint" /> : null}
    </button>
  );
}

/** Состояние окна «Удалить запись?» и «Похоже на повтор» — общее: одно подтверждение за раз. */
export interface Ask {
  title: string;
  text: string;
  ok: string;
  run: () => void;
}
export function useAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  return { ask, show: setAsk, hide: () => setAsk(null) };
}

/* ───────────── История ───────────── */

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);

/** Название поля и его значение словами. */
const FIELD_KEYS: Readonly<Record<string, UiTextKey>> = {
  amount: 'ma.op.col.sum',
  category: 'ma.exp.category',
  month: 'ma.exp.month',
  supplier: 'ma.exp.supplier',
  dueDate: 'ma.exp.due',
  spread: 'ma.exp.spread',
  note: 'ma.f.note',
  paidOn: 'ma.exp.pay_date',
  account: 'ma.f.account',
  toAccount: 'ma.move.to',
  fee: 'ma.move.fee_short',
  date: 'ma.f.date',
  payment: 'ma.exp.paid',
  kind: 'ma.op.col.kind',
  name: 'ma.sup.name',
  inn: 'ma.sup.inn',
  phone: 'ma.sup.phone',
  requisites: 'ma.sup.rq',
  oldDebt: 'ma.exp.old',
};
const isMoveKind = (v: unknown): v is FirmMoveKind =>
  typeof v === 'string' && (FIRM_MOVE_KINDS as readonly string[]).includes(v);

function valueText(t: Translate, field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (field === 'amount' || field === 'payment' || field === 'fee')
    return formatSomWithUnit(num(v));
  if (field === 'month') return monthLabel(str(v).slice(0, 7));
  if (field === 'dueDate' || field === 'paidOn' || field === 'date') return formatDateRu(str(v));
  if (field === 'spread')
    return num(v) > 1
      ? t(`ma.exp.spread_n.${pluralForm(num(v))}`, { n: num(v) })
      : t('ma.exp.spread_no');
  if (field === 'kind' && isMoveKind(v)) return t(firmMoveTextKey(v));
  if (v === true) return t('ma.yes');
  return String(v);
}

/** Запись истории расхода, движения или поставщика одной строкой (прототип `maLog`). */
export function firmHistoryText(t: Translate, h: FirmHistoryItem): string {
  const file = fileHistoryText(t, h);
  if (file) return file;
  const change = (field: string) => h.changes.find((c) => c.field === field);
  if (h.action === 'file_attach')
    return t('report.hist.file_attach', { name: str(change('file')?.to) });
  if (h.action === 'file_delete')
    return t('report.hist.file_delete', { name: str(change('file')?.from) });
  const parts = h.changes.flatMap((c) => {
    const key = FIELD_KEYS[c.field];
    if (!key) return [];
    const to = valueText(t, c.field, c.to);
    return h.action === 'update' && c.from !== undefined
      ? [`${t(key)}: ${valueText(t, c.field, c.from)} → ${to}`]
      : [`${t(key)}: ${h.action === 'delete' ? valueText(t, c.field, c.from) : to}`];
  });
  const what = parts.join('; ');
  if (h.action === 'create') return t('ma.hist.create', { what });
  if (h.action === 'delete')
    return h.reason
      ? t('ma.hist.delete_why', { what, reason: h.reason })
      : t('ma.hist.delete', { what });
  return change('payment') ? t('ma.hist.pay', { what }) : t('ma.hist.update', { what });
}

export function firmHistoryItems(t: Translate, rows: readonly FirmHistoryItem[]): TimelineItem[] {
  return rows.map((h) => {
    const at = new Date(h.at);
    return {
      id: String(h.id),
      date: formatDateRu(bishkekDate(at)),
      time: bishkekTime(at),
      text: firmHistoryText(t, h),
      who: h.actor ?? t('status.system'),
    };
  });
}
