'use client';

import {
  bishkekDate,
  bishkekTime,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  parseSom,
  type PayAbsenceKind,
  type YearMonth,
} from '@buhuchet/domain';
import type { PayHistoryItems, PayOptions } from '@buhuchet/shared';
import {
  Field,
  FormFooter,
  Icon,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  Pill,
  useToast,
  type IconName,
  type ModalSize,
  type TimelineItem,
} from '@buhuchet/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { ApiFailure, type ApiResult } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { paySend, usePayRefresh } from './data';

/* Общие части экранов зарплаты: суммы, месяц, форма, строки расчёта (прототип v229 maForm, maTotal, maKp). */

/** «1 250,50». */
export const fmt = (v: number) => (v < 0 ? `−${formatSom(-v)}` : formatSom(v));
/** Целые сомы: плашки и «Обзор». */
export const whole = (v: number) => {
  const n = Math.round(Math.abs(v) / 100) * 100;
  return `${v < 0 && n ? '−' : ''}${formatSom(n, 'auto')}`;
};
/** «1 250,50 сом». */
export const som = (v: number) => (v < 0 ? `−${formatSomWithUnit(-v)}` : formatSomWithUnit(v));
/** Сумма в поле ввода: «80000» или «1250,5». */
export const inputSom = (v: number | null | undefined) =>
  v ? String(v / 100).replace('.', ',') : '';
export const numberText = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');
export const parseNumber = (s: string): number | null => {
  const x = s.replace(/[\s\u00a0]/g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(x) ? Number(x) : null;
};
/** Положительная сумма из поля; пусто, ноль и буквы — null. */
export const parseAmount = (s: string): number | null => {
  const v = parseSom(s);
  return v !== null && v > 0 ? v : null;
};

/** «Январь 2027» и «январь 2027». */
export const monthTitle = (m: YearMonth) => {
  const s = monthLabel(m);
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const monthText = monthLabel;

/* ── Состояние документа, ведомости, табеля ── */

type Tone = 'plain' | 'ok' | 'warn' | 'info' | 'caution' | 'violet';
const STAGE_TONE: Readonly<Record<string, Tone>> = {
  none: 'plain',
  draft: 'warn',
  fixing: 'violet',
  approved: 'info',
  partial: 'caution',
  paid: 'ok',
  open: 'warn',
  closed: 'plain',
  works: 'ok',
  fired: 'plain',
  empty: 'caution',
};
export function StatePill({ code, text, sm }: { code: string; text: string; sm?: boolean }) {
  return (
    <span data-pay-state={code}>
      <Pill tone={STAGE_TONE[code] ?? 'plain'} size={sm ? 'sm' : 'md'}>
        {text}
      </Pill>
    </span>
  );
}
export const MARK_LOOK: Readonly<Record<PayAbsenceKind, string>> = {
  vac: 'bg-info-bg text-info',
  sick: 'bg-warn-bg text-warn',
  free: 'bg-label-bg text-label',
};

/* ── Строки расчёта ── */

/** «Подпись — сумма» (`.ma-t`); `strong` — итоговая строка. */
export function Total({
  label,
  value,
  strong,
  tone,
}: {
  label: ReactNode;
  value: string;
  strong?: boolean;
  tone?: 'ok' | 'bad';
}) {
  return (
    <div
      data-pay-total=""
      className={`flex items-baseline justify-between gap-3.5 ${strong ? 'mt-0.5 border-t border-line-strong pt-2 text-[15px] font-[650]' : 'border-b border-line py-[5px] last:border-b-0'}`}
    >
      <span className="min-w-0">{label}</span>
      <b
        className={`whitespace-nowrap tabular-nums ${tone === 'ok' ? 'text-ok' : tone === 'bad' ? 'text-danger' : ''}`}
      >
        {value}
      </b>
    </div>
  );
}

/** Строка с пояснением и суммой (`.ma-l`), справа — своя кнопка. */
export function Line({
  title,
  hint,
  sum,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  sum?: string;
  children?: ReactNode;
}) {
  return (
    <div
      data-pay-line=""
      className="flex items-start justify-between gap-3.5 border-b border-line py-[7px] last:border-b-0"
    >
      <div className="min-w-0 grow">
        {title}
        {hint ? <div className="text-[12px] leading-[1.4] text-muted">{hint}</div> : null}
      </div>
      {sum ? <b className="whitespace-nowrap tabular-nums">{sum}</b> : null}
      {children}
    </div>
  );
}
export const Faint = ({ children }: { children: ReactNode }) => (
  <span className="text-faint">{children}</span>
);

/** Крупное число с подписью (`.ma-k`); с `onClick` — кнопка. */
export function BigNumber({
  id,
  label,
  value,
  sub,
  onClick,
}: {
  id: string;
  label: string;
  value: string;
  sub: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="text-[13px] text-muted">{label}</span>
      <b className="text-[21px] tabular-nums max-md:text-[18px]">{value}</b>
      <small className="text-[12px] text-muted">{sub}</small>
    </>
  );
  const look =
    'flex min-w-0 flex-col gap-0.5 rounded-lg border border-line bg-raised px-3.5 py-3 text-left text-ink';
  return onClick ? (
    <button
      type="button"
      data-pay-big={id}
      className={`${look} cursor-pointer hover:border-line-strong`}
      onClick={onClick}
    >
      {body}
    </button>
  ) : (
    <div data-pay-big={id} className={look}>
      {body}
    </div>
  );
}
export const BigNumbers = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-4 gap-2.5 max-md:grid-cols-2 max-md:gap-2">{children}</div>
);

/** Пустое место в блоке (`.cal-empty`). */
export function BlockEmpty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 py-3 text-[13px] text-muted">
      <Icon name={icon} />
      <span>{children}</span>
    </div>
  );
}

/** Запись списком (`.li`): точка-значок, две строки, справа — своё. */
export function Row({
  title,
  hint,
  lead,
  onOpen,
  children,
  name,
}: {
  title: ReactNode;
  hint?: ReactNode;
  lead?: ReactNode;
  onOpen?: () => void;
  children?: ReactNode;
  name?: string;
}) {
  const text = (
    <span className="min-w-0 grow text-left">
      <span className="block text-[13.5px] font-semibold [overflow-wrap:anywhere]">{title}</span>
      {hint ? <span className="block text-[12px] text-muted">{hint}</span> : null}
    </span>
  );
  return (
    <div
      data-pay-row={name ?? ''}
      className="flex min-w-0 items-center gap-2.5 border-b border-line py-2 last:border-b-0"
    >
      {lead}
      {onOpen ? (
        <button
          type="button"
          className="flex min-h-9 min-w-0 grow cursor-pointer items-center border-0 bg-transparent p-0 text-ink hover:text-brand-blue"
          onClick={onOpen}
        >
          {text}
        </button>
      ) : (
        text
      )}
      {children}
    </div>
  );
}
export function Dot({ icon, on }: { icon: IconName; on?: boolean }) {
  return (
    <span
      className={`inline-grid h-[30px] w-[30px] flex-none place-items-center rounded-full ${on ? 'bg-ok-bg text-ok' : 'bg-sel text-muted'}`}
    >
      <Icon name={icon} size="sm" />
    </span>
  );
}

/* ── Поля ── */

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
  numeric,
  min,
  max,
  placeholder,
  disabled,
  maxLength = 300,
}: {
  id: string;
  /** Имя поля: `data-pay-field` у тестов и `details.field` в отказе сервера. */
  name: string;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  full?: boolean;
  type?: 'text' | 'date';
  numeric?: boolean;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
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
          data-pay-field={name}
          inputMode={numeric ? 'decimal' : undefined}
          min={min}
          max={max}
          maxLength={type === 'text' ? maxLength : undefined}
          placeholder={placeholder}
          disabled={disabled}
          className={`${inputClass()}${numeric ? ' tabular-nums' : ''}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export type Option = readonly [value: string, label: string];
export function SelectField({
  id,
  name,
  label,
  value,
  options,
  onChange,
  required,
  hint,
  error,
  full,
  disabled,
}: {
  id: string;
  name: string;
  label: ReactNode;
  value: string;
  options: readonly Option[];
  onChange: (v: string) => void;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  full?: boolean;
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
        <select
          {...control}
          data-pay-field={name}
          disabled={disabled}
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

/** Выбор в ряду над таблицей: месяц, год, сотрудник (`.ma-msel`). */
export function RowSelect({
  name,
  label,
  value,
  options,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  options: readonly Option[];
  onChange: (v: string) => void;
}) {
  return (
    <select
      data-pay-select={name}
      aria-label={label}
      className={`${inputClass({ full: false })} min-w-[130px] max-md:flex-[1_1_40%]`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}
export const monthOptions = (months: readonly YearMonth[]): Option[] =>
  months.map((m) => [m, monthTitle(m)]);
/** Месяцы, куда ещё можно записать: документ не утверждён, период не закрыт. */
export const openMonths = (o: PayOptions): YearMonth[] =>
  o.months.filter((m) => m.open && !m.shut).map((m) => m.month);

/* ── Форма и запись ── */

export type Errors = Partial<Record<string, string>>;

/** Запись формы: занятость, ошибки под полями, сообщение об успехе и перечитывание «Учёта». */
export function usePaySave(fields: readonly string[] = []) {
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = usePayRefresh();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const save = async (
    method: 'post' | 'put',
    path: string,
    json: unknown,
    done?: { text?: string; icon?: IconName },
  ): Promise<ApiResult<unknown>> => {
    setBusy(true);
    setErrors({});
    const res = await paySend(method, path, json);
    setBusy(false);
    if (res.ok) {
      refresh();
      if (done?.text) toast(done.text, { icon: done.icon ?? 'check' });
      return res;
    }
    const text = errorText(res.error);
    const field = (res.error.details as { field?: string } | undefined)?.field;
    if (field && fields.includes(field)) setErrors({ [field]: text });
    else toast(text, { bad: true, icon: res.status === 409 ? 'refresh' : 'alert' });
    // Запись изменил другой или месяц закрыли: окно показывает свежие данные.
    if (res.status === 409 || res.status === 404) refresh();
    return res;
  };
  return { busy, errors, setErrors, save };
}

/** Проверка полей перед отправкой: пустые сообщения отброшены, `true` — можно записывать. */
export const noErrors = (
  e: Record<string, string | false | undefined>,
  set: (e: Errors) => void,
) => {
  const bad = Object.fromEntries(
    Object.entries(e).filter((x): x is [string, string] => typeof x[1] === 'string' && !!x[1]),
  );
  set(bad);
  return Object.keys(bad).length === 0;
};

export interface WindowProps {
  open: boolean;
  onClose: () => void;
}

/** Окно-форма: «Отмена» и кнопка действия. */
export function PayForm({
  open,
  onClose,
  title,
  sub,
  size = 'mid',
  ok,
  busy,
  dirty,
  danger,
  onOk,
  children,
}: WindowProps & {
  title: string;
  sub?: ReactNode;
  size?: ModalSize;
  ok?: string;
  busy: boolean;
  dirty?: boolean;
  danger?: boolean;
  onOk: () => unknown;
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
          cancel={t('pay.w.cancel')}
          label={ok ?? t('pay.w.save')}
          okAttr="data-pay-ok"
          busy={busy}
          danger={danger}
          onClose={onClose}
          onOk={onOk}
        />
      }
    >
      <div data-pay-form="" className="flex min-w-0 flex-col gap-3.5">
        {children}
      </div>
    </Modal>
  );
}

/** Данные грузятся или не пришли: место, причина и «Повторить». */
export function Gate<T>({
  query,
  children,
}: {
  query: { data: T | undefined; error: unknown; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  const t = useT();
  const errorText = useErrorText();
  if (query.data !== undefined) return children(query.data);
  if (!query.error) return <div aria-busy="true" data-screen-loading="" className="min-h-32" />;
  return (
    <Note tone="bad" alert>
      {query.error instanceof ApiFailure ? errorText(query.error.error) : t('err.network')}{' '}
      <button type="button" className={linkButtonClass()} onClick={() => void query.refetch()}>
        {t('grid.retry')}
      </button>
    </Note>
  );
}

/** Ключ запроса: повтор той же записи не создаёт вторую. */
export const useRequestKey = () => useState(() => crypto.randomUUID())[0];

/** Одно поле формы: новое значение — и ошибка под ним гаснет. */
export function useValues<T extends object>(initial: T, setErrors: (e: Errors) => void) {
  const [v, set] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const put = useCallback(
    (patch: Partial<T>) => {
      set((x) => ({ ...x, ...patch }));
      setDirty(true);
      setErrors({});
    },
    [setErrors],
  );
  return { v, put, dirty };
}

export const historyItems = (rows: PayHistoryItems['items'], system: string): TimelineItem[] =>
  rows.map((h) => {
    const at = new Date(h.at);
    return {
      id: h.id,
      date: formatDateRu(bishkekDate(at)),
      time: bishkekTime(at),
      text: h.text,
      who: h.who ?? system,
    };
  });
