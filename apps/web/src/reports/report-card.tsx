'use client';

import {
  bishkekDate,
  formatDateRu,
  OPEN_REPORT_STATUSES,
  formatMomentRu,
  formatSom,
  formatSomWithUnit,
  reportHasAmount,
  reportWaiting,
  type IsoDate,
} from '@buhuchet/domain';
import type { ReportCard as Card, ReportRow } from '@buhuchet/shared';
import {
  ActPill,
  ActionMenu,
  Box,
  buttonClass,
  DueBit,
  Fold,
  Icon,
  KeyValues,
  linkButtonClass,
  MiniTable,
  Modal,
  Note,
  Pill,
  Popover,
  StatusHistory,
  StatusLine,
  StatusPill,
  Tag,
  Timeline,
  useToast,
  type ActionEntry,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ContractorLink } from '../contractors/contractor-link';
import { RecordFiles } from '../files/record-files';
import { InfoTip } from '../kpi/kpi-table';
import { OperationWindowDialog } from '../finance/operation-window';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { ReportTermDialog } from './report-term-dialog';
import {
  FundsCell,
  PayFirstNote,
  payFirstNeedsPay,
  paymentEvents,
  ScheduleBox,
  SumsBox,
} from '../money/report-money';
import { settled } from '../l10n/fail-text';
import { useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { dueWords } from '../status/status-line';
import {
  confirmMarkLabel,
  historyLabels,
  historyView,
  statusEvents,
  statusName,
  statusPillView,
} from '../status/status-view';
import { ActingTag } from '../staff/acting';
import { reportHistoryItem } from './report-history';
import { reportFacts, type ReportActor } from './report-menu';
import {
  reportSteps,
  stepFocus,
  stepOf,
  type ReportStep,
  type ReportStepAction,
} from './report-steps';
import { reportQuery, responsibleOptionsQuery, useReportsRefresh } from './reports-data';

/**
 * Значок «?» после органа в подзаголовке окна отчёта (доработки 03.12.2026, часть А, П3; прототип v188
 * `#rc-type`, `.tip-hv`): на ПК наведение показывает подсказку «Подробнее о виде отчёта» и что
 * уплачивается, нажатие открывает окно вида.
 */
function TypeMoreButton({
  label,
  pays,
  onOpen,
}: {
  label: string;
  pays: string;
  onOpen: () => void;
}) {
  return (
    <Popover
      label={label}
      padded
      hover
      className="relative inline-flex align-middle"
      trigger={({ close }) => (
        <button
          type="button"
          data-report-type=""
          aria-label={label}
          onClick={() => {
            close();
            onOpen();
          }}
          className="relative inline-grid h-[22px] w-[22px] flex-none cursor-pointer place-items-center rounded-lg text-muted transition-[background-color,color] duration-100 before:absolute before:-inset-[11px] before:content-[''] hover:bg-row-hover hover:text-ink max-md:h-6 max-md:w-6"
        >
          <Icon name="help" size="sm" />
        </button>
      )}
    >
      {() => (
        <span
          data-report-type-tip=""
          className="block max-w-[320px] px-0.5 text-[13.5px] leading-normal font-normal whitespace-normal text-ink"
        >
          {label}
          {pays ? (
            <>
              <br />
              {pays}
            </>
          ) : null}
        </span>
      )}
    </Popover>
  );
}

/** Кто и когда: имя, под ним момент мелким серым (прототип `auditKv`). */
function Audit({ who, at }: { who: string | null; at: string }) {
  return (
    <>
      {who ?? '—'}
      <span className="block text-[11.5px] text-faint">{formatMomentRu(new Date(at))}</span>
    </>
  );
}

/** Тариф Соцфонда меткой (прототип sfPill): ЛЬГ — зелёная, ПВТ/ПКИ — синяя, не определён — жёлтая. */
function SocfundTariff({ t, s }: { t: Translate; s: NonNullable<Card['socfund']> }) {
  const tariff = s.tariff;
  return (
    <>
      {tariff ? (
        <Pill
          tone={tariff.id === 'spino' ? 'ok' : tariff.id === 'pvtpki' ? 'info' : 'plain'}
          size="sm"
          icon="shield"
        >
          {tariff.total ? `${tariff.short} · ${tariff.total}` : tariff.short}
        </Pill>
      ) : (
        <Pill tone="caution" size="sm" icon="alert">
          {t('cp.socfund.none')}
        </Pill>
      )}
      {s.capHint ? <InfoTip label={t('cp.socfund.title')} text={s.capHint} /> : null}
    </>
  );
}

/** Строки суммы в карточке (прототип linesKv): ставка, выручка и налог. */
function LinesValue({ t, lines }: { t: Translate; lines: Card['lines'] }) {
  return (
    <span className="flex flex-col gap-0.5">
      {lines.map((l) => (
        <span key={l.key} className="flex flex-wrap justify-between gap-x-3">
          <span>{l.label}</span>
          <span className="tabular-nums">
            {l.revenue !== null
              ? t('report.lines.kv_row', {
                  revenue: formatSomWithUnit(l.revenue),
                  tax: formatSomWithUnit(l.tax),
                })
              : t('report.lines.kv_tax', { tax: formatSomWithUnit(l.tax) })}
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * Строки «подпись — значение» на виду (прототип v134 openReport, `.kv`): «Срок сдачи» — у закрытого
 * отчёта (у открытого срок — в строке состояния), сумма со строками, «Срок оплаты» и «Деньги
 * контрагента». Остальное — в «Подробностях» (`detailItems`).
 */
function cardItems(
  t: Translate,
  r: Card,
  money: { sums: boolean; amount: ReactNode; sumStep: ReactNode },
  onTerm: (() => void) | null,
): KeyValueItem[] {
  const items: KeyValueItem[] = [];
  if (r.term) items.push(...termItems(t, r, r.term, onTerm));
  if (r.act !== 'pay' && !OPEN_REPORT_STATUSES.has(r.status))
    items.push({ id: 'due', label: t('report.card.due'), value: formatDateRu(r.dueDate) });
  if (!reportHasAmount(r.act)) return items;
  // С блоком сумм вверху карточки «Сумма к уплате» здесь не повторяется (прототип `sums`).
  if (!money.sums)
    items.push({
      id: 'amount',
      label: t('report.card.amount'),
      value: (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {r.amount === null ? (
            <span className="text-faint">{t('report.amount.none')}</span>
          ) : (
            <b className="tabular-nums">{money.amount}</b>
          )}
          {r.amountAuto ? (
            <Tag icon="repeat" title={t('report.amount.repeat')}>
              {t('report.repeat.tag')}
            </Tag>
          ) : null}
          {money.sumStep}
        </span>
      ),
    });
  if (r.lines.length)
    items.push({
      id: 'lines',
      label: t('report.lines.kv'),
      value: <LinesValue t={t} lines={r.lines} />,
      wide: true,
    });
  // У вида «Уплата» срок оплаты до оплаты — в строке состояния.
  if (r.taxpay && !(r.act === 'pay' && r.paymentStatus !== 'paid')) {
    items.push(
      {
        id: 'payDue',
        label: t('report.money.pay_due'),
        value: (
          <span className={r.payOverdue ? 'font-semibold text-danger' : undefined}>
            {r.payDue ? formatDateRu(r.payDue) : '—'}
          </span>
        ),
      },
      {
        id: 'funds',
        label: t('report.money.funds'),
        value: <FundsCell t={t} r={r} onReceive={null} />,
      },
    );
  }
  return items;
}

/**
 * Строка «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 dTermKv): «Действует с» с «изменить
 * срок» у неоплаченной строки, «Срок, дней», «Действует по» и пометка «строка создана после оплаты прошлой».
 */
function termItems(
  t: Translate,
  r: Card,
  term: NonNullable<Card['term']>,
  onTerm: (() => void) | null,
): KeyValueItem[] {
  return [
    {
      id: 'termFrom',
      label: t('report.term.from'),
      value: (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {formatDateRu(r.periodStart)}
          {term.canChange && onTerm ? (
            <button
              type="button"
              data-report-term=""
              className={`${linkButtonClass()} text-[12.5px]`}
              onClick={onTerm}
            >
              {t('report.term.change')}
            </button>
          ) : null}
        </span>
      ),
    },
    { id: 'termDays', label: t('report.term.days'), value: String(r.termDays ?? '') },
    {
      id: 'termTo',
      label: t('report.term.to'),
      value: (
        <span>
          {formatDateRu(term.end)}
          {term.afterPaid ? (
            <span className="text-faint" data-report-term-after="">
              {` · ${t('report.term.after_paid')}`}
            </span>
          ) : null}
        </span>
      ),
    },
  ];
}

/** «Подробности» (прототип v134 `details.rc-det`): ИНН, код формы, ставка, тариф, УГНС, кто и когда. */
function detailItems(t: Translate, r: Card): KeyValueItem[] {
  const items: KeyValueItem[] = [
    { id: 'inn', label: t('report.card.inn'), value: r.contractor.inn, mono: true },
    {
      id: 'form',
      label: t('report.card.form'),
      value: `${r.formCode} · ${t(
        r.eventDate ? 'report.period.oneoff' : `report.period.${periodKey(r.period)}`,
      ).toLowerCase()}`,
    },
  ];
  // Ставка полностью, как прототип rateOf: «ЕНС-04 · 4 % безнал + 6 % нал» (в списке — коротко).
  const rate = r.assignment?.rateText || r.rate;
  if (rate) items.push({ id: 'rate', label: t('report.card.rate'), value: rate });
  if (r.socfund)
    items.push({
      id: 'socfund',
      label: t('cp.socfund.title'),
      value: <SocfundTariff t={t} s={r.socfund} />,
    });
  // Отчёт дополнительного места — строка «Место учёта» (доработки 11.12.2026, места учёта, П4; прототип v208).
  if (r.place)
    items.push({
      id: 'place',
      label: t('rep.card.place'),
      // Подсказка у строки, как прототип `tipI` (подпись строки — только текст, значок — после значения).
      value: (
        <>
          {[r.taxOffice ?? r.place.area, r.place.name].filter(Boolean).join(' · ')}{' '}
          <InfoTip label={t('rep.card.place')} text={t('rep.card.place_tip')} />
        </>
      ),
    });
  else if (r.taxOffice)
    items.push({ id: 'ugns', label: t('report.card.tax_office'), value: r.taxOffice });
  items.push(
    {
      id: 'created',
      label: t('grid.col.created_by'),
      value: <Audit who={r.audit.createdBy} at={r.audit.createdAt} />,
    },
    {
      id: 'updated',
      label: t('grid.col.updated_by'),
      value: <Audit who={r.audit.updatedBy ?? r.audit.createdBy} at={r.audit.updatedAt} />,
    },
  );
  return items;
}

/** Срок у вида «Уплата» в строке состояния: «оплата до …», пока не оплачено (прототип v195 `stLine`). */
function payDuePart(t: Translate, r: Card, today: IsoDate): ReactNode {
  const shown =
    r.taxpay &&
    r.payDue &&
    r.paymentStatus !== 'paid' &&
    r.status !== 'not_required' &&
    r.paymentStatus !== 'not_required';
  if (!shown || !r.payDue) return null;
  return (
    <DueBit
      text={t('report.line.pay_due', { date: formatDateRu(r.payDue) })}
      {...dueWords(t, r.payDue, r.payOverdue, today)}
    />
  );
}

/** Срок сдачи с пояснением переноса (прототип `dueBit`). */
function DueOf({ t, r, today }: { t: Translate; r: Card; today: IsoDate }) {
  const base = formatDateRu(r.dueBase).slice(0, 5);
  const note =
    r.dueDate === r.dueBase
      ? null
      : t(r.dueManual ? 'report.line.manual' : 'report.line.moved', { date: base });
  return (
    <DueBit
      text={t('status.line.due', { date: formatDateRu(r.dueDate) })}
      {...dueWords(t, r.dueDate, r.overdue, today)}
      note={note}
    />
  );
}

/** Что делает кнопка шага карточки: окно действия (или «На исправление»). */
export type ReportStepRun = ReportStepAction | 'fix';

/**
 * Кнопки шага (прототип v195 `repStepBtn`): основная — у первого шага, который можно сделать сейчас;
 * неактивная — с причиной подсказкой, а причина строкой — только у первого несделанного шага; у
 * «Подтвердить» — ещё «На исправление».
 */
function StepButtons({
  t,
  s,
  focus,
  onStep,
}: {
  t: Translate;
  s: ReportStep | null;
  focus: ReturnType<typeof stepFocus>;
  onStep: (action: ReportStepRun) => void;
}) {
  if (!s || !(s.button || s.fix)) return null;
  const b = s.button;
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {b ? (
          <button
            type="button"
            data-report-button={b.action}
            className={buttonClass(focus.cta === s.key ? 'cta' : 'default', 'sm')}
            disabled={!!b.why}
            title={b.why || undefined}
            onClick={() => onStep(b.action)}
          >
            <Icon name={b.icon} size="sm" />
            {b.label}
          </button>
        ) : null}
        {s.fix ? (
          <button
            type="button"
            data-report-button="fix"
            className={buttonClass('dangerOutline', 'sm')}
            onClick={() => onStep('fix')}
          >
            <Icon name="refresh" size="sm" />
            {t('report.act.fix')}
          </button>
        ) : null}
      </span>
      {b?.why && focus.first === s.key ? (
        <small data-report-why={s.key} className="text-[11.5px] leading-[1.3] text-faint">
          {b.why}
        </small>
      ) : null}
    </>
  );
}

const periodKey = (p: Card['period']) => p.toLowerCase() as 'm' | 'q' | 'h' | 'y' | 'd';

/**
 * Причина возврата «На исправление» (прототип v134: `repConfBox` — только у «Требует исправления»; кто
 * подтвердил и сколько ждёт — в строке состояния и в «Истории»).
 */
function FixBox({ t, r }: { t: Translate; r: Card }) {
  if (r.status !== 'needs_fix' || !r.fix?.reason) return null;
  return (
    <Note tone="warn" icon="refresh">
      <b>{t('report.card.fix')}</b>
      {r.fix.actor ? ` · ${r.fix.actor}` : ''}
      {`, ${formatMomentRu(new Date(r.fix.at))}`}
      <br />
      {r.fix.reason}
    </Note>
  );
}

/** Операции по отчёту на экране: живые оплаты (по дате) и поступления под отчёт (прототип `repOps`). */
export function opsOf(r: Card, kind: 'pay' | 'in') {
  const m = r.money;
  if (!m) return [];
  if (kind === 'in')
    return m.receipts.map((x) => ({ id: x.id, date: x.date, amount: x.amount, self: false }));
  return m.payments
    .filter((p) => !p.cancelled)
    .sort((a, b) => (a.date === b.date ? a.at.localeCompare(b.at) : a.date.localeCompare(b.date)))
    .map((p) => ({ id: p.id, date: p.date, amount: p.amount, self: p.self }));
}

/**
 * Сумма ссылкой на оплаты или поступления (прототип v195 `repOpLink`): одна операция — её окно,
 * несколько — меню. Без права открыть операцию или без операций — текстом.
 */
function OpsLink({
  t,
  r,
  kind,
  onOps,
  children,
}: {
  t: Translate;
  r: Card;
  kind: 'pay' | 'in';
  onOps: ((kind: 'pay' | 'in', anchor: HTMLElement) => void) | null;
  children: ReactNode;
}) {
  const n = opsOf(r, kind).length;
  if (!n || !onOps || !r.money?.opsOpen) return <>{children}</>;
  const title = t(
    kind === 'pay'
      ? n > 1
        ? 'report.ops.pay_many'
        : 'report.ops.pay_one'
      : n > 1
        ? 'report.ops.in_many'
        : 'report.ops.in_one',
  );
  return (
    <button
      type="button"
      data-report-ops={kind}
      title={title}
      aria-haspopup={n > 1 ? 'menu' : undefined}
      className={`${linkButtonClass()} [font:inherit] tabular-nums`}
      onClick={(e) => onOps(kind, e.currentTarget)}
    >
      {children}
    </button>
  );
}

/**
 * «Оплаты по отчёту · N» (прототип v195 `repOpsBox`): при двух и больше оплатах — список под строкой
 * состояния: дата, сумма, счёт, файл; строка открывает окно оплаты.
 */
function OpsBox({
  t,
  r,
  onOpen,
}: {
  t: Translate;
  r: Card;
  onOpen: ((id: string) => void) | null;
}) {
  const pays = (r.money?.payments ?? [])
    .filter((p) => !p.cancelled)
    .sort((a, b) => (a.date === b.date ? a.at.localeCompare(b.at) : a.date.localeCompare(b.date)));
  if (pays.length < 2) return null;
  const title = t('report.ops.title', { n: pays.length });
  return (
    // `Box` своих атрибутов не принимает: метка для тестов — на обёртке.
    <div data-report-ops-box="">
      <Box title={title}>
        <MiniTable
          label={title}
          empty=""
          columns={[
            { key: 'date', label: t('report.ops.col_date') },
            { key: 'amount', label: t('report.ops.col_amount'), numeric: true },
            { key: 'holder', label: t('report.ops.col_holder') },
            { key: 'file', label: t('report.ops.col_file') },
          ]}
          rows={pays.map((p) => ({
            key: p.id,
            cells: {
              date: formatDateRu(p.date),
              amount: formatSom(p.amount),
              holder: p.self
                ? t('report.ops.self')
                : p.holder.kind === 'org'
                  ? t('report.ops.org')
                  : (p.holder.name ?? '—'),
              file: p.files.length ? (
                <>
                  {p.files[0]}
                  {p.files.length > 1 ? (
                    <span className="text-faint">{` +${p.files.length - 1}`}</span>
                  ) : null}
                </>
              ) : (
                <span className="text-faint">—</span>
              ),
            },
          }))}
          {...(onOpen && r.money?.opsOpen ? { onOpen } : {})}
        />
      </Box>
    </div>
  );
}

/**
 * Карточка отчёта (ТЗ «Отчеты для сдачи» → «Карточка отчёта», «Подтверждение сдачи»; прототип v195
 * modules/report-card.js, `openReport`; доработки 05.12.2026, П1–П2). В заголовке — вид, «Что нужно
 * сделать», «уточнённый N»; под ним — контрагент ссылкой, период, орган и «?» «Что уплачивается». Сразу
 * под шапкой — строка состояния: статус и срок с «Сдать», у сданного — подтверждение с «Подтвердить» и
 * «На исправление», ответственный со «сменить»; полной шкалы нет — откаты в «Действиях». Дальше — блок
 * сумм (виден и без суммы) с кнопками шагов «Указать сумму», «Принять», «Оплатить» и ссылками на
 * поступления и оплаты, «Оплаты по отчёту» (две и больше), причина «Сначала оплатите налог», возврат на
 * исправление, сумма со строками, «Срок оплаты», «Деньги контрагента», пеня с «?», свёрнутые
 * «Подробности», график оплаты, «Версии», «Файлы» и свёрнутая «История». Внизу — только «Действия»
 * без пунктов, которые стоят кнопками шагов.
 */
export function ReportCardWindow({
  id,
  initial,
  open,
  onClose,
  actor,
  actions,
  onAction,
  onVersion,
  onResponsible,
  onOperation,
  type,
}: {
  id: string;
  /** Строка списка — показывается, пока карточка не загрузилась. */
  initial: ReportRow | null;
  open: boolean;
  onClose: () => void;
  actor: ReportActor | null;
  /** Пункты «Действия» (без «Открыть карточку» и шагов). */
  actions: (r: Card) => ActionEntry[];
  onAction: (action: ReportStepRun, r: Card) => void;
  /** Открыть другую версию отчёта. */
  onVersion: (id: string) => void;
  /** «сменить» ответственного: выбран сотрудник. */
  onResponsible: (r: Card, employeeId: string) => void;
  /** Окно операции поверх карточки — оплата или поступление по ссылке. */
  onOperation?: (operationId: string) => void;
  /**
   * «?» в подзаголовке (прототип v188 `#rc-type`; доработки 03.12.2026, часть А, П3; прежде — ссылка
   * «Подробнее о виде», план 01.12.2026, этап 2, П12): форма вида поверх окна отчёта; вида нет в
   * справочнике видов (`known`) — значка нет.
   */
  type?: { known: (code: string) => boolean; open: (code: string) => void };
}) {
  const t = useT();
  const failText = useFailText();
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery(reportQuery(id));
  const r = query.data ?? null;
  const shown = r ?? initial;
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [people, setPeople] = useState<{
    anchor: HTMLElement;
    items: ActionEntry[];
  } | null>(null);
  const [opsMenu, setOpsMenu] = useState<{
    kind: 'pay' | 'in';
    anchor: HTMLElement;
    items: ActionEntry[];
  } | null>(null);
  const [op, setOp] = useState<DialogSlot<string> | null>(null);
  const [term, setTerm] = useState<DialogSlot<Card> | null>(null);
  const refresh = useReportsRefresh();
  // Меню действующих сотрудников (прототип `#rc-resp`): текущий ответственный отмечен.
  const openPeople = async (anchor: HTMLElement) => {
    if (!r) return;
    const [list, failure] = await settled(client.fetchQuery(responsibleOptionsQuery));
    if (!list) return void toast(failText(failure), { bad: true });
    setPeople({
      anchor,
      items: list.employees.map((e) => ({
        id: e.id,
        label: e.shortName,
        icon: 'user',
        on: e.id === r.responsible?.id,
        run: () => onResponsible(r, e.id),
      })),
    });
  };
  const changeResponsible =
    r && actor?.can.assign && !r.superseded ? (a: HTMLElement) => void openPeople(a) : null;
  const items = r ? actions(r) : [];
  const openOp = (opId: string) => (onOperation ? onOperation(opId) : setOp(openSlot(opId)));
  // Прототип `repOpOpen`: одна операция — окно, несколько — меню «дата · сумма».
  const openOps = (kind: 'pay' | 'in', anchor: HTMLElement) => {
    if (!r) return;
    const ops = opsOf(r, kind);
    if (ops.length === 1) return openOp(ops[0]!.id);
    setOpsMenu({
      kind,
      anchor,
      items: ops.map((o) => ({
        id: o.id,
        label: t(o.self ? 'report.ops.menu_self' : 'report.ops.menu', {
          date: formatDateRu(o.date),
          amount: formatSomWithUnit(o.amount),
        }),
        icon: kind === 'pay' ? 'wallet' : 'download',
        run: () => openOp(o.id),
      })),
    });
  };

  const title = shown ? (
    <span className="inline-flex flex-wrap items-center gap-2">
      {shown.type.name}
      {shown.place ? <Tag title={t('rep.card.place')}>{shown.place.area}</Tag> : null}
      <ActPill act={shown.act} label={t(`report.act.${shown.act}`)} />
      {shown.revision ? (
        <Tag tone="info">{t('report.card.revision', { n: shown.revision })}</Tag>
      ) : null}
    </span>
  ) : (
    ''
  );
  const sub: ReactNode = shown ? (
    <>
      <ContractorLink id={shown.contractor.id} name={shown.contractor.name} />
      {` · ${shown.periodFull} · ${shown.organ}`}
      {type?.known(shown.type.code) ? (
        <>
          {' '}
          <TypeMoreButton
            label={t('report.card.type')}
            pays={
              reportHasAmount(shown.act) && shown.pays
                ? t('report.card.pays', { pays: shown.pays })
                : ''
            }
            onOpen={() => type.open(shown.type.code)}
          />
        </>
      ) : reportHasAmount(shown.act) && shown.pays ? (
        <>
          {' '}
          <InfoTip
            label={t('report.card.pays_tip')}
            text={t('report.card.pays', { pays: shown.pays })}
          />
        </>
      ) : null}
    </>
  ) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      title={title}
      label={shown?.type.name ?? ''}
      sub={sub}
      footer={
        items.length > 0 ? (
          <button
            type="button"
            data-report-more=""
            className={`${buttonClass('default')} max-md:min-w-11 max-md:px-2.5`}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            aria-label={t('status.act.more')}
            onClick={(e) => setMenu(menu ? null : e.currentTarget)}
          >
            <Icon name="more" size="sm" />
            <span className="max-md:hidden">{t('status.act.more')}</span>
          </button>
        ) : null
      }
    >
      <div data-report-card={id} className="flex flex-col gap-3.5">
        {query.isError && !r ? <Note tone="bad">{t('report.card.load_error')}</Note> : null}
        {r ? (
          <CardBody
            t={t}
            r={r}
            actor={actor}
            onStep={(action) => onAction(action, r)}
            onVersion={onVersion}
            onResponsible={changeResponsible}
            onOps={openOps}
            onOpenOp={openOp}
            onTerm={r.term?.canChange ? () => setTerm(openSlot(r)) : null}
          />
        ) : null}
      </div>
      {people ? (
        <ActionMenu
          items={people.items}
          place={{ anchor: people.anchor }}
          label={t('report.card.responsible')}
          onClose={() => setPeople(null)}
        />
      ) : null}
      {opsMenu ? (
        <ActionMenu
          items={opsMenu.items}
          place={{ anchor: opsMenu.anchor }}
          label={t(opsMenu.kind === 'pay' ? 'report.ops.pay_many' : 'report.ops.in_many')}
          onClose={() => setOpsMenu(null)}
        />
      ) : null}
      {menu && r ? (
        <ActionMenu
          items={items}
          place={{ anchor: menu }}
          label={t('status.act.more')}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {term ? (
        <ReportTermDialog
          key={`term-${term.n}`}
          report={term.data}
          open={term.open}
          onClose={() => setTerm(closeSlot)}
          onDone={refresh}
          onReload={() => void query.refetch()}
        />
      ) : null}
      {op ? (
        <OperationWindowDialog
          key={`op-${op.n}`}
          id={op.data}
          open={op.open}
          onClose={() => setOp(closeSlot)}
          onOpenReport={(reportId) => {
            if (reportId !== id) onVersion(reportId);
          }}
        />
      ) : null}
    </Modal>
  );
}

function CardBody({
  t,
  r,
  actor,
  onStep,
  onVersion,
  onResponsible,
  onOps,
  onOpenOp,
  onTerm,
}: {
  t: Translate;
  r: Card;
  actor: ReportActor | null;
  onStep: (action: ReportStepRun) => void;
  onVersion: (id: string) => void;
  onResponsible: ((anchor: HTMLElement) => void) | null;
  onOps: (kind: 'pay' | 'in', anchor: HTMLElement) => void;
  onOpenOp: (id: string) => void;
  /** «изменить срок» строки «По сроку в днях»; null — нельзя. */
  onTerm: (() => void) | null;
}) {
  const now = new Date();
  const today = bishkekDate(now);
  const events = statusEvents(r.statusHistory);
  const history = historyView(t, 'report', events, now);
  const timeline = r.history.map((h, i) => reportHistoryItem(t, h, i, r.revision));
  const steps = actor
    ? reportSteps(
        t,
        r,
        actor,
        r.money ? { canReceive: r.money.canReceive, canPay: r.money.canPay } : null,
      )
    : [];
  const focus = stepFocus(steps);
  const step = (key: Parameters<typeof stepOf>[1]) => (
    <StepButtons t={t} s={stepOf(steps, key)} focus={focus} onStep={onStep} />
  );
  // Деньги отчёта — при «Учёте оплаты налогов» у вида с суммой (прототип `feat('taxpay') && t.sum`).
  const money = r.taxpay && reportHasAmount(r.act);
  // Блок сумм виден и без суммы (прототип v195 `sums`): «не указана» с «Указать сумму».
  const sums = money && r.status !== 'not_required';
  const payHistory = money ? historyView(t, 'payment', paymentEvents(t, r), now) : null;
  // «Сначала оплатите налог: осталось …» — только у ждущего оплаты (прототип v190 subPayNote: subNeedPay).
  const needPay = OPEN_REPORT_STATUSES.has(r.status) && payFirstNeedsPay(r, r.taxpay && r.payFirst);
  // Сумма ссылкой «Изменить сумму к уплате» (прототип v195 шаг `sum`, `st`).
  const off = !!r.superseded || r.status === 'not_required';
  const amount =
    r.amount === null && !(r.closedPay && !off && actor?.can.changeSum) ? null : !off &&
      actor?.can.changeSum ? (
      <button
        type="button"
        data-report-amount-edit=""
        title={t('report.step.amount_edit')}
        className={`${linkButtonClass()} [font:inherit] tabular-nums`}
        onClick={() => onStep('amount')}
      >
        {r.amount === null ? t('report.amount.none') : formatSomWithUnit(r.amount)}
      </button>
    ) : (
      formatSomWithUnit(r.amount ?? 0)
    );
  const kv = cardItems(t, r, { sums, amount, sumStep: sums ? null : step('sum') }, onTerm);
  const sub = stepOf(steps, 'sub');
  const conf = stepOf(steps, 'conf');
  const waiting = reportWaiting(reportFacts(r), true);
  const confText = conf?.done
    ? r.closedSubmit
      ? t('report.past.mark')
      : r.confirmedBy
        ? t('report.line.confirmed_by', { who: r.confirmedBy.shortName })
        : t('report.line.confirmed')
    : waiting
      ? confirmMarkLabel(t, events, 'waiting', now)
      : t('report.line.unconfirmed');

  return (
    <>
      <StatusLine
        id={`r${r.id}`}
        label={t('status.line.scale')}
        parts={[
          r.act === 'pay' ? (
            payDuePart(t, r, today)
          ) : OPEN_REPORT_STATUSES.has(r.status) && sub ? (
            <>
              <b
                data-report-status={r.status}
                className={r.status === 'needs_fix' ? 'text-danger' : undefined}
              >
                {statusName(t, 'report', r.status)}
              </b>
              <DueOf t={t} r={r} today={today} />
              {step('sub')}
            </>
          ) : r.submittedOn && !OPEN_REPORT_STATUSES.has(r.status) ? (
            <>
              <Icon name={r.status === 'submitted' ? 'check' : 'send'} size="sm" />
              <span>
                {t(
                  r.status === 'submitted' ? 'report.line.submitted_cap' : 'report.line.submitted',
                  {
                    date: formatDateRu(r.submittedOn),
                  },
                )}
              </span>
            </>
          ) : r.closedSubmit && r.status === 'submitted' ? (
            // Закрыл владелец (версия 229): даты сдачи нет.
            <>
              <Icon name="check" size="sm" />
              <span data-report-status="submitted">{statusName(t, 'report', 'submitted')}</span>
            </>
          ) : (
            <DueOf t={t} r={r} today={today} />
          ),
          conf && r.status === 'submitted' ? (
            <>
              <Icon name={conf.done ? 'check' : 'hourglass'} size="sm" />
              <span
                data-report-conf={conf.done ? 'confirmed' : waiting ? 'waiting' : ''}
                className={conf.done ? 'text-ok' : waiting ? undefined : 'text-faint'}
              >
                {confText}
              </span>
              {step('conf')}
            </>
          ) : null,
          <>
            <Icon name="user" size="sm" />
            <span>{r.responsible?.shortName ?? '—'}</span>
            <ActingTag of={[r.responsible?.id, r.contractor.responsibleId]} />
            {onResponsible ? (
              <button
                type="button"
                data-report-responsible=""
                aria-haspopup="menu"
                className={`${linkButtonClass()} text-[12.5px]`}
                onClick={(e) => onResponsible(e.currentTarget)}
              >
                {t('report.card.change_responsible')}
              </button>
            ) : null}
          </>,
        ]}
      />
      {sums ? (
        <SumsBox
          t={t}
          r={r}
          amount={amount}
          received={
            <OpsLink t={t} r={r} kind="in" onOps={onOps}>
              {formatSomWithUnit(r.received)}
            </OpsLink>
          }
          paid={
            <OpsLink t={t} r={r} kind="pay" onOps={onOps}>
              {formatSomWithUnit(r.paid)}
            </OpsLink>
          }
          steps={{ sum: step('sum'), got: step('got'), pay: step('pay') }}
        />
      ) : null}
      {r.closing ? (
        <div data-report-closing="">
          <Note icon="check">
            {t('report.past.note', {
              who: r.closing.by ?? '—',
              at: formatMomentRu(new Date(r.closing.at)),
              why: r.closing.why,
            })}
          </Note>
        </div>
      ) : null}
      <OpsBox t={t} r={r} onOpen={onOpenOp} />
      {needPay ? <PayFirstNote t={t} r={r} /> : null}
      {/* Почему «Не требуется» (доработки 19.12.2026, П6; прототип v211 naWhy): ИП на ставке ЕН 0 %. */}
      {r.naWhy && r.status === 'not_required' ? (
        <div data-report-na-why="">
          <Note>{r.naWhy}</Note>
        </div>
      ) : null}
      <FixBox t={t} r={r} />
      {/* Отчёт прошлого периода: сведения контрагента, которые действовали тогда (доработки 26.12.2026, П5). */}
      {r.infoNote ? (
        <div data-report-info="">
          <Note icon="history">{r.infoNote}</Note>
        </div>
      ) : null}
      <Box>
        {kv.length > 0 ? <KeyValues items={kv} /> : null}
        {r.penalty ? (
          <div data-report-penalty="">
            <Note tone="warn" icon="alert">
              {r.penalty} <InfoTip label={t('report.card.penalty_tip')} text={r.penaltyTip} />
            </Note>
          </div>
        ) : null}
        <Fold
          title={t('status.fold.details')}
          first={kv.length === 0 && !r.penalty}
          data-report-details=""
        >
          <KeyValues items={detailItems(t, r)} />
        </Fold>
      </Box>
      {/* График оплаты — у вида с суммой и долями, и без «Учёта оплаты налогов» (прототип report-card.js). */}
      {reportHasAmount(r.act) ? <ScheduleBox t={t} r={r} today={today} /> : null}
      {r.versions.length > 1 ? (
        <Box title={t('report.card.versions')}>
          <MiniTable
            label={t('report.card.versions')}
            empty=""
            headless
            columns={[
              { key: 'name', label: t('report.card.versions') },
              { key: 'status', label: t('status.col_status') },
              { key: 'amount', label: t('report.card.amount'), numeric: true },
            ]}
            rows={[...r.versions]
              .sort((a, b) => a.revision - b.revision)
              .map((v) => ({
                key: v.id,
                cells: {
                  name: (
                    <span className="inline-flex items-center gap-1.5">
                      {v.revision
                        ? t('report.card.version_n', { n: v.revision })
                        : t('report.card.version_first')}
                      {v.id === r.id ? <Tag>{t('report.card.version_open')}</Tag> : null}
                    </span>
                  ),
                  status: <VersionStatus t={t} r={r} v={v} confirmOn={actor?.confirmOn ?? false} />,
                  amount: v.amount === null ? '—' : formatSom(v.amount),
                },
              }))}
            onOpen={(key) => {
              if (key !== r.id) onVersion(key);
            }}
          />
        </Box>
      ) : null}
      {r.filesOn ? (
        <RecordFiles
          source={{ kind: 'report', id: r.id }}
          what={`${r.type.shortName} · ${r.contractor.name} · ${r.periodFull}`}
        />
      ) : null}
      <Fold
        box
        data-report-history=""
        title={<h3 className="m-0 [font:inherit] text-inherit">{t('status.fold.history')}</h3>}
      >
        {r.act !== 'pay' ? (
          <StatusHistory
            rows={history.rows}
            totals={history.totals}
            title={money ? t('status.scale.report') : undefined}
            labels={historyLabels(t)}
          />
        ) : null}
        {payHistory ? (
          <StatusHistory
            rows={payHistory.rows}
            totals={payHistory.totals}
            title={r.act === 'pay' ? undefined : t('status.scale.payment')}
            labels={historyLabels(t)}
          />
        ) : null}
        <h4 className="m-0 mt-1 text-[12.5px] font-semibold text-muted">
          {t('status.fold.changes')}
        </h4>
        {timeline.length > 0 ? (
          <Timeline items={timeline} label={t('status.fold.changes')} />
        ) : (
          <span className="text-faint">{t('report.card.history_empty')}</span>
        )}
      </Fold>
    </>
  );
}

/** Статус версии меткой: у сданной при подтверждении — отметка (прототип repStKey). */
function VersionStatus({
  t,
  r,
  v,
  confirmOn,
}: {
  t: Translate;
  r: Card;
  v: Card['versions'][number];
  confirmOn: boolean;
}) {
  const mark = confirmOn && v.status === 'submitted' && r.act !== 'pay';
  const key = mark ? (v.confirmed ? 'confirmed' : 'waiting') : v.status;
  return <StatusPill {...statusPillView(t, 'report', key)} size="sm" />;
}

/** Сегодня по Бишкеку — для последствий отката. */
export const reportToday = () => bishkekDate(new Date());
