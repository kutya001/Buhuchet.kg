'use client';

import {
  formatDateRu,
  formatMomentRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  monthLabelGen,
  monthNameIn,
} from '@buhuchet/domain';
import type { ContractorFees } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Icon,
  iconButtonClass,
  MiniTable,
  Note,
  Pill,
  pillClass,
  Plate,
  Plates,
  StatusPill,
  Tag,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { FeeTelegramButton, feeTelegramQuery } from '../contractor-page/fee-telegram';
import { FeePaymentWindowDialog } from '../finance/fee-payment-window';
import { FeeRefundDialog } from '../finance/refund-dialog';
import { useReportActions } from '../reports/report-actions';
import { statusPillView } from '../status/status-view';
import {
  FeeMonthMenu,
  FeeOffDialog,
  FeeOffListDialog,
  FeeOwnDialog,
  type FeeMonthAction,
} from './fee-month-dialogs';
import { TariffDialog } from './fee-rate-dialog';
import { contractorFeesQuery, useFeesRefresh } from './fees-data';
import { TariffEditDialog, type TariffRow } from './tariff-edit-dialog';

/*
 * Вкладка «Обслуживание» карточки контрагента (задача 2.21; ТЗ «Контрагенты» → «Плата за
 * обслуживание»; прототип modules/contractor-card.js, `st.tab==='fee'`): плашки «Текущая ставка» и
 * «Долг за обслуживание», кнопки «Новая ставка», «Напомнить в WhatsApp», «Принять оплату за
 * обслуживание», таблицы «Начисления и оплаты», «Оплаты · N» и «Журнал тарифов» (с «Изменить ставку»,
 * прототип v86). Видна при «Плате за
 * обслуживание», с правом «Видеть плату» у постоянного контрагента и у переведённого из постоянных в разовые; данные и права проверяет сервер.
 */

const Hint = ({ children }: { children: ReactNode }) => (
  <span className="block text-[12px] leading-[1.4] text-muted">{children}</span>
);

/** Целые сомы на плашке (прототип `fmtM(…, false)`). */
const whole = (tyiyn: number) => formatSom(Math.round(tyiyn / 100) * 100, 'auto');

/** Плашка «Текущая ставка»: в месяц — «с октября 2026, оплата до 10-го», в год — месяц начисления. */
function tariffSub(t: Translate, f: ContractorFees): string {
  const ct = f.current;
  if (!ct) return '';
  return ct.period === 'Y'
    ? t('fee.plate.tariff_year', { month: monthNameIn(ct.from), day: f.contractor.feeDay })
    : t('fee.plate.tariff_month', { from: monthLabelGen(ct.from), day: f.contractor.feeDay });
}

/**
 * «Начисления и оплаты»: от новых месяцев к старым — месяцы с начислением, оплатой, без обслуживания или со
 * своей суммой (прототип v202: `feeCharge>0||feePaid||feeOffM||feeOwnM`). Оплаты демо-данных за месяцы до
 * первой ставки журнала видны только в «Оплатах». Кнопка «…» месяца — «Без обслуживания в этом месяце» и
 * «Своя сумма за этот месяц» (доработки 10.12.2026, блок 3; прототип `feeMonBtn`, `feeMonMenu`).
 */
const OFF_PILL = `${pillClass('md')} bg-faint-pill-bg text-label shadow-[inset_0_0_0_1px_var(--bu-border)]`;

function MonthsBox({
  t,
  f,
  onMonth,
}: {
  t: Translate;
  f: ContractorFees;
  onMonth: (a: FeeMonthAction) => void;
}) {
  const start = f.contractor.startDate;
  const firstPartial = start.slice(8) !== '01' ? start.slice(0, 7) : null;
  const months = [...f.months]
    .reverse()
    .filter((m) => m.charge > 0 || m.paid > 0 || m.mark !== null);
  const by = (x: { by: string | null; at: string; reason: string }) => ({
    who: x.by ?? '—',
    at: formatMomentRu(new Date(x.at)),
    reason: x.reason || '—',
  });
  return (
    <Box title={t('fee.months.title')}>
      <MiniTable
        label={t('fee.months.title')}
        empty={t('fee.months.empty')}
        columns={[
          { key: 'month', label: t('fee.col.month') },
          { key: 'charge', label: t('fee.col.charged'), numeric: true },
          { key: 'paid', label: t('fee.col.paid'), numeric: true },
          { key: 'status', label: t('fee.col.status') },
          ...(f.monthMenu ? [{ key: 'act', label: '', actions: true }] : []),
        ]}
        rows={months.map((m) => {
          const pill = statusPillView(t, 'payment', m.status);
          const off = m.mark === 'off';
          // Месяц без обслуживания — серым (прототип `tr.fee-off td{color:var(--muted)}`).
          const dim = off ? 'text-muted' : '';
          return {
            key: m.month,
            cells: {
              ...(f.monthMenu ? { act: <FeeMonthMenu f={f} m={m} onPick={onMonth} /> } : {}),
              month: (
                <span
                  className={`inline-flex flex-wrap items-center gap-1.5 ${dim}`}
                  data-fee-month={m.month}
                >
                  {monthLabel(m.month)}
                  {m.month === firstPartial ? (
                    <Tag title={t('fee.months.first_tip')}>
                      {t('fee.months.first', { day: Number(start.slice(8)) })}
                    </Tag>
                  ) : null}
                </span>
              ),
              charge: (
                <span
                  className={`inline-flex flex-wrap items-center gap-1.5 md:justify-end ${dim}`}
                >
                  {formatSom(m.charge)}
                  {m.mark === 'own' && m.markInfo ? (
                    <span data-fee-month-own={m.month}>
                      <Tag
                        tone="info"
                        title={t('fee.months.own_tip', {
                          ...by(m.markInfo),
                          rate: formatSomWithUnit(m.markInfo.rate ?? 0),
                        })}
                      >
                        {t('fee.months.own')}
                      </Tag>
                    </span>
                  ) : null}
                </span>
              ),
              paid: (
                <span
                  className={`inline-flex flex-wrap items-center gap-1.5 md:justify-end ${dim}`}
                >
                  {formatSom(m.got)}
                  {m.fromAdvance < 0 ? (
                    <Tag tone="caution" title={t('fee.months.returned_tip')}>
                      {t('fee.months.returned')}
                    </Tag>
                  ) : m.fromAdvance ? (
                    <Tag
                      title={t('fee.months.from_advance_tip', {
                        amount: formatSomWithUnit(m.fromAdvance),
                      })}
                    >
                      {t('fee.months.from_advance')}
                    </Tag>
                  ) : null}
                </span>
              ),
              // На телефоне ячейка — столбец во всю ширину: обёртка держит плашку по размеру текста.
              // Досчитанное задним числом до своего срока — жёлтым со сроком, не красным (доработки
              // 10.12.2026, блок 2, пункт 6; прототип v202 `L.soon`).
              status: (
                <span className="flex">
                  {off ? (
                    <span
                      data-fee-month-off={m.month}
                      title={m.markInfo ? t('fee.months.off_tip', by(m.markInfo)) : undefined}
                    >
                      {/* Бледная плашка с рамкой — прототип `pill faint` (contractor-card.js). */}
                      <span className={OFF_PILL}>
                        <Icon name="pause" size="sm" />
                        {t('fee.months.off')}
                      </span>
                    </span>
                  ) : m.status !== 'paid' && m.over > 0 ? (
                    <Pill tone="bad" icon="alert">
                      {pill.label}
                    </Pill>
                  ) : m.soon > 0 && m.soonDue ? (
                    <span
                      data-fee-month-soon={m.month}
                      title={t('fee.months.soon_tip', {
                        amount: formatSomWithUnit(m.soon),
                        date: formatDateRu(m.soonDue),
                      })}
                    >
                      <Pill tone="warn" icon="clock">
                        {t('fee.months.soon', {
                          status: pill.label,
                          date: formatDateRu(m.soonDue),
                        })}
                      </Pill>
                    </span>
                  ) : (
                    <StatusPill {...pill} />
                  )}
                </span>
              ),
            },
          };
        })}
      />
    </Box>
  );
}

/**
 * «Оплаты · N»: последние 24, «За месяц» — первый закрытый месяц или «аванс»; строка открывает окно
 * оплаты (задача 2.22; прототип: `data-opw="fee:…"`).
 */
function PaymentsBox({
  t,
  f,
  onOpen,
}: {
  t: Translate;
  f: ContractorFees;
  onOpen: (id: string) => void;
}) {
  const title = t('fee.pays.title', { n: f.paymentsTotal });
  return (
    <Box title={title}>
      {f.payments.length ? (
        <>
          <MiniTable
            label={title}
            empty=""
            onOpen={onOpen}
            columns={[
              { key: 'date', label: t('fee.col.date') },
              { key: 'month', label: t('fee.col.for_month') },
              { key: 'by', label: t('fee.col.by') },
              { key: 'amount', label: t('fee.col.amount'), numeric: true },
            ]}
            rows={f.payments.map((p) => ({
              key: p.id,
              cells: {
                date: formatDateRu(p.date),
                month: (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {p.back ? (
                      <Tag tone="caution">{t('fee.pays.back')}</Tag>
                    ) : p.allocation[0] ? (
                      monthLabel(p.allocation[0].month)
                    ) : (
                      t('fee.pays.advance')
                    )}
                    {p.movedFrom ? (
                      <Tag title={t('fin.move.from', { name: p.movedFrom })}>
                        {t('fin.j.moved_tag')}
                      </Tag>
                    ) : null}
                    {p.fromReceipt ? <Tag>{t('fee.pays.from_receipt')}</Tag> : null}
                    {p.edited ? <Tag tone="warn">{t('fin.j.edited_tag')}</Tag> : null}
                  </span>
                ),
                by: p.author ?? '—',
                amount: `${p.back ? '−' : ''}${formatSom(p.amount)}`,
              },
            }))}
          />
          {f.paymentsTotal > f.payments.length ? (
            <Hint>{t('fee.pays.more', { n: f.payments.length })}</Hint>
          ) : null}
        </>
      ) : (
        <span className="text-faint">{t('fee.pays.empty')}</span>
      )}
    </Box>
  );
}

/**
 * «Журнал тарифов»: от новых к старым. Правленая ставка — с ярлыком «изменена» (кто, когда и почему —
 * в подсказке); «Изменить ставку» — по праву «Менять журнал тарифов» (прототип v86).
 */
function TariffsBox({
  t,
  f,
  onEdit,
}: {
  t: Translate;
  f: ContractorFees;
  onEdit: (tariff: TariffRow) => void;
}) {
  return (
    <Box title={t('fee.tariffs.title')}>
      <ul aria-label={t('fee.tariffs.title')} className="m-0 list-none p-0" data-fee-tariffs="">
        {f.tariffs.map((x) => (
          <li
            key={x.id}
            className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-start gap-2.5 border-b border-line py-[7px] text-[13px] last:border-b-0"
          >
            <span className="text-[12px] text-faint">
              {t('fee.tariffs.from', { month: monthLabelGen(x.from) })}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <b className="tabular-nums">{formatSomWithUnit(x.amount)}</b>{' '}
              {t(x.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month')}
              {x.edited ? (
                <>
                  {' '}
                  <Tag
                    tone="warn"
                    title={t('fee.tariffs.edited_title', {
                      who: x.edited.by ?? '—',
                      at: formatMomentRu(new Date(x.edited.at)),
                      reason: x.edited.reason,
                    })}
                  >
                    {t('fee.tariffs.edited')}
                  </Tag>
                </>
              ) : null}
              <br />
              <span className="text-[12px] text-muted">
                {x.note} · {x.author ?? '—'}, {formatDateRu(x.at)}
              </span>
            </span>
            {f.canEditTariff ? (
              <button
                type="button"
                data-fee-tariff-edit={x.from}
                className={iconButtonClass('sm')}
                title={t('fee.tariffs.edit')}
                aria-label={t('fee.tariffs.edit_label', { month: monthLabelGen(x.from) })}
                onClick={() => onEdit(x)}
              >
                <Icon name="edit" size="sm" />
              </button>
            ) : (
              <span />
            )}
          </li>
        ))}
      </ul>
      <Hint>{t('fee.tariffs.hint')}</Hint>
    </Box>
  );
}

export function ContractorFeesTab({
  contractorId,
  onAccept,
  onRemind,
}: {
  contractorId: string;
  onAccept: () => void;
  onRemind: () => void;
}) {
  const t = useT();
  const query = useQuery(contractorFeesQuery(contractorId));
  // «Напомнить в Telegram» (прототип v110 pgFeeTgBtn): есть ли кнопка — по ответу сервера.
  const telegram = useQuery(feeTelegramQuery(contractorId)).data?.shown ?? false;
  const refresh = useFeesRefresh();
  const [tariff, setTariff] = useState<DialogSlot<null> | null>(null);
  const [tariffEdit, setTariffEdit] = useState<DialogSlot<TariffRow> | null>(null);
  const [payment, setPayment] = useState<DialogSlot<string> | null>(null);
  // Окна месяца (доработки 10.12.2026, блок 3): из меню «…» месяца и «Месяцы без обслуживания».
  const [monthAct, setMonthAct] = useState<DialogSlot<FeeMonthAction> | null>(null);
  const [refund, setRefund] = useState<DialogSlot<null> | null>(null);
  const [offList, setOffList] = useState<DialogSlot<null> | null>(null);
  const reports = useReportActions();
  const f = query.data;
  if (query.isError && !f) return <Note tone="bad">{t('cp.card.load_error')}</Note>;
  // Заглушка: «Показать как» ждёт её, а не пустую вкладку (docs/typical-mistakes.md № 81).
  if (!f) return <div className="min-h-[200px]" aria-busy="true" data-cp-loading="" />;
  const ct = f.current;
  // Долг на плашке — просроченный и досчитанный вместе; красный — только просроченный (прототип v202).
  const soonDue = f.months
    .map((m) => m.soonDue)
    .filter((d): d is string => !!d)
    .sort()[0];
  const soonText =
    f.soon && soonDue ? { amount: whole(f.soon), date: formatDateRu(soonDue) } : null;
  const debtSub = soonText
    ? f.debt
      ? t('fee.plate.soon_more', { text: t('fee.plate.debt_late'), ...soonText })
      : t('fee.plate.soon', soonText)
    : t(f.debt ? 'fee.plate.debt_late' : 'fee.plate.debt_none');
  const iconsOnPhone =
    f.canAccept ||
    [f.canTariff, f.canOff, f.canRemind, f.canRefund, telegram].filter(Boolean).length > 1;
  const label = iconsOnPhone ? 'max-md:hidden' : undefined;
  return (
    <div data-fee-tab="" className="flex min-w-0 flex-col gap-3.5">
      <Plates static>
        <Plate
          id="tar"
          icon="coins"
          color="blue"
          label={t('fee.plate.tariff')}
          value={ct ? whole(ct.amount) : '—'}
          unit={t(ct?.period === 'Y' ? 'fee.plate.unit_year' : 'fee.plate.unit_month')}
          sub={tariffSub(t, f)}
        />
        <Plate
          id="debt"
          icon={f.soon && !f.debt ? 'clock' : 'alert'}
          color={f.debt ? 'red' : f.soon ? 'yellow' : 'green'}
          label={t('fee.plate.debt')}
          value={whole(f.debt + f.soon)}
          unit={t('fee.plate.unit')}
          sub={
            f.advance
              ? t('fee.plate.with_advance', { text: debtSub, amount: whole(f.advance) })
              : debtSub
          }
        />
      </Plates>
      {f.contractor.oneOffSince ? (
        <Note>{t('fee.oneoff_note', { month: monthLabelGen(f.contractor.oneOffSince) })}</Note>
      ) : null}
      {/*
        Прототип `.row.acts` (`mActsFit`): на телефоне одна строка; если кнопки с подписями не помещаются
        (есть главная «Принять оплату…» или обе другие), у кнопок кроме главной — только значок.
      */}
      {f.canRefund || f.canTariff || f.canOff || f.canRemind || f.canAccept || telegram ? (
        <div className="flex flex-wrap items-center justify-end gap-2 max-md:flex-nowrap max-md:[&>button]:min-h-10">
          {f.canTariff ? (
            <button
              type="button"
              data-fee-tariff=""
              className={`${buttonClass('default', 'sm')} ${iconsOnPhone ? 'max-md:px-2.5' : ''}`}
              title={t('fee.btn.tariff')}
              aria-label={t('fee.btn.tariff')}
              onClick={() => setTariff(openSlot(null))}
            >
              <Icon name="plus" size="sm" />
              <span className={label}>{t('fee.btn.tariff')}</span>
            </button>
          ) : null}
          {f.canOff ? (
            <button
              type="button"
              data-fee-off-list=""
              className={`${buttonClass('default', 'sm')} ${iconsOnPhone ? 'max-md:px-2.5' : ''}`}
              title={t('fee.btn.off_list')}
              aria-label={t('fee.btn.off_list')}
              onClick={() => setOffList(openSlot(null))}
            >
              <Icon name="pause" size="sm" />
              <span className={label}>{t('fee.btn.off_list')}</span>
            </button>
          ) : null}
          {f.canRemind ? (
            <button
              type="button"
              data-fee-remind=""
              className={`${buttonClass('default', 'sm')} ${iconsOnPhone ? 'max-md:px-2.5' : ''}`}
              title={t('fee.btn.remind')}
              aria-label={t('fee.btn.remind')}
              onClick={onRemind}
            >
              <Icon name="chat" size="sm" />
              <span className={label}>{t('fee.btn.remind')}</span>
            </button>
          ) : null}
          {f.canRefund ? (
            <button
              type="button"
              data-cp-feeback=""
              className={`${buttonClass('default', 'sm')} ${iconsOnPhone ? 'max-md:px-2.5' : ''}`}
              title={t('fin.back.fee')}
              aria-label={t('fin.back.fee')}
              onClick={() => setRefund(openSlot(null))}
            >
              <Icon name="refresh" size="sm" />
              <span className={label}>{t('fin.back.fee')}</span>
            </button>
          ) : null}
          <FeeTelegramButton contractorId={contractorId} iconOnPhone={iconsOnPhone} />
          {f.canAccept ? (
            <button
              type="button"
              data-fee-accept=""
              className={buttonClass('cta', 'sm')}
              onClick={onAccept}
            >
              <Icon name="wallet" size="sm" />
              {t('fee.btn.accept')}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3.5 max-[900px]:grid-cols-1">
        <MonthsBox t={t} f={f} onMonth={(a) => setMonthAct(openSlot(a))} />
        <PaymentsBox t={t} f={f} onOpen={(id) => setPayment(openSlot(id))} />
        <TariffsBox t={t} f={f} onEdit={(x) => setTariffEdit(openSlot(x))} />
      </div>
      {refund ? (
        <FeeRefundDialog
          key={`refund-${refund.n}`}
          contractorId={contractorId}
          open={refund.open}
          onClose={() => setRefund(closeSlot)}
        />
      ) : null}
      {tariff ? (
        <TariffDialog
          key={`tariff-${tariff.n}`}
          fees={f}
          open={tariff.open}
          onClose={() => setTariff(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      {tariffEdit ? (
        <TariffEditDialog
          key={`tariff-edit-${tariffEdit.n}`}
          fees={f}
          tariff={tariffEdit.data}
          open={tariffEdit.open}
          onClose={() => setTariffEdit(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      {monthAct?.data.kind === 'off' ? (
        <FeeOffDialog
          key={`off-${monthAct.n}`}
          fees={f}
          month={monthAct.data.month}
          on={monthAct.data.on}
          open={monthAct.open}
          onClose={() => setMonthAct(closeSlot)}
        />
      ) : null}
      {monthAct?.data.kind === 'own' ? (
        <FeeOwnDialog
          key={`own-${monthAct.n}`}
          fees={f}
          month={monthAct.data.month}
          rate={monthAct.data.rate}
          open={monthAct.open}
          onClose={() => setMonthAct(closeSlot)}
        />
      ) : null}
      {offList ? (
        <FeeOffListDialog
          key={`offs-${offList.n}`}
          fees={f}
          open={offList.open}
          onClose={() => setOffList(closeSlot)}
        />
      ) : null}
      {payment ? (
        <FeePaymentWindowDialog
          key={`pay-${payment.n}`}
          id={payment.data}
          open={payment.open}
          onClose={() => setPayment(closeSlot)}
          onOpenReport={(id) => reports.openCard({ id })}
        />
      ) : null}
      {reports.dialogs}
    </div>
  );
}
