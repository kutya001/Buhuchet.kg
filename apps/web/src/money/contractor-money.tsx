'use client';

import {
  bishkekDate,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  scopeOf,
  isMineOf,
} from '@buhuchet/domain';
import { MoneySettingsSaved, type Contractor, type ContractorMoney } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  Icon,
  inputClass,
  KeyValues,
  MiniTable,
  Note,
  Plate,
  Plates,
  Pill,
  Tag,
  useToast,
  type IconName,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { contractorFeesQuery } from '../fees/fees-data';
import { TransferDialog, WhyButton, WriteOffDialog } from '../finance/finance-dialogs';
import { useFinanceRefresh } from '../finance/finance-data';
import { OperationWindowDialog } from '../finance/operation-window';
import { InfoTip } from '../kpi/kpi-table';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useReportActions } from '../reports/report-actions';
import { useShell } from '../shell/context';
import { ReceiptDialog } from './tax-dialogs';
import { contractorMoneyQuery, saveMoneySettings, useMoneyRefresh } from './tax-data';

/*
 * Деньги контрагента (задача 2.19; ТЗ «Контрагенты» → вкладка «Деньги», «Баланс по контрагенту»;
 * прототип modules/contractor-card.js — вкладка `money`, блок «Баланс по контрагенту», строки «Файл при
 * поступлении» и «Деньги на налоги переводит» на «Основном»). Всё — при «Учёте оплаты налогов»; данные и
 * область «Финансовые операции» проверяет сервер. «Списать в бонус», «Вернуть остаток», «Перевод» и окно
 * операции — задача 2.20; «Изменить» в окне операции добавит задача 2.22.
 */

const Hint = ({ children }: { children: ReactNode }) => (
  <span className="block text-[12px] leading-[1.4] text-muted">{children}</span>
);

/** Целые сомы на плашке (прототип `fmtM(…, false)`). */
const whole = (tyiyn: number) => formatSom(Math.round(tyiyn / 100) * 100, 'auto');

/**
 * Вкладка «Деньги» видна (прототип openCp `tabs`): «Учёт оплаты налогов», право «Видеть финансовые
 * операции» или «Учёт денег», контрагент в области группы «Финансовые операции».
 */
export function useMoneyTabOn(c: { responsible: { id: string } | null } | null): boolean {
  const { access, editor } = useShell();
  if (!c || !access.feature('taxpay')) return false;
  if (!access.can('finView') && !access.can('money')) return false;
  const all = editor ? scopeOf(editor.subject, 'fin') === 'all' : false;
  return all || (!!editor && isMineOf(editor.subject, c.responsible?.id));
}

/** Сверка (прототип `.verdict`): недостача — красным, достаточно — зелёным, излишек — синим. */
function Verdict({ t, m }: { t: Translate; m: ContractorMoney }) {
  const { state, amount } = m.verdict;
  const look: Record<typeof state, { cls: string; icon: IconName; value: string }> = {
    short: { cls: 'bg-danger-bg text-danger', icon: 'alert', value: formatSom(amount) },
    enough: { cls: 'bg-ok-bg text-ok', icon: 'ok', value: formatSom(0) },
    enough_surplus: { cls: 'bg-ok-bg text-ok', icon: 'ok', value: `+${formatSom(amount)}` },
    surplus: { cls: 'bg-info-bg text-info', icon: 'info', value: `+${formatSom(amount)}` },
  };
  const v = look[state];
  return (
    <div
      data-money-verdict={state}
      className={`flex items-center gap-3 rounded-lg px-3.5 py-3 font-[650] max-md:px-3 max-md:py-2.5 ${v.cls}`}
    >
      <Icon name={v.icon} />
      <span>{t(`money.tab.verdict.${state}`)}</span>
      <span className="ml-auto text-[20px] tabular-nums max-md:text-[17px]">{v.value}</span>
    </div>
  );
}

type PillTone = NonNullable<Parameters<typeof Pill>[0]['tone']>;

/** Вид операции: цвет и знак суммы (прототип OPK, OP_SELF). */
export const OP_LOOK: Record<string, { tone: PillTone; sign: '+' | '−' | '' }> = {
  self: { tone: 'plain', sign: '' },
  in: { tone: 'ok', sign: '+' },
  pay: { tone: 'info', sign: '−' },
  bonus: { tone: 'violet', sign: '−' },
  refund: { tone: 'caution', sign: '−' },
  back: { tone: 'ok', sign: '+' },
  corr: { tone: 'warn', sign: '' },
  xfer: { tone: 'plain', sign: '' },
};

type Operation = ContractorMoney['operations'][number];

/**
 * «Основание» операции (прототип `note`): «За НДС 09.2026», «Аванс», «Оплата контрагентом напрямую · …»;
 * списание и возврат — причина или комментарий; перевод — «Со счёта организации на счёт …» и комментарий;
 * обратная запись — «К поступлению от …: причина»; возврат по уточнённому — «… (версия N)» (задача 2.20).
 */
export function operationBasis(t: Translate, o: Operation): string {
  const list = o.reports.join(', ');
  switch (o.kind) {
    case 'in':
      if (list) return t('money.op.basis_in', { list });
      // Без отчётов, но с частью за обслуживание (прототип inDlg: «За обслуживание»).
      return (o.total ?? 0) > o.amount ? t('money.op.basis_fee') : t('money.op.basis_advance');
    case 'pay':
      return o.self ? t('money.op.basis_self', { report: list }) : list || '—';
    case 'bonus':
    case 'refund':
      return o.note || '—';
    case 'xfer': {
      // Имя без точки в конце: «на счёт Иванова А. Комментарий», а не «…А.. Комментарий».
      const head = t('fin.basis.xfer', { name: o.holder ?? '—' });
      return o.note ? `${head.replace(/\.$/, '')}. ${o.note}` : head;
    }
    case 'corr': {
      // Без поступления (исправление по аудиту 06.12) — только причина.
      if (!o.receiptDate) return o.note || '—';
      const head = t('fin.basis.corr', { date: formatDateRu(o.receiptDate) });
      return o.note ? `${head}: ${o.note}` : head;
    }
    case 'back':
      return o.revision !== null ? t('fin.basis.back', { n: o.revision }) : list || '—';
  }
}

function OperationsBox({
  t,
  m,
  onOpen,
}: {
  t: Translate;
  m: ContractorMoney;
  onOpen: (id: string) => void;
}) {
  return (
    <Box title={t('money.tab.ops_title', { n: m.operations.length })}>
      <MiniTable
        label={t('money.tab.ops_title', { n: m.operations.length })}
        empty={t('money.tab.ops_empty')}
        onOpen={onOpen}
        columns={[
          { key: 'date', label: t('money.tab.col_date') },
          { key: 'op', label: t('money.tab.col_op') },
          { key: 'basis', label: t('money.tab.col_basis') },
          { key: 'author', label: t('money.tab.col_author') },
          { key: 'amount', label: t('money.tab.col_amount'), numeric: true },
        ]}
        rows={m.operations.map((o) => {
          const self = o.kind === 'pay' && o.self;
          const look = self ? { tone: 'plain' as const, sign: '' } : OP_LOOK[o.kind]!;
          return {
            key: o.id,
            cells: {
              date: formatDateRu(o.date),
              op: (
                <>
                  <Pill tone={look.tone} size="sm">
                    {t(self ? 'money.op.self' : `money.op.${o.kind}`)}
                  </Pill>
                  {o.edited ? (
                    <>
                      {' '}
                      <Tag tone="warn">{t('fin.j.edited_tag')}</Tag>
                    </>
                  ) : null}
                </>
              ),
              basis: <span className="whitespace-normal">{operationBasis(t, o)}</span>,
              author: o.author ?? '—',
              amount: (
                <span className={look.sign === '+' ? 'text-ok' : undefined}>
                  {o.kind === 'corr' ? (o.amount < 0 ? '−' : '+') : look.sign}
                  {formatSom(Math.abs(o.amount))}
                </span>
              ),
            },
          };
        })}
      />
      <Hint>{t('money.tab.ops_hint')}</Hint>
    </Box>
  );
}

/**
 * Вкладка «Деньги» (прототип openCp, `st.tab==='money'`): месяц сверки (два прошлых, текущий и
 * следующий), плашки «Нужно оплатить» и «Поступило и не потрачено», итог сверки, отложенное под отчёты с
 * более поздним сроком, «Поступление», «Что нужно оплатить» (строка открывает карточку отчёта) и
 * операции от новых к старым.
 */
export function ContractorMoneyTab({ contractorId }: { contractorId: string }) {
  const t = useT();
  const { access } = useShell();
  const [month, setMonth] = useState<string | null>(null);
  const query = useQuery(contractorMoneyQuery(contractorId, month));
  const reports = useReportActions();
  const refresh = useMoneyRefresh();
  const finRefresh = useFinanceRefresh();
  const [receive, setReceive] = useState<DialogSlot<null> | null>(null);
  const [writeOff, setWriteOff] = useState<DialogSlot<'bonus' | 'refund'> | null>(null);
  const [xfer, setXfer] = useState<DialogSlot<null> | null>(null);
  const [op, setOp] = useState<DialogSlot<string> | null>(null);
  const m = query.data;
  if (query.isError && !m) return <Note tone="bad">{t('money.tab.load_error')}</Note>;
  if (!m) return <div className="min-h-[200px]" aria-busy="true" data-cp-loading="" />;
  const org = m.contractor.paysTo === 'org';
  const today = bishkekDate(new Date());
  const holder = (m.contractor.holder ?? '').replace(/\.$/, '');
  return (
    <div data-money-tab="" className="flex min-w-0 flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted">{t('money.tab.period')}</span>
        <select
          className={`${inputClass({ full: false })} min-h-[30px] w-auto cursor-pointer px-2 py-[3px]`}
          aria-label={t('money.tab.period')}
          data-money-month=""
          value={m.month}
          onChange={(e) => setMonth(e.target.value)}
        >
          {m.months.map((x) => (
            <option key={x} value={x}>
              {monthLabel(x as `${number}-${number}`)}
            </option>
          ))}
        </select>
      </div>
      <Plates static>
        <Plate
          id="need"
          icon="file"
          color={m.needSum ? 'yellow' : 'green'}
          label={t('money.tab.need')}
          value={whole(m.needSum)}
          unit={t('report.plate.som')}
          sub={
            m.need.length ? t('money.tab.need_sub', { n: m.need.length }) : t('money.tab.need_none')
          }
        />
        <Plate
          id="have"
          icon="wallet"
          color="blue"
          label={t('money.tab.have')}
          value={whole(m.balance.available)}
          unit={t('report.plate.som')}
          sub={t(org ? 'money.tab.have_org' : 'money.tab.have_emp')}
        />
      </Plates>
      <Verdict t={t} m={m} />
      {m.laterSum ? (
        <Note icon="clock">
          {t('money.tab.later', {
            amount: formatSomWithUnit(m.laterSum),
            list: m.later
              .map((r) =>
                t('money.tab.later_item', { report: r.label, date: formatDateRu(r.payDue) }),
              )
              .join('; '),
          })}
        </Note>
      ) : null}
      <MoneyActions
        t={t}
        m={m}
        onReceive={() => setReceive(openSlot(null))}
        onWriteOff={(kind) => setWriteOff(openSlot(kind))}
        onTransfer={() => setXfer(openSlot(null))}
      />
      {m.contractor.archived && m.free > 0 ? (
        <Note tone="warn" icon="alert">
          {t('fin.archived_rest', { amount: formatSomWithUnit(m.free) })}{' '}
          {t(access.can('archiveRest') ? 'fin.archived_rest.decide' : 'fin.archived_rest.owner')}
        </Note>
      ) : null}
      <Box title={t('money.tab.need_title', { n: m.need.length })}>
        {m.need.length ? (
          <MiniTable
            label={t('money.tab.need_title', { n: m.need.length })}
            empty=""
            onOpen={(id) => id !== 'total' && reports.openCard({ id })}
            columns={[
              { key: 'report', label: t('money.tab.col_report') },
              { key: 'payDue', label: t('money.tab.col_pay_due') },
              { key: 'left', label: t('money.tab.col_left'), numeric: true },
            ]}
            rows={[
              ...m.need.map((r) => ({
                key: r.reportId,
                cells: {
                  report: r.label,
                  payDue: (
                    <span className={r.payDue < today ? 'font-semibold text-danger' : undefined}>
                      {formatDateRu(r.payDue)}
                    </span>
                  ),
                  left: formatSom(r.amount),
                },
              })),
              {
                key: 'total',
                cells: {
                  report: <b>{t('money.tab.total')}</b>,
                  payDue: '',
                  left: <b>{formatSom(m.needSum)}</b>,
                },
              },
            ]}
          />
        ) : (
          <span className="text-faint">{t('money.tab.need_empty')}</span>
        )}
        <Hint>
          {org ? t('money.tab.hint_org') : t('money.tab.hint_emp', { name: holder || '—' })}
        </Hint>
      </Box>
      <OperationsBox t={t} m={m} onOpen={(id) => setOp(openSlot(id))} />
      {/* Баланс целиком — внизу вкладки (прототип v137; на «Основном» — карточки «что горит»). */}
      <ContractorBalanceBox contractorId={contractorId} />
      {receive ? (
        <ReceiptDialog
          key={`receive-${receive.n}`}
          contractorId={contractorId}
          preset={null}
          filesOn={access.feature('files')}
          canUpload={access.feature('files') && access.can('filesUpload')}
          open={receive.open}
          onClose={() => setReceive(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      {writeOff ? (
        <WriteOffDialog
          key={`wo-${writeOff.n}`}
          contractor={{ id: m.contractor.id, name: m.contractor.name }}
          free={m.free}
          kind={writeOff.data}
          open={writeOff.open}
          onClose={() => setWriteOff(closeSlot)}
          onDone={finRefresh}
        />
      ) : null}
      {xfer ? (
        <TransferDialog
          key={`xfer-${xfer.n}`}
          contractorId={contractorId}
          open={xfer.open}
          onClose={() => setXfer(closeSlot)}
          onDone={finRefresh}
        />
      ) : null}
      {op ? (
        <OperationWindowDialog
          key={`op-${op.n}`}
          id={op.data}
          open={op.open}
          onClose={() => setOp(closeSlot)}
          onOpenReport={(id) => reports.openCard({ id })}
        />
      ) : null}
      {reports.dialogs}
    </div>
  );
}

/**
 * Почему «Списать в бонус» и «Вернуть остаток» бледные (прототип: «Свободного остатка нет: 12 000 сом
 * нужны на неоплаченные налоги»); null — свободный остаток есть.
 */
export function noFreeReason(
  t: Translate,
  m: Pick<ContractorMoney, 'free'> & { balance: Pick<ContractorMoney['balance'], 'available'> },
): string | null {
  if (m.free > 0) return null;
  const available = m.balance.available;
  return available > 0
    ? t('fin.no_free.taxes', { amount: formatSomWithUnit(available - Math.max(0, m.free)) })
    : t('fin.no_free.empty');
}

/**
 * Кнопки остатка (прототип contractor-card.js, вкладка «Деньги»): «Поступление»; «Списать в бонус» и
 * «Вернуть остаток» — без свободного остатка видны приглушёнными с причиной; «Перевод». Кто какую
 * кнопку видит, решает сервер (`actions`).
 */
function MoneyActions({
  t,
  m,
  onReceive,
  onWriteOff,
  onTransfer,
}: {
  t: Translate;
  m: ContractorMoney;
  onReceive: () => void;
  onWriteOff: (kind: 'bonus' | 'refund') => void;
  onTransfer: () => void;
}) {
  const { actions } = m;
  if (!m.canReceive && !actions.bonus && !actions.refund && !actions.xfer) return null;
  const noFree = noFreeReason(t, m);
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" data-money-actions="">
      {m.canReceive ? (
        <button
          type="button"
          data-money-receive=""
          className={buttonClass('cta', 'sm')}
          onClick={onReceive}
        >
          <Icon name="plus" size="sm" />
          {t('money.tab.receive')}
        </button>
      ) : null}
      {actions.bonus ? (
        <span className="inline-flex items-center gap-1">
          <WhyButton
            icon="gift"
            label={t('fin.btn.bonus')}
            why={noFree}
            size="sm"
            data="bonus"
            onClick={() => onWriteOff('bonus')}
          />
          <InfoTip label={t('fin.btn.bonus')} text={t('fin.btn.bonus_tip')} />
        </span>
      ) : null}
      {actions.refund ? (
        <WhyButton
          icon="refresh"
          label={t('fin.btn.refund')}
          why={noFree}
          size="sm"
          data="refund"
          onClick={() => onWriteOff('refund')}
        />
      ) : null}
      {actions.xfer ? (
        <span className="inline-flex items-center gap-1">
          <WhyButton
            icon="send"
            label={t('fin.btn.xfer')}
            why={null}
            size="sm"
            data="xfer"
            onClick={onTransfer}
          />
          <InfoTip label={t('fin.btn.xfer')} text={t('fin.btn.xfer_tip')} />
        </span>
      ) : null}
    </div>
  );
}

/**
 * «Баланс по контрагенту» внизу вкладки «Деньги» (прототип v137; раньше — на «Основном»): получено,
 * оплачено в бюджет (из них контрагент оплатил сам), списано в бонус, остаток на счёте и «Долг за
 * обслуживание» — при «Плате за обслуживание» и праве «Видеть плату» (долг отдаёт сервер вкладки
 * «Обслуживание»; не отдал — строки нет). Виден с правом «Учёт денег» и только по контрагенту в области
 * «Финансовые операции».
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-15 — в прототипе блок виден с правом «Учёт денег» по любому контрагенту.
export function ContractorBalanceBox({ contractorId }: { contractorId: string }) {
  const t = useT();
  const { access } = useShell();
  const on = access.feature('taxpay') && access.can('money');
  const m = useQuery({
    ...contractorMoneyQuery(contractorId, null),
    enabled: on,
    retry: false,
  }).data;
  const fees = useQuery({
    ...contractorFeesQuery(contractorId),
    enabled: on && access.feature('fee') && access.can('fee'),
    retry: false,
  }).data;
  if (!on || !m) return null;
  const b = m.balance;
  const items: KeyValueItem[] = [
    { id: 'received', label: t('money.cp.received'), value: formatSomWithUnit(b.received) },
    {
      id: 'paid',
      label: t('money.cp.paid'),
      value: (
        <>
          {formatSomWithUnit(b.paid)}
          {b.selfPaid ? (
            <Hint>{t('money.cp.self_paid', { amount: formatSomWithUnit(b.selfPaid) })}</Hint>
          ) : null}
        </>
      ),
    },
    { id: 'bonus', label: t('money.cp.bonus'), value: formatSomWithUnit(b.bonus) },
    {
      id: 'available',
      label: t('money.cp.available'),
      value: <b>{formatSomWithUnit(b.available)}</b>,
    },
    ...(fees
      ? [
          {
            id: 'feeDebt',
            label: t('money.cp.fee_debt'),
            value: (
              <span
                data-money-fee-debt=""
                className={fees.debt > 0 ? 'font-bold text-danger-label' : undefined}
              >
                {formatSomWithUnit(fees.debt)}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <div data-money-balance="">
      <Box title={t('money.cp.balance')}>
        <KeyValues items={items} />
      </Box>
    </div>
  );
}

/**
 * Строки «Платит одной суммой», «Файл при поступлении», «Файл при оплате налога» и «Деньги на налоги
 * переводит» на «Основном» (прототип `#cp-one`, `#cp-needf`, `#cp-needpf`, `#cp-pays`): при «Учёте оплаты
 * налогов»; «Платит одной суммой» — ещё при «Плате за обслуживание», с правом «Видеть плату» и у
 * постоянного контрагента (`oneSum` не null); «Файл при оплате налога» — при «Файлах в карточках»
 * (доработки 05.12.2026). Менять — с правом «Создавать и изменять контрагентов», у архивного — только
 * смотреть.
 * Сохраняется сразу, с версией записи; в уведомлении «Сохранено» — «Отменить» (прототип v137).
 */
export function useMoneySettingsItems(c: Contractor): KeyValueItem[] {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useMoneyRefresh();
  const { access } = useShell();
  const [busy, setBusy] = useState(false);
  if (!access.feature('taxpay')) return [];
  const edit = access.can('createCp');
  const live = c.serviceStatus !== 'archived';
  type Settings = {
    needReceiptFile?: boolean;
    needPayFile?: boolean;
    paysTo?: 'emp' | 'org';
    oneSum?: boolean;
  };
  // «Отменить» в уведомлении возвращает прежнее значение — уже с новой версией записи.
  const revert = async (was: Settings, version: number) => {
    const res = await saveMoneySettings(c.id, { version, ...was });
    refresh();
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(t('money.cp.undone'), { icon: 'history' });
  };
  // Сохраняется сразу, без «Сохранить» (прототип v137): после изменения — уведомление с «Отменить».
  const save = async (body: Settings, was: Settings) => {
    setBusy(true);
    const res = await saveMoneySettings(c.id, { version: c.version, ...body });
    setBusy(false);
    refresh();
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    // «Отменить» сохраняет прежнее значение поверх новой версии контрагента из ответа.
    const saved = MoneySettingsSaved.safeParse(res.data);
    toast(
      t('money.cp.saved'),
      saved.success
        ? {
            action: {
              label: t('money.cp.undo'),
              run: () => void revert(was, saved.data.version),
            },
          }
        : {},
    );
  };
  const oneSumOn =
    access.feature('fee') && access.can('fee') && c.kind !== 'oneoff' && c.oneSum !== null;
  return [
    ...(oneSumOn
      ? [
          {
            id: 'one-sum',
            label: t('cp.card.one_sum'),
            value: (
              <span data-fee-one-sum="">
                <span className="inline-flex items-center gap-1">
                  <CheckRow
                    plain
                    compact
                    checked={!!c.oneSum}
                    disabled={!edit || !live || busy}
                    onChange={(on) => void save({ oneSum: on }, { oneSum: !on })}
                    label={t('cp.card.one_sum_on')}
                  />
                  <InfoTip label={t('cp.card.one_sum')} text={t('cp.card.one_sum_tip')} />
                </span>
              </span>
            ),
          } satisfies KeyValueItem,
        ]
      : []),
    {
      id: 'need-file',
      label: t('money.cp.need_file'),
      value: (
        <span data-money-need-file="" className="inline-flex items-center gap-1">
          <CheckRow
            plain
            compact
            checked={c.needReceiptFile}
            disabled={!edit || !live || busy}
            onChange={(on) => void save({ needReceiptFile: on }, { needReceiptFile: !on })}
            label={t('money.cp.need_file_on')}
          />
          <InfoTip label={t('money.cp.need_file')} text={t('money.cp.need_file_hint')} />
        </span>
      ),
    },
    ...(access.feature('files')
      ? [
          {
            id: 'need-pay-file',
            label: t('money.cp.need_pay_file'),
            value: (
              <span data-money-need-pay-file="" className="inline-flex items-center gap-1">
                <CheckRow
                  plain
                  compact
                  checked={c.needPayFile}
                  disabled={!edit || !live || busy}
                  onChange={(on) => void save({ needPayFile: on }, { needPayFile: !on })}
                  label={t('money.cp.need_file_on')}
                />
                <InfoTip
                  label={t('money.cp.need_pay_file')}
                  text={t('money.cp.need_pay_file_hint')}
                />
              </span>
            ),
          } satisfies KeyValueItem,
        ]
      : []),
    {
      id: 'pays-to',
      label: t('money.cp.pays_to'),
      value: edit ? (
        // Не шире своей ячейки, как `.inp` прототипа (`width: 100%`): на телефоне строка встаёт в пару
        // с «Файлом при оплате налога» (`packKvItems`), и список шириной по варианту вылез бы за карточку.
        <select
          className={`${inputClass({ full: false })} min-h-[30px] w-auto max-w-full cursor-pointer px-2 py-[3px]`}
          aria-label={t('money.cp.pays_to')}
          data-money-pays-to=""
          value={c.paysTo}
          disabled={busy}
          onChange={(e) =>
            void save({ paysTo: e.target.value as 'emp' | 'org' }, { paysTo: c.paysTo })
          }
        >
          <option value="emp">{t('money.cp.pays_to.emp')}</option>
          <option value="org">{t('money.cp.pays_to.org')}</option>
        </select>
      ) : (
        t(`money.cp.pays_to.${c.paysTo}`)
      ),
    },
  ];
}
