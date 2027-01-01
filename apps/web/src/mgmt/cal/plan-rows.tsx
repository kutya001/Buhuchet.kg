'use client';

import type { MgmtEntry, MgmtPlanRow } from '@buhuchet/shared';
import { formatDateRu } from '@buhuchet/domain';
import { ActionMenu, buttonClass, Icon, iconButtonClass, useToast } from '@buhuchet/ui';
import { useState, type ReactNode } from 'react';
import { callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { BlockEmpty, monthShort, PlanPill, signed } from '../look';
import { mgmtApi } from './data';
import type { MgmtOpen } from './windows';

const ROW =
  'flex min-w-0 items-center gap-2.5 border-b border-line px-1 py-2 last:border-b-0 max-md:flex-wrap';
/** Строка открывает запись: кнопка на всю строку под остальными кнопками. */
const COVER =
  'absolute inset-0 cursor-pointer rounded-md border-0 bg-transparent hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-accent';

export function RowShell({
  onOpen,
  label,
  children,
  faded = false,
  ...data
}: {
  onOpen?: () => void;
  label: string;
  children: ReactNode;
  faded?: boolean;
} & { [attr: `data-${string}`]: string | undefined }) {
  return (
    <div className={`relative ${ROW} ${faded ? 'opacity-60' : ''}`} {...data}>
      {onOpen ? (
        <button type="button" className={COVER} aria-label={label} onClick={onOpen} />
      ) : null}
      {children}
    </div>
  );
}

function DateBox({ date, late }: { date: string; late: boolean }) {
  return (
    <span
      className={`pointer-events-none relative grid h-10 w-10 flex-none place-content-center rounded-lg text-center leading-tight ${late ? 'bg-danger-bg text-danger-label' : 'bg-label-bg text-label'}`}
    >
      <b className="text-[14px]">{Number(date.slice(8))}</b>
      <span className="text-[10.5px]">{monthShort(date.slice(0, 7))}</span>
    </span>
  );
}

const TEXT = 'pointer-events-none relative min-w-0 grow max-md:flex-[1_1_calc(100%-64px)]';
const TITLE = 'truncate text-[13.5px] font-semibold max-md:whitespace-normal';
const SUB = 'text-[12.5px] text-muted';

/** «≈ +35 000», «по факту» (прототип `maPlRow`). */
function amountText(t: Translate, x: MgmtPlanRow): string {
  if (!x.sum && !x.fact) return t('mar.by_fact');
  const dir = x.dir === 'in' ? 1 : -1;
  const shown = x.fact ? (x.left ? x.left : x.fact) : x.sum;
  const about = x.estimated && (x.open || !x.recurring);
  return about ? t('mar.approx', { amount: signed(shown, dir) }) : signed(shown, dir);
}

/** Строка плана: срок, кто, за что, состояние, сумма, «Оплачено» и «…» у повторов. */
export function PlanRow({
  row: x,
  today,
  win,
  canEdit,
  brief = false,
}: {
  row: MgmtPlanRow;
  today: string;
  win: MgmtOpen;
  canEdit: boolean;
  /** «Главное»: без состояния и меню (прототип `.ma-sm`). */
  brief?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const late = x.status === 'overdue';
  const skipped = x.status === 'skipped';
  const r = x.recurring;
  const skip = async (back: boolean) => {
    if (!r) return;
    const res = await callApi(() =>
      mgmtApi.recurring[':id'].skip.$post({
        param: { id: r.id },
        json: { key: r.key, back, version: r.version },
      }),
    );
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(t(back ? 'mar.cal.unskipped_toast' : 'mar.cal.skipped_toast'), { icon: 'calendar' });
  };
  return (
    <RowShell
      data-plan-row={x.id}
      data-plan-status={x.status}
      faded={skipped}
      label={x.title}
      onOpen={win.canOpen(x.target) ? () => win.open(x.target) : undefined}
    >
      <DateBox date={x.date} late={late} />
      <span className={TEXT}>
        <span className={`block ${TITLE}`}>{x.title}</span>
        <span className={`block ${SUB}`}>
          {[x.note, x.recurring && x.noAccount && x.open ? t('mar.account.free') : '']
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      {brief ? null : (
        <span className="pointer-events-none relative flex-none">
          <PlanPill status={x.status} />
        </span>
      )}
      <b
        data-plan-sum=""
        className={`pointer-events-none relative whitespace-nowrap tabular-nums max-md:ml-auto ${x.dir === 'in' ? 'text-ok' : ''}`}
      >
        {amountText(t, x)}
      </b>
      {win.canPay(x.pay) ? (
        <button
          type="button"
          data-plan-pay=""
          className={`relative flex-none ${buttonClass(late || x.date === today ? 'cta' : 'default', 'sm')}`}
          onClick={() => win.pay(x)}
        >
          {t(x.dir === 'in' ? 'mar.cal.got_btn' : 'mar.cal.paid_btn')}
        </button>
      ) : null}
      {r && canEdit && !brief && (x.open || skipped) ? (
        <button
          type="button"
          data-plan-more=""
          className={`relative ${iconButtonClass('sm')}`}
          aria-haspopup="menu"
          aria-label={`${t('mar.cal.more')}: ${x.title}`}
          title={t('mar.cal.more')}
          onClick={(e) => setMenu(e.currentTarget)}
        >
          <Icon name="more" size="sm" />
        </button>
      ) : null}
      {menu && r ? (
        <ActionMenu
          place={{ anchor: menu }}
          label={t('mar.cal.more')}
          onClose={() => setMenu(null)}
          items={[
            {
              id: 'edit',
              label: t('mar.cal.edit'),
              icon: 'edit',
              run: () => win.recurring({ id: r.id }),
            },
            skipped
              ? {
                  id: 'back',
                  label: t('mar.cal.unskip'),
                  icon: 'history',
                  run: () => void skip(true),
                }
              : { id: 'skip', label: t('mar.cal.skip'), icon: 'x', run: () => void skip(false) },
          ]}
        />
      ) : null}
    </RowShell>
  );
}

const sumBy = (rows: readonly MgmtPlanRow[], key: 'sum' | 'left') =>
  rows.reduce((n, x) => n + (x.status === 'skipped' ? 0 : x[key]), 0);

function Section({
  title,
  rows,
  children,
}: {
  title: string;
  rows: readonly MgmtPlanRow[];
  children: ReactNode;
}) {
  const t = useT();
  if (!rows.length) return null;
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-2 pt-1 font-semibold">
        <span>{title}</span>
        <b className="ml-auto tabular-nums">
          {t('mar.som', { amount: signedless(sumBy(rows, 'left')) })}
        </b>
        <span className="text-[12px] font-normal text-muted">
          {t('mar.cal.left_of', { amount: signedless(sumBy(rows, 'sum')) })}
        </span>
      </div>
      {children}
    </div>
  );
}
const signedless = (v: number) => signed(v, 1).slice(1);

/**
 * «Оплатить» и «Получить» (прототип `maPlList`): обслуживание больше четырёх контрагентов собрано одной
 * строкой, она раскрывается.
 */
export function PlanList({
  rows,
  today,
  day,
  win,
  canEdit,
}: {
  rows: readonly MgmtPlanRow[];
  today: string;
  day: boolean;
  win: MgmtOpen;
  canEdit: boolean;
}) {
  const t = useT();
  if (!rows.length)
    return (
      <BlockEmpty icon="calendar">
        {t(day ? 'mar.cal.empty_day' : 'mar.cal.empty_month')}
      </BlockEmpty>
    );
  const out = rows.filter((x) => x.dir === 'out');
  const inn = rows.filter((x) => x.dir === 'in');
  const fees = inn.filter((x) => x.groupKey === 'fee');
  const rest = inn.filter((x) => x.groupKey !== 'fee');
  const wait = fees.filter((x) => x.left > 0);
  const line = (x: MgmtPlanRow) => (
    <PlanRow key={x.id} row={x} today={today} win={win} canEdit={canEdit} />
  );
  return (
    <div className="flex flex-col gap-3">
      <Section title={t('mar.cal.pay')} rows={out}>
        {out.map(line)}
      </Section>
      <Section title={t('mar.cal.get')} rows={inn}>
        {rest.map(line)}
        {fees.length > 4 ? (
          <details data-plan-fees="" className="group/fees">
            <summary className="flex cursor-pointer list-none items-center gap-2.5 px-1 py-2.5 [&::-webkit-details-marker]:hidden">
              <span className="grid h-7 w-7 flex-none place-items-center rounded-[7px] bg-info-bg text-info">
                <Icon name="building" size="sm" />
              </span>
              <span className="min-w-0 grow">
                <b className="block text-[13.5px]">{t('mar.cal.fees')}</b>
                <span className={SUB}>
                  {wait.length
                    ? t('mar.cal.fees_wait', { count: wait.length, total: fees.length })
                    : t('mar.cal.fees_done', { total: fees.length })}
                </span>
              </span>
              <b className="whitespace-nowrap text-ok tabular-nums">
                {signed(wait.length ? sumBy(wait, 'left') : sumBy(fees, 'sum'), 1)}
              </b>
              <Icon
                name="down"
                size="sm"
                className="transition-transform group-open/fees:rotate-180"
              />
            </summary>
            {fees.map(line)}
          </details>
        ) : (
          fees.map(line)
        )}
      </Section>
    </div>
  );
}

/** Прошедшая операция: дата, что за деньги, счёт, сумма со знаком (прототип `maOpRow`). */
export function EntryRow({ row: x, win }: { row: MgmtEntry; win: MgmtOpen }) {
  return (
    <RowShell
      data-entry={x.id}
      label={x.title}
      onOpen={win.canOpen(x.target) ? () => win.open(x.target) : undefined}
    >
      <span className={TEXT}>
        <span className={`block ${TITLE}`}>{x.title}</span>
        <span className={`block ${SUB}`}>
          {[x.date ? formatDateRu(x.date) : '', x.hint].filter(Boolean).join(' · ')}
        </span>
      </span>
      <b
        className={`pointer-events-none relative flex-none whitespace-nowrap tabular-nums ${x.sum > 0 ? 'text-ok' : ''}`}
      >
        {signed(x.sum, x.sum < 0 ? -1 : 1)}
      </b>
    </RowShell>
  );
}
