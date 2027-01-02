'use client';

import { formatDateRu, formatSom, formatSomWithUnit, lastDayOf } from '@buhuchet/domain';
import type { FirmMain } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Hint,
  linkButtonClass,
  Note,
  Plate,
  Segments,
  type IconName,
} from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { presetHref } from '../../lists/preset';
import { useShell } from '../../shell/context';
import { tabHref } from '../../shell/modules';
import { tabSubStore } from '../../shell/tab-sub';
import { MonthBars } from '../bars';
import { mainPlanQuery, MainPlanBars, NearestPayments, useOpenCalendar } from '../cal/main-plan';
import { CloseStep } from '../close/close-step';
import { firmMainQuery } from '../money-data';
import { Dot, GoRow, OpLine, WindowState } from '../ops/parts';
import { ListDialog } from '../ops/pick-windows';
import { useMoneyWindows } from '../ops/windows';
import { SetupNote } from '../setup/setup-note';

/* «Учёт» → «Главное» (доработки 01.01.2027, И1, М1; прототип v229 renderMaMain). */

const ACC_ICON: Record<FirmMain['accounts'][number]['kind'], IconName> = {
  acc: 'landmark',
  phone: 'phone',
  cash: 'wallet',
  owner: 'user',
};
const signed = (v: number) => `${v < 0 ? '−' : '+'}${formatSom(Math.abs(v))}`;

/** Линия остатка счёта за 60 дней. */
function BalanceLine({ line }: { line: readonly number[] }) {
  const n = line.length - 1;
  if (n < 5) return null;
  const max = Math.max(...line);
  const min = Math.min(...line);
  const y = (v: number) => (max === min ? 14 : 26 - ((v - min) / (max - min)) * 24);
  return (
    <svg
      viewBox="0 0 200 28"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="block h-7 w-full"
    >
      <path
        d={line
          .map((v, i) => `${i ? 'L' : 'M'}${((i / n) * 200).toFixed(1)} ${y(v).toFixed(1)}`)
          .join('')}
        fill="none"
        stroke="var(--bu-ma-in)"
        strokeWidth={2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function AccountCard({
  account: a,
  month,
  onOpen,
}: {
  account: FirmMain['accounts'][number];
  month: string;
  onOpen: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      data-ma-acc={a.key}
      onClick={onOpen}
      className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border border-line bg-raised px-3 py-[11px] text-left text-ink transition-colors hover:border-line-strong"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <Dot icon={ACC_ICON[a.kind]} color="blue" />
        <span className="min-w-0 grow">
          <b className="block truncate">{a.name}</b>
          <span className="block truncate text-[12px] text-muted">{a.sub}</span>
        </span>
      </span>
      <span className={`text-[19px] font-[650] tabular-nums ${a.balance < 0 ? 'text-danger' : ''}`}>
        {formatSom(a.balance)}{' '}
        <small className="text-[13px] font-medium text-muted">{t('report.plate.som')}</small>
      </span>
      <BalanceLine line={a.line} />
      <span className="flex flex-wrap gap-2.5 text-[12.5px]">
        <span className="text-ok tabular-nums">+{formatSom(a.in)}</span>
        <span className="text-danger tabular-nums">−{formatSom(a.out)}</span>
        <span className="text-muted">{t('ma.main.for_month', { month })}</span>
      </span>
    </button>
  );
}

export function MgmtMain() {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  const windows = useMoneyWindows();
  const [months, setMonths] = useState<6 | 12>(6);
  const [list, setList] = useState<'money' | 'clients' | null>(null);
  const query = useQuery({ ...firmMainQuery(months), placeholderData: keepPreviousData });
  const plan = useQuery(mainPlanQuery).data;
  const openCalendar = useOpenCalendar();
  // «Все операции» и месяц — всегда все виды: прошлая подвкладка спрятала бы часть.
  const openOps = (href: string) => {
    tabSubStore.set('ma', 'ops', 'all');
    router.push(href);
  };
  const d = query.data;
  if (!d)
    return (
      <div className="flex flex-col gap-3.5">
        <SetupNote />
        <WindowState error={query.error} />
      </div>
    );
  const som = t('report.plate.som');
  const monthName = new Intl.DateTimeFormat('ru', { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${d.today}T00:00:00Z`),
  );
  const long = d.startsOn.slice(0, 7) < monthsAgo(d.today, 5);
  return (
    <div data-ma-main="" className="flex min-w-0 flex-col gap-3.5">
      <SetupNote />
      <span className="text-muted">{t('ma.main.asof', { date: formatDateRu(d.today) })}</span>
      <div className="grid grid-cols-4 gap-3 max-[1100px]:grid-cols-2 max-md:gap-2">
        <Plate
          id="money"
          icon="wallet"
          color="green"
          label={t('ma.main.money')}
          value={formatSom(d.money)}
          unit={som}
          sub={
            d.change ? t('ma.main.money_chg', { amount: signed(d.change) }) : t('ma.main.money_sub')
          }
          onClick={() => setList('money')}
        />
        <Plate
          id="wait"
          icon="dn"
          color="blue"
          label={t('ma.main.wait')}
          value={plan ? formatSom(plan.wait) : '—'}
          unit={plan ? som : undefined}
          sub={t('ma.main.wait_sub')}
          onClick={() => openCalendar({ view: 'pf' })}
        />
        <Plate
          id="must"
          icon="up"
          color={plan?.lateCount ? 'red' : 'yellow'}
          label={t('ma.main.must')}
          value={plan ? formatSom(plan.must) : '—'}
          unit={plan ? som : undefined}
          sub={
            plan?.lateCount ? t('ma.main.must_late', { n: plan.lateCount }) : t('ma.main.must_sub')
          }
          onClick={() => openCalendar({ view: 'm', month: d.today.slice(0, 7) })}
        />
        <Plate
          id="clients"
          icon="landmark"
          color="purple"
          label={t('ma.main.clients')}
          value={formatSom(d.clients.org + d.clients.staff)}
          unit={som}
          sub={t('ma.main.clients_sub')}
          onClick={() => setList('clients')}
        />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(205px,1fr))] gap-2.5 max-md:grid-cols-1">
        {d.accounts.map((a) => (
          <AccountCard
            key={a.key}
            account={a}
            month={monthName}
            onOpen={() => windows.account(a.key)}
          />
        ))}
      </div>
      {d.noAccount.count ? (
        <Note tone="warn">
          <span className="flex flex-wrap items-center gap-2.5" data-ma-noacc="">
            <span className="min-w-0 flex-1">
              {t('ma.main.no_acc', {
                n: d.noAccount.count,
                amount: formatSomWithUnit(d.noAccount.sum),
              })}
            </span>
            {d.canEdit ? (
              <button
                type="button"
                data-ma-noacc-go=""
                className={buttonClass('default', 'sm')}
                onClick={windows.noAccount}
              >
                {t('ma.main.no_acc_ok')}
              </button>
            ) : null}
          </span>
        </Note>
      ) : null}
      <div className="grid grid-cols-2 items-stretch gap-3.5 max-[900px]:grid-cols-1">
        <Box
          title={t('ma.main.bars')}
          actions={
            long ? (
              <Segments
                size="sm"
                label={t('ma.main.bars')}
                value={String(months)}
                onChange={(v) => setMonths(v === '12' ? 12 : 6)}
                options={['6', '12'].map((value) => ({
                  value,
                  label: t('ma.main.bars_n', { n: value }),
                }))}
              />
            ) : undefined
          }
        >
          <div data-main-bars="">
            <MonthBars
              months={d.months.map((m) => m.month)}
              income={d.months.map((m) => m.income)}
              expense={d.months.map((m) => m.expense)}
              legend={{ in: t('ma.main.income'), out: t('ma.main.expense') }}
              onPick={(m) =>
                openOps(
                  presetHref('ma', 'ops', {
                    d: { type: 'date', from: `${m}-01`, to: lastDayOf(m) },
                  }),
                )
              }
            />
          </div>
          <Hint>{t('ma.main.bars_hint')}</Hint>
        </Box>
        <MainPlanBars />
        <NearestPayments />
        <Box
          title={t('ma.main.recent')}
          actions={
            <button
              type="button"
              data-ma-all-ops=""
              className={linkButtonClass()}
              onClick={() => openOps(tabHref('ma', 'ops'))}
            >
              {t('ma.main.recent_all')}
            </button>
          }
        >
          {d.recent.length ? (
            <div data-ma-recent="">
              {d.recent.map((op) => (
                <OpLine key={op.id} op={op} onOpen={() => windows.openOp(op)} />
              ))}
            </div>
          ) : (
            <span className="text-faint">{t('ma.main.recent_none')}</span>
          )}
        </Box>
      </div>
      {access.can('maView') ? <CloseStep /> : null}
      {windows.dialogs}
      <ListDialog
        title={t(list === 'clients' ? 'ma.main.clients' : 'ma.main.money')}
        sub={t(list === 'clients' ? 'ma.main.clients_list' : 'ma.main.money_list')}
        open={!!list}
        onClose={() => setList(null)}
      >
        {list === 'clients' ? (
          <div>
            <div className="flex justify-between border-b border-line py-2">
              <span>{t('ma.main.clients_org')}</span>
              <b className="tabular-nums">{formatSomWithUnit(d.clients.org)}</b>
            </div>
            <div className="flex justify-between py-2">
              <span>{t('ma.main.clients_staff')}</span>
              <b className="tabular-nums">{formatSomWithUnit(d.clients.staff)}</b>
            </div>
          </div>
        ) : (
          <div>
            {d.accounts.map((a) => (
              <GoRow
                key={a.key}
                attr={a.key}
                title={a.name}
                hint={a.sub}
                sum={formatSomWithUnit(a.balance)}
                onClick={() => {
                  setList(null);
                  windows.account(a.key);
                }}
              />
            ))}
          </div>
        )}
      </ListDialog>
    </div>
  );
}

/** Месяц `n` месяцев назад — «больше полугода учёта» включает выбор «12 мес.». */
function monthsAgo(today: string, n: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const k = y * 12 + (m - 1) - n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
}
