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
  compact = false,
  children,
}: {
  query: { data: T | undefined; error: unknown; refetch: () => unknown };
  /** На ПК здесь обычно пусто (плашки скрыты): место под загрузку не держим — список не прыгает. */
  compact?: boolean;
  children: (data: T) => ReactNode;
}) {
  const t = useT();
  const errorText = useErrorText();
  if (query.data !== undefined) return children(query.data);
  if (!query.error)
    return (
      <div
        aria-busy="true"
        data-screen-loading=""
        className={compact ? 'max-md:min-h-40' : 'min-h-40'}
      />
    );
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
