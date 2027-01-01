'use client';

import {
  formatDateRu,
  formatSom,
  monthLabel,
  type UiTextKey,
  type YearMonth,
} from '@buhuchet/domain';
import type { MgmtExtras, MgmtPlanRow } from '@buhuchet/shared';
import { Icon, iconButtonClass, Note, Pill, type GridColumn, type IconName } from '@buhuchet/ui';
import type { ReactNode } from 'react';
import { ApiFailure } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';

/** Общий вид календаря, долгов и отчётов «Учёта» (прототип v229 css/mgmt.css). */

/** Целые сомы: плитки, итоги и отчёты (прототип `fmtM(n, false)`); точные суммы — в таблицах и списках. */
export const whole = (v: number) => {
  const n = Math.round(Math.abs(v) / 100) * 100;
  return `${v < 0 && n ? '−' : ''}${formatSom(n, 'auto')}`;
};
/** «+35 000» и «−35 000» (прототип `maSg`). */
export const signed = (v: number, dir: 1 | -1) =>
  v ? `${dir > 0 ? '+' : '−'}${whole(Math.abs(v))}` : '0';
/** Деньги в таблице: «1 250,50». */
export const money = (v: number) => (v < 0 ? `−${formatSom(-v)}` : formatSom(v));
/** «−1 250,50» или «1 250,50». */
export const som = (v: number) => (v < 0 ? `−${formatSom(-v, 'auto')}` : formatSom(v, 'auto'));

/** Узкие места: «35 т», «1,2 млн» (прототип `maK`). */
export function shortSom(t: Translate, tyiyn: number): string {
  const n = Math.abs(tyiyn) / 100;
  if (n >= 1e6)
    return t('mar.short.mln', { n: String(Math.round(n / 1e5) / 10).replace('.', ',') });
  if (n >= 1e4) return t('mar.short.k', { n: Math.round(n / 1e3) });
  return formatSom(Math.round(n) * 100, 'auto');
}

/** «Январь 2027». */
export const monthTitle = (m: YearMonth) => {
  const s = monthLabel(m);
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** «Январь» и «янв». */
export const monthName = (m: YearMonth) => monthTitle(m).split(' ')[0]!;
export const monthShort = (m: YearMonth) => monthLabel(m).slice(0, 3);

/** Приход и расход на полосах и столбиках: в тёмной теме — светлее (прототип `--ma-in`, `--ma-out`). */
export const BAR_IN = 'bg-[#1a6fa8] [[data-theme=dark]_&]:bg-[#3d9fd6]';
export const BAR_OUT = 'bg-[#b5541c] [[data-theme=dark]_&]:bg-[#d27a35]';

const PLAN_LOOK = {
  skipped: ['plain', 'ban'],
  received: ['ok', 'ok'],
  paid: ['ok', 'ok'],
  partial: ['warn', 'half'],
  overdue: ['bad', 'alert'],
  wait: ['plain', 'clock'],
  to_pay: ['info', 'clock'],
} as const satisfies Record<
  MgmtPlanRow['status'],
  readonly ['plain' | 'ok' | 'warn' | 'bad' | 'info', IconName]
>;
export function PlanPill({ status }: { status: MgmtPlanRow['status'] }) {
  const t = useT();
  const [tone, icon] = PLAN_LOOK[status];
  return (
    <Pill tone={tone} icon={icon} size="sm">
      {t(`mar.st.${status}`)}
    </Pill>
  );
}

/** Пустое место в блоке: значок и строка (прототип `.cal-empty`). */
export function BlockEmpty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 py-3 text-[13px] text-muted">
      <Icon name={icon} />
      <span>{children}</span>
    </div>
  );
}

/** Запрос экрана: пока грузится — место, отказ — причина с «Повторить». */
export function QueryGate<T>({
  query,
  children,
}: {
  query: { data: T | undefined; error: unknown; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  const t = useT();
  const errorText = useErrorText();
  if (query.data !== undefined) return children(query.data);
  if (!query.error) return <div aria-busy="true" data-screen-loading="" className="min-h-40" />;
  return (
    <Note tone="bad" alert>
      {query.error instanceof ApiFailure ? errorText(query.error.error) : t('err.network')}{' '}
      <button
        type="button"
        className="cursor-pointer border-0 bg-transparent p-0 underline"
        onClick={() => void query.refetch()}
      >
        {t('grid.retry')}
      </button>
    </Note>
  );
}

/** «‹ Январь 2027 ›» и «Сегодня». */
export function StepNav({
  title,
  prevOff,
  onStep,
  labels,
}: {
  title: string;
  prevOff: boolean;
  onStep: (n: 1 | -1) => void;
  labels: { prev: string; next: string };
}) {
  return (
    <span className="inline-flex items-center gap-2 max-md:w-full max-md:justify-between">
      <button
        type="button"
        data-step="-1"
        className={iconButtonClass('sm')}
        disabled={prevOff}
        aria-label={labels.prev}
        title={labels.prev}
        onClick={() => onStep(-1)}
      >
        <Icon name="left" size="sm" className={prevOff ? 'opacity-40' : undefined} />
      </button>
      <b data-step-title="" className="min-w-[112px] text-center text-[14px]">
        {title}
      </b>
      <button
        type="button"
        data-step="1"
        className={iconButtonClass('sm')}
        aria-label={labels.next}
        title={labels.next}
        onClick={() => onStep(1)}
      >
        <Icon name="right" size="sm" />
      </button>
    </span>
  );
}

/** Карточка с числом вверху вкладки (прототип `maPl4`): подпись, сумма, пояснение под ней. */
export function SumCard({
  id,
  icon,
  tone,
  label,
  value,
  sub,
  on,
  onClick,
}: {
  id: string;
  icon: IconName;
  tone: 'ok' | 'bad' | 'warn' | 'info' | 'violet' | 'plain';
  label: string;
  value: number;
  sub: string;
  on?: boolean;
  onClick?: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      data-sum-card={id}
      disabled={!onClick}
      aria-pressed={on}
      className={`flex min-w-0 flex-col items-start gap-[7px] rounded-xl border bg-raised px-3.5 pt-3 pb-[13px] text-left text-ink enabled:cursor-pointer enabled:hover:border-line-strong max-md:gap-1 max-md:px-3 max-md:py-2.5 ${on ? 'border-accent shadow-[inset_0_0_0_1px_var(--bu-accent)]' : 'border-line'}`}
      onClick={onClick}
    >
      <span className="flex items-center gap-2 text-[12.5px] font-semibold text-muted max-md:text-[12px] max-md:leading-[1.25]">
        <span
          className={`grid h-6 w-6 flex-none place-items-center rounded-[7px] max-md:hidden ${CARD_TONES[tone]}`}
        >
          <Icon name={icon} size="sm" />
        </span>
        {label}
      </span>
      <b
        data-sum-value=""
        className="text-[23px] leading-[1.05] font-[720] tracking-[-0.025em] whitespace-nowrap tabular-nums max-md:text-[18px]"
      >
        {whole(value)}{' '}
        <small className="text-[13px] font-medium tracking-normal text-muted">
          {t('mar.unit')}
        </small>
      </b>
      <span className="text-[12px] leading-[1.35] text-muted">{sub}</span>
    </button>
  );
}
const CARD_TONES = {
  ok: 'bg-ok-bg text-ok',
  bad: 'bg-danger-bg text-danger-label',
  warn: 'bg-warn-bg text-warn-label',
  info: 'bg-info-bg text-info',
  violet: 'bg-violet-bg text-violet',
  plain: 'bg-label-bg text-label',
} as const;

/* Дополнительные столбцы (О7): сначала скрыты; каких нет в ответе — право на них не дано. */

const EXTRA: Readonly<Record<string, 'enum' | 'date' | 'money'>> = {
  c_resp: 'enum',
  c_form: 'enum',
  c_reg: 'enum',
  c_from: 'date',
  c_last: 'date',
  s_last: 'date',
  s_adv: 'money',
  e_role: 'enum',
  e_kind: 'enum',
};
export const EXTRA_CONTRACTOR = [
  'c_inn',
  'c_ph',
  'c_resp',
  'c_form',
  'c_reg',
  'c_ctr',
  'c_cont',
  'c_from',
  'c_last',
] as const;
export const EXTRA_SUPPLIER = ['s_inn', 's_ph', 's_rq', 's_last', 's_adv'] as const;
export const EXTRA_PERSON = ['e_post', 'e_role', 'e_kind', 'e_ph', 'e_rq'] as const;

/** Столбец из `extra` ответа: текст, число, дата или деньги. */
export function extraColumn<R extends { extra: MgmtExtras }>(
  key: string,
  label: string,
  type: 'text' | 'enum' | 'date' | 'money' | 'int',
  width = 160,
): GridColumn<R> {
  return {
    key,
    label,
    type,
    width,
    text: (r) => {
      const v = r.extra[key];
      if (v === null || v === undefined || v === '') return '';
      if (type === 'date') return formatDateRu(String(v));
      if (type === 'money') return money(Number(v));
      return String(v);
    },
  };
}
export const extraColumns = <R extends { extra: MgmtExtras }>(
  t: Translate,
  keys: readonly string[],
): GridColumn<R>[] =>
  keys.map((k) => extraColumn<R>(k, t(`mac.${k}` as UiTextKey), EXTRA[k] ?? 'text'));
