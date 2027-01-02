'use client';

import { diffDays, formatDateRu, pluralForm } from '@buhuchet/domain';
import type { MgmtCalendar, MgmtEntry, MgmtPlanRow } from '@buhuchet/shared';
import { ActionMenu, Box, buttonClass, Icon, iconButtonClass, useToast } from '@buhuchet/ui';
import { useState, type ReactNode } from 'react';
import { callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { Fold } from '../fold';
import { KindDot } from '../icons';
import { BlockEmpty, monthShort, PlanPill, signed, whole } from '../look';
import { mgmtApi } from './data';
import { planDone } from './grids';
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

/**
 * За что и кому (прототип `maPlT`): у расхода впереди статья, у прихода — клиент; у зарплаты и налогов
 * название полное само.
 */
function planTitle(x: MgmtPlanRow): [string, string] {
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  const what = x.note.replace(x.group, '').replace(/^ · /, '');
  if (x.dir === 'in')
    return [
      x.title,
      x.groupKey === 'fee' ? `${x.group} ${what}` : join(x.group === x.title ? '' : x.group, what),
    ];
  const own = x.icon === 'exp:pay' || x.icon === 'exp:paytax' || x.title === x.group;
  return own ? [x.title, what] : [x.group, join(x.title, what)];
}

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
  const done = planDone(x);
  const part = x.fact > 0 && !done && !skipped;
  const [title, sub] = planTitle(x);
  const days = late ? diffDays(today, x.date) : 0;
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
      label={title}
      onOpen={win.canOpen(x.target) ? () => win.open(x.target) : undefined}
    >
      <DateBox date={x.date} late={late} />
      <span className="pointer-events-none relative flex-none">
        <KindDot icon={x.icon} dir={x.dir === 'in' ? 1 : -1} />
      </span>
      <span className={TEXT}>
        <span className={`block ${TITLE} ${done ? '!font-medium text-muted' : ''}`}>{title}</span>
        <span className={`block ${SUB}`}>
          {late ? (
            <span className="text-danger">
              {t(`mar.cal.late_days.${pluralForm(days)}`, { n: days })}
            </span>
          ) : null}
          {late && (part || sub) ? ' · ' : null}
          {part ? (
            <span className="text-ok">
              {t(`mar.cal.part.${x.dir}`, { fact: whole(x.fact), all: whole(x.sum) })}
            </span>
          ) : null}
          {part && sub ? ' · ' : null}
          {sub}
        </span>
      </span>
      {/* Ждёт оплаты, просрочено и частично видно по тексту и сумме: плашка — у остального. */}
      {brief || !(done || skipped) ? null : (
        <span className="pointer-events-none relative flex-none">
          <PlanPill status={x.status} />
        </span>
      )}
      <b
        data-plan-sum=""
        className={`pointer-events-none relative whitespace-nowrap tabular-nums max-md:ml-auto ${done ? '!font-medium text-muted' : x.dir === 'in' ? 'text-ok' : ''}`}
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
          aria-label={`${t('mar.cal.more')}: ${title}`}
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

const sumBy = (rows: readonly MgmtPlanRow[], key: 'sum' | 'left' | 'fact') =>
  rows.reduce((n, x) => n + x[key], 0);
const MAX_FREE = 40;

function PlanBox({
  dir,
  rows,
  empty,
  children,
}: {
  dir: 'in' | 'out';
  rows: readonly MgmtPlanRow[];
  empty: string;
  children: ReactNode;
}) {
  const t = useT();
  const late = rows.filter((x) => x.status === 'overdue').length;
  const sum = t('mar.som', { amount: whole(sumBy(rows, 'left')) });
  return (
    <div data-plan-side={dir} className="min-w-0 [&>section]:h-full">
      <Box
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {t(`mar.cal.must.${dir}`)}
            {late ? (
              <span className="rounded-full bg-danger-btn px-2 text-[11.5px] text-white">
                {t('mar.main.late', { count: late })}
              </span>
            ) : null}
          </span>
        }
        actions={
          rows.length ? (
            <b className="whitespace-nowrap text-ink tabular-nums">
              {rows.some((x) => x.estimated) ? t('mar.approx', { amount: sum }) : sum}
            </b>
          ) : null
        }
      >
        {rows.length ? <div>{children}</div> : <BlockEmpty icon="ok">{empty}</BlockEmpty>}
      </Box>
    </div>
  );
}

const FOLD_TITLE = 'block text-[13.5px] font-semibold';

/**
 * Три части: что надо заплатить, что должны получить, что уже прошло (прототип `maPlList`). Обслуживание
 * больше четырёх контрагентов собрано одной строкой, она раскрывается.
 */
export function PlanList({
  rows,
  free,
  today,
  day,
  win,
  canEdit,
}: {
  rows: readonly MgmtPlanRow[];
  /** Прошло без плана. */
  free: MgmtCalendar['unplanned'];
  today: string;
  day: boolean;
  win: MgmtOpen;
  canEdit: boolean;
}) {
  const t = useT();
  const closed = rows.filter((x) => x.status === 'skipped' || planDone(x));
  const open = rows.filter((x) => !closed.includes(x));
  const out = open.filter((x) => x.dir === 'out');
  const inn = open.filter((x) => x.dir === 'in');
  const fees = inn.filter((x) => x.groupKey === 'fee');
  const rest = inn.filter((x) => x.groupKey !== 'fee');
  const allFees = rows.filter((x) => x.groupKey === 'fee' && x.status !== 'skipped').length;
  const line = (x: MgmtPlanRow) => (
    <PlanRow key={x.id} row={x} today={today} win={win} canEdit={canEdit} />
  );
  const went = (dir: 'in' | 'out') =>
    sumBy(
      closed.filter((x) => x.dir === dir && x.status !== 'skipped'),
      'fact',
    );
  const skipped = closed.filter((x) => x.status === 'skipped').length;
  const when = day ? 'day' : 'month';
  return (
    <>
      <div className="grid grid-cols-2 items-stretch gap-3.5 max-[900px]:grid-cols-[minmax(0,1fr)]">
        <PlanBox dir="out" rows={out} empty={t(`mar.cal.none.out_${when}`)}>
          {out.map(line)}
        </PlanBox>
        <PlanBox dir="in" rows={inn} empty={t(`mar.cal.none.in_${when}`)}>
          {rest.map(line)}
          {fees.length > 4 ? (
            <Fold
              id="cal:fee"
              head={
                <>
                  <KindDot icon="fee" dir={1} />
                  <span className="min-w-0 grow">
                    <span className={FOLD_TITLE}>{t('mar.cal.fees')}</span>
                    <span className={SUB}>
                      {t('mar.cal.fees_left', { count: fees.length, total: allFees })}
                    </span>
                  </span>
                  <b className="whitespace-nowrap text-ok tabular-nums">
                    {signed(sumBy(fees, 'left'), 1)}
                  </b>
                </>
              }
            >
              {fees.map(line)}
            </Fold>
          ) : (
            fees.map(line)
          )}
        </PlanBox>
      </div>
      {closed.length || free.length ? (
        <div data-cal-past="" className="rounded-xl border border-line bg-raised px-4 py-1.5">
          {closed.length ? (
            <Fold
              id="cal:done"
              head={
                <>
                  <span className="grid h-[22px] w-[22px] flex-none place-items-center rounded-md bg-ok-bg text-ok">
                    <Icon name="ok" className="!h-3.5 !w-3.5" />
                  </span>
                  <span className="min-w-0 grow">
                    <span className={FOLD_TITLE}>{t('mar.cal.past')}</span>
                    <span className={`block ${SUB}`}>
                      {[
                        went('out') ? t('mar.cal.past_out', { amount: whole(went('out')) }) : '',
                        went('in') ? t('mar.cal.past_in', { amount: whole(went('in')) }) : '',
                        skipped ? t('mar.cal.past_skipped', { count: skipped }) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || t('mar.cal.past_none')}
                    </span>
                  </span>
                  <b className="tabular-nums">{closed.length}</b>
                </>
              }
            >
              {closed.map(line)}
            </Fold>
          ) : null}
          {free.length ? (
            <Fold
              id="cal:free"
              head={
                <>
                  <span className="grid h-[22px] w-[22px] flex-none place-items-center rounded-md bg-warn-bg text-warn">
                    <Icon name="alert" className="!h-3.5 !w-3.5" />
                  </span>
                  <span className="min-w-0 grow">
                    <span className={FOLD_TITLE}>{t('mar.cal.free_past')}</span>
                    <span className={`block ${SUB}`}>{t('mar.cal.free_sub')}</span>
                  </span>
                  <b className="tabular-nums">{free.length}</b>
                </>
              }
            >
              {free.slice(0, MAX_FREE).map((x) => (
                <EntryRow key={x.id} row={x} win={win} />
              ))}
              {free.length > MAX_FREE ? (
                <p className="m-0 py-2 text-[12px] text-muted">
                  {t('mar.cal.free_more', { count: free.length - MAX_FREE })}
                </p>
              ) : null}
            </Fold>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Прошедшая операция: дата, что за деньги, счёт, сумма со знаком (прототип `maOpRow`). */
export function EntryRow({
  row: x,
  win,
}: {
  row: MgmtEntry & { icon?: string; group?: string };
  win: MgmtOpen;
}) {
  return (
    <RowShell
      data-entry={x.id}
      label={x.title}
      onOpen={win.canOpen(x.target) ? () => win.open(x.target) : undefined}
    >
      {x.icon ? (
        <span className="pointer-events-none relative flex-none">
          <KindDot icon={x.icon} dir={x.sum > 0 ? 1 : -1} />
        </span>
      ) : null}
      <span className={TEXT}>
        <span className={`block ${TITLE}`}>{x.title}</span>
        <span className={`block ${SUB}`}>
          {[x.date ? formatDateRu(x.date) : '', x.group, x.hint].filter(Boolean).join(' · ')}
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
