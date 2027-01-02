'use client';

import {
  bishkekDate,
  formatDateRu,
  formatMomentRu,
  formatSom,
  type ListSort,
} from '@buhuchet/domain';
import type { ReportRow } from '@buhuchet/shared';
import {
  ActPill,
  buttonClass,
  Icon,
  linkButtonClass,
  Pill,
  StatusMini,
  StatusMiniNone,
  StatusPill,
  Tag,
  TOUCH_AREA,
  type GridAudit,
  type GridColumn,
  type GridRowTone,
  type GridShortCard,
} from '@buhuchet/ui';
import { Fragment, useSyncExternalStore, type ReactNode } from 'react';
import type { Translate } from '../l10n/translate';
import { useShell } from '../shell/context';
import {
  FundsCell,
  fundsText,
  PaidTile,
  PaymentMini,
  PaymentStatusCell,
  PayOverdue,
  reportReceivable,
} from '../money/report-money';
import { miniView, statusName, type StatusEvent } from '../status/status-view';
import { ActingIcon, type Acting } from '../staff/acting';
import type { PendingStore } from './pending-store';
import type { ReportActor } from './report-menu';
import {
  finScopeOpen,
  listMoney,
  firstQuickStep,
  quickStep,
  reportSteps,
  type ReportStepAction,
  type ReportStepButton,
  type ReportStepKey,
} from './report-steps';

/**
 * Сортировка по умолчанию во всех списках — от новых к старым по «Создано» (ТЗ «Списки записей»,
 * прототип defSort: у списка со служебными столбцами `sort` прототипа repGrid не действует).
 */
export const REPORT_DEFAULT_SORT: ListSort = { key: 'createdAt', dir: 'desc' };

/**
 * Видимые по умолчанию (ТЗ «Столбцы, видимые по умолчанию», прототип reportCols без `hide`):
 * контрагент, вид отчёта, что сделать, период, срок сдачи, статус сдачи, к уплате, ответственный; во
 * вкладке «Ожидают подтверждения» — ещё «Ждёт, дней» и «Сдал»; с «Учётом оплаты налогов» — ещё
 * «Получено от контрагента» и «Оплачено в бюджет».
 */
export function reportDefaultVisible(waiting: boolean, taxpay = false): string[] {
  return [
    'cp',
    'type',
    'act',
    'period',
    'due',
    'status',
    ...(waiting ? ['wait', 'submittedBy'] : []),
    'amount',
    ...(taxpay ? ['received', 'paid'] : []),
    'responsible',
  ];
}

export const REPORT_AUDIT: GridAudit<ReportRow> = {
  createdBy: (r) => r.audit.createdBy ?? '',
  updatedBy: (r) => r.audit.updatedBy ?? r.audit.createdBy ?? '',
  createdAt: (r) => formatMomentRu(new Date(r.audit.createdAt)),
  updatedAt: (r) => formatMomentRu(new Date(r.audit.updatedAt)),
};

/**
 * Подсветка строки (прототип repRowClass): просроченная сдача или оплата — красным, «Не требуется» —
 * приглушённо.
 */
export const reportTone = (r: ReportRow): GridRowTone | undefined =>
  r.overdue || r.payOverdue ? 'overdue' : r.status === 'not_required' ? 'muted' : undefined;

/** «Просрочка» (прототип `ovk`): «Сдача и оплата», «Сдача» или «Оплата». */
export function overdueText(t: Translate, r: ReportRow): string {
  if (r.overdue && r.payOverdue) return t('report.overdue.both');
  if (r.overdue) return t('report.overdue.sub');
  return r.payOverdue ? t('report.overdue.pay') : '';
}

/** Отметка подтверждения на шаге «Сдан» (прототип repMark): только при подтверждении в политике. */
export function reportMark(r: ReportRow, confirm: boolean): 'waiting' | 'confirmed' | null {
  if (!confirm || r.status !== 'submitted' || r.act === 'pay') return null;
  return r.confirmedAt ? 'confirmed' : 'waiting';
}

/** «Ждёт подтверждения · 3 дн.», «Подтвердил Алишер Т.» (прототип repConfTxt). */
export function reportMarkText(t: Translate, r: ReportRow, confirm: boolean): string {
  const mark = reportMark(r, confirm);
  if (!mark) return '';
  const name = statusName(t, 'report', mark);
  // Сдачу закрыл владелец (версия 229): никто её не проверял.
  if (r.closedSubmit) return t('report.past.mark');
  if (mark === 'waiting') return t('status.mark_waiting_days', { name, n: r.waitDays ?? 0 });
  return r.confirmedBy ? t('status.mark_confirmed_by', { who: r.confirmedBy.shortName }) : name;
}

/** Подсказка у метки «перенос»: с какого дня и почему (прототип dueHtml). */
export function dueMovedTitle(t: Translate, r: ReportRow): string {
  const date = formatDateRu(r.dueBase);
  // ОТКЛОНЕНИЕ: docs/deviations.md#Б-5
  if (r.dueManual) return t('report.due.manual_title', { date });
  return t('report.due.moved_title', { date, why: r.dueHoliday || t('report.due.weekend') });
}

/**
 * Сумма «К уплате» строкой (прототип `val`): у вида «Сдача» и у не указанной — пусто, на плитке её нет;
 * в таблице не указанная — «не указана».
 */
export function amountText(r: ReportRow): string {
  return r.act === 'sub' || r.amount === null ? '' : formatSom(r.amount, 'auto');
}

const Dash = () => <span className="text-faint">—</span>;

function DueCell({ t, r }: { t: Translate; r: ReportRow }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {r.overdue ? (
        <span className="text-danger" title={t('report.due.overdue')}>
          <Icon name="alert" size="sm" />
        </span>
      ) : null}
      <span className={r.overdue ? 'font-semibold text-danger' : undefined}>
        {formatDateRu(r.dueDate)}
      </span>
      {r.dueDate !== r.dueBase ? (
        <Tag title={dueMovedTitle(t, r)}>{t('report.due.moved')}</Tag>
      ) : null}
    </span>
  );
}

function DaysCell({ t, r }: { t: Translate; r: ReportRow }) {
  if (r.days === null) return <Dash />;
  if (r.days < 0) {
    return (
      <Pill tone="bad" size="sm">
        {String(r.days)}
      </Pill>
    );
  }
  if (r.days === 0) {
    return (
      <Pill tone="warn" size="sm">
        {t('report.days.today')}
      </Pill>
    );
  }
  return r.days <= 3 ? (
    <span className="font-semibold text-warn-label">{r.days}</span>
  ) : (
    <>{r.days}</>
  );
}

/**
 * Компактная шкала сдачи (прототип `scaleMini('rep', …)`): у вида «Уплата» — «—»; у сданного — отметка
 * «Ждёт подтверждения» или «Подтверждено»; под шкалой — когда и кем поставлен статус.
 */
function StatusCell({
  t,
  r,
  confirm,
  quick = null,
  bare = false,
}: {
  t: Translate;
  r: ReportRow;
  confirm: boolean;
  quick?: Quick | null;
  bare?: boolean;
}) {
  if (r.act === 'pay') return <Dash />;
  const b = quick?.step(r, 'sub');
  if (!b) return <StatusMiniOf t={t} r={r} confirm={confirm} bare={bare} />;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      <StatusMiniOf t={t} r={r} confirm={confirm} />
      <QuickButton b={b} r={r} quick={quick!} />
    </span>
  );
}

/**
 * Компактная шкала сдачи с отметкой подтверждения (прототип `scaleMini('rep', …)`); `bare` — без строки
 * «когда и кем» под шкалой (прототип `scaleMini0`).
 */
function StatusMiniOf({
  t,
  r,
  confirm,
  bare = false,
}: {
  t: Translate;
  r: ReportRow;
  confirm: boolean;
  bare?: boolean;
}) {
  const inWork = useShell().access.inWork ?? false;
  const history: StatusEvent[] =
    r.lastStatus && !bare
      ? [
          {
            at: new Date(r.lastStatus.at),
            from: null,
            to: r.status,
            rollback: false,
            reason: null,
            actor: r.lastStatus.by,
          },
        ]
      : [];
  const mark = reportMark(r, confirm);
  const view = miniView(t, {
    scale: 'report',
    status: r.status,
    history,
    inWork,
    ...(mark ? { mark, markLabel: reportMarkText(t, r, confirm) } : {}),
  });
  if (view.kind === 'none') return <StatusMiniNone label={view.label} title={view.title} />;
  if (view.kind === 'pill') return <StatusPill {...view.pill} size="sm" />;
  return <StatusMini {...view.props} />;
}

function AmountCell({ t, r, quick }: { t: Translate; r: ReportRow; quick: Quick | null }) {
  if (r.act === 'sub') return <Dash />;
  if (r.amount === null) {
    // Прототип v195 `repQA(r,'sum')`: «Указать», когда сумму можно указать сейчас.
    const b = quick?.step(r, 'sum');
    return b ? (
      <span className="inline-flex" title={t('report.sums.no_sum_title')}>
        <QuickButton b={b} r={r} quick={quick!} />
      </span>
    ) : (
      <span className="text-faint">{t('report.amount.none')}</span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      {formatSom(r.amount)}
      {r.amountAuto ? (
        <span className="text-faint" title={t('report.amount.repeat')}>
          <Icon name="repeat" size="sm" />
        </span>
      ) : null}
    </span>
  );
}

function WaitCell({ t, r, limit }: { t: Translate; r: ReportRow; limit: number }) {
  const d = r.waitDays;
  if (d === null) return <Dash />;
  if (d < limit) return <>{d}</>;
  return (
    <span title={t('report.wait.long', { n: limit })}>
      <Pill tone="caution" size="sm">
        {String(d)}
      </Pill>
    </span>
  );
}

function ConfirmCell({
  t,
  r,
  confirm,
  quick,
}: {
  t: Translate;
  r: ReportRow;
  confirm: boolean;
  quick: Quick | null;
}) {
  const mark = reportMark(r, confirm);
  if (!mark) return <Dash />;
  const b = mark === 'waiting' ? quick?.step(r, 'conf') : null;
  return mark === 'waiting' ? (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      <Pill tone="warn" icon="hourglass" size="sm">
        {reportMarkText(t, r, confirm)}
      </Pill>
      {b ? <QuickButton b={b} r={r} quick={quick!} /> : null}
    </span>
  ) : (
    <Pill tone="ok" icon="check" size="sm">
      {reportMarkText(t, r, confirm)}
    </Pill>
  );
}

/**
 * Быстрые кнопки и ссылки списка (доработки 05.12.2026, П1, П4; прототип v195 `repQA`, `repQA1`,
 * `repOpLink`): кнопка шага видна, только когда действие можно сделать сейчас; «Получено» и «Оплачено» —
 * ссылкой на поступления и оплаты отчёта.
 */
export interface ReportStepQuick {
  actor: ReportActor;
  /** Окно действия шага. */
  run: (action: ReportStepAction, r: ReportRow) => void;
  /** Окно оплаты или поступления (несколько — меню у `anchor`); null — без ссылок. */
  ops: ((kind: 'pay' | 'in', r: ReportRow, anchor: HTMLElement) => void) | null;
  /** Отчёты, по которым запрос ещё идёт (аудит 06.12, Н-14); нет — кнопки не ждут. */
  pending?: PendingStore;
}

/** Быстрые кнопки с шагами отчёта, посчитанными по правилам карточки. */
interface Quick {
  step: (r: ReportRow, key: ReportStepKey) => ReportStepButton | null;
  first: (r: ReportRow) => ReportStepButton | null;
  run: ReportStepQuick['run'];
  ops: ReportStepQuick['ops'];
  /** Можно ли открыть операции отчёта: как `opsOpen` карточки (право и область «Финансовых операций»). */
  opsSee: (r: ReportRow) => boolean;
  pending: PendingStore | undefined;
}

function quickOf(t: Translate, q: ReportStepQuick | null | undefined): Quick | null {
  if (!q) return null;
  const steps = (r: ReportRow) => reportSteps(t, r, q.actor);
  return {
    step: (r, key) => quickStep(steps(r), key),
    first: (r) => firstQuickStep(steps(r)),
    run: q.run,
    ops: q.ops,
    opsSee: (r) => (q.actor.can.finView || q.actor.can.money) && finScopeOpen(q.actor, r),
    pending: q.pending,
  };
}

const NO_PENDING = () => () => {};
const NOT_PENDING = () => false;

/**
 * Быстрая кнопка ячейки (прототип `.btn.xs`): нажатие не открывает карточку строки. Пока по отчёту идёт
 * запрос (шаг или данные окна), кнопка недоступна и со значком ожидания (аудит 06.12, Н-14).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Э-1
function QuickButton({
  b,
  r,
  quick,
  icon = false,
}: {
  b: ReportStepButton;
  r: ReportRow;
  quick: Quick;
  icon?: boolean;
}) {
  const store = quick.pending;
  const busy = useSyncExternalStore(
    store?.subscribe ?? NO_PENDING,
    store ? () => store.has(r.id) : NOT_PENDING,
    NOT_PENDING,
  );
  return (
    <button
      type="button"
      data-report-qa={b.action}
      {...(b.action === 'receive' ? { 'data-report-receive': '' } : {})}
      {...(busy ? { 'data-busy': '' } : {})}
      title={b.label}
      disabled={busy}
      aria-busy={busy || undefined}
      className={`${buttonClass('default', 'xs')} ${TOUCH_AREA}`}
      onClick={(e) => {
        e.stopPropagation();
        quick.run(b.action, r);
      }}
    >
      {busy ? (
        <Icon name="refresh" size="sm" className="animate-spin" />
      ) : icon ? (
        <Icon name={b.icon} size="sm" />
      ) : null}
      {b.quick}
    </button>
  );
}

/** Сумма ссылкой на оплаты или поступления отчёта (прототип `repOpLink`); нет операций — текстом. */
function OpsLink({
  t,
  r,
  kind,
  quick,
  children,
}: {
  t: Translate;
  r: ReportRow;
  kind: 'pay' | 'in';
  quick: Quick | null;
  children: ReactNode;
}) {
  const n = kind === 'pay' ? r.payOps : r.inOps;
  if (!n || !quick?.ops || !quick.opsSee(r)) return <>{children}</>;
  const open = quick.ops;
  return (
    <button
      type="button"
      data-report-ops={kind}
      title={t(
        kind === 'pay'
          ? n > 1
            ? 'report.ops.pay_many'
            : 'report.ops.pay_one'
          : n > 1
            ? 'report.ops.in_many'
            : 'report.ops.in_one',
      )}
      className={`${linkButtonClass()} tabular-nums`}
      onClick={(e) => {
        e.stopPropagation();
        open(kind, r, e.currentTarget);
      }}
    >
      {children}
    </button>
  );
}

/** «Получено от контрагента»: «Принять», пока можно, и сумма (зелёным, когда получено всё). */
function ReceivedCell({ t, r, quick }: { t: Translate; r: ReportRow; quick: Quick | null }) {
  if (r.act === 'sub' || !((r.amount ?? 0) > 0)) return <Dash />;
  const b = quick?.step(r, 'got');
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5">
      {b ? <QuickButton b={b} r={r} quick={quick!} /> : null}
      <span className={r.received >= r.amount! ? 'text-ok' : undefined}>
        <OpsLink t={t} r={r} kind="in" quick={quick}>
          {formatSom(r.received)}
        </OpsLink>
      </span>
    </span>
  );
}

/** «Оплачено в бюджет»: «Оплатить», пока можно, сумма ссылкой; под ней — шкала оплаты и «просрочено». */
function PaidCell({ t, r, quick }: { t: Translate; r: ReportRow; quick: Quick | null }) {
  if (r.act === 'sub') return <Dash />;
  const b = quick?.step(r, 'pay');
  return (
    <span className="inline-flex flex-col items-end gap-[3px] leading-[1.2]">
      <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
        {b ? <QuickButton b={b} r={r} quick={quick!} /> : null}
        <span className="tabular-nums">
          <OpsLink t={t} r={r} kind="pay" quick={quick}>
            {formatSom(r.paid)}
          </OpsLink>
        </span>
      </span>
      <span className="inline-flex items-center gap-1">
        {r.payOverdue ? <PayOverdue t={t} icon /> : null}
        <PaymentMini t={t} r={r} />
      </span>
    </span>
  );
}

/** Столбцы, которые короткая карточка телефона показывает под названием контрагента и справа. */
const SHORT_CARD_KEYS = ['cp', 'type', 'act', 'period', 'due', 'status', 'responsible'];

/**
 * Короткая карточка отчёта на телефоне (прототип v141 modules/reports.js `mcard`; решение заказчика
 * 17.11.2026 «Меньше текста» — четыре отчёта на экране вместо полутора): под контрагентом — «вид · период
 * · до ДД.ММ · ответственный» (просроченный срок — красным), справа — статус сдачи, у отчёта «только
 * оплата» — срок и статус оплаты. В строку попадают только видимые столбцы; `title` — столбец-заголовок
 * карточки (в карточке контрагента это вид отчёта — в строке он не повторяется).
 */
export function reportShortCard(
  t: Translate,
  o: { confirm: boolean; title?: string; quick?: ReportStepQuick | null },
) {
  const quick = quickOf(t, o.quick);
  return (r: ReportRow, visible: ReadonlySet<string>): GridShortCard => {
    const payOnly = r.act === 'pay';
    const due = payOnly ? r.payDue : r.dueDate;
    const overdue = payOnly ? r.payOverdue : r.overdue;
    const parts: ReactNode[] = [];
    if (visible.has('type') && o.title !== 'type')
      parts.push(
        <span key="type">
          {r.place ? `${r.type.shortName} · ${r.place.area}` : r.type.shortName}
        </span>,
      );
    if (visible.has('period') && r.periodLabel)
      parts.push(<span key="period">{r.periodLabel}</span>);
    if (visible.has('due') && due)
      parts.push(
        <span
          key="due"
          data-short-due={overdue ? 'overdue' : ''}
          className={overdue ? 'font-semibold text-danger' : undefined}
        >
          {t('report.short.due', { date: formatDateRu(due).slice(0, 5) })}
        </span>,
      );
    if (visible.has('responsible') && r.responsible)
      parts.push(<span key="responsible">{r.responsible.shortName}</span>);
    return {
      keys: payOnly ? [...SHORT_CARD_KEYS, 'payDue', 'paymentStatus'] : SHORT_CARD_KEYS,
      sub: parts.length
        ? parts.map((part, i) => (
            <Fragment key={i}>
              {i > 0 ? ' · ' : null}
              {part}
            </Fragment>
          ))
        : undefined,
      right: (
        <ShortRight t={t} r={r} confirm={o.confirm} status={visible.has('status')} quick={quick} />
      ),
    };
  };
}

/**
 * Справа на короткой карточке (прототип v195 `mcard.right`): статус сдачи (у «только оплаты» — оплаты)
 * и кнопка первого шага, который можно сделать сейчас (`repQA1`, со значком).
 */
function ShortRight({
  t,
  r,
  confirm,
  status,
  quick,
}: {
  t: Translate;
  r: ReportRow;
  confirm: boolean;
  status: boolean;
  quick: Quick | null;
}) {
  const b = quick?.first(r) ?? null;
  const mini = !status ? null : r.act === 'pay' ? (
    <PaymentMini t={t} r={r} />
  ) : (
    <StatusMiniOf t={t} r={r} confirm={confirm} />
  );
  if (!mini && !b) return null;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {mini}
      {b ? <QuickButton b={b} r={r} quick={quick!} icon /> : null}
    </span>
  );
}

export interface ReportColumnsOptions {
  /** Вкладка «Ожидают подтверждения»: столбцы «Ждёт, дней» и «Сдал». */
  waiting: boolean;
  /** «Сдача отчётов требует подтверждения» в учётной политике: отметки и столбцы подтверждения. */
  confirm: boolean;
  /** Через сколько дней ожидания — оранжевым (учётная политика, по умолчанию 3). */
  waitDays: number;
  /** Телефон: метка «Что сделать» — на плитке рядом с видом отчёта. */
  phone: boolean;
  /** Кого вошедший замещает (версия 223, П4): столбец «Замещаю»; значок — у всех списков. */
  acting?: Acting;
  /** «Учёт оплаты налогов»: столбцы денег (задача 2.19). */
  taxpay?: boolean;
  /**
   * Быстрые кнопки шагов и ссылки на оплаты (доработки 05.12.2026, П1, П4); null — без них (Админка).
   * «Принять» в «Деньгах (сверка)» — окно поступления под отчёт (право «Учёт денег»).
   */
  quick?: ReportStepQuick | null;
  /**
   * Таблица месяца в карточке контрагента (аудит 06.12, Н-100; прототип `rmRowHtml`, `scaleMini0`): в
   * ячейках только статус — без быстрых кнопок, ссылок на оплаты и строки «когда и кем»; действия — «⋯».
   */
  bare?: boolean;
}

/**
 * Столбцы списка отчётов — как в прототипе (modules/reports.js, `reportCols`), ключи — как на сервере.
 * С «Учётом оплаты налогов» — «Получено от контрагента», «Оплачено в бюджет», «Осталось оплатить»,
 * «Статус оплаты» и «Деньги (сверка)» (задача 2.19); «Файлов» добавит 2.14. Служебные «Создал»,
 * «Изменил», «Создано», «Изменено» добавляет сам список (`REPORT_AUDIT`).
 */
export function reportColumns(t: Translate, o: ReportColumnsOptions): GridColumn<ReportRow>[] {
  const money = (v: number) => formatSom(v);
  const quick = o.bare ? null : quickOf(t, o.quick);
  // «Принять» в «Деньгах (сверка)» — у архивного, пока под отчёт получено не всё (версия 223, П1; прототип canRecv); право и область
  // «Финансовых операций» — как у «Принять» в «Получено» (docs/deviations.md п. О-149).
  const receive = (r: ReportRow) =>
    quick && listMoney(o.quick!.actor, r) && reportReceivable(r)
      ? () => quick.run('receive', r)
      : null;
  const withSum = (r: ReportRow) => r.act !== 'sub' && (r.amount ?? 0) > 0;
  const moneyColumns: GridColumn<ReportRow>[] = o.taxpay
    ? [
        {
          key: 'received',
          label: t('report.col.received'),
          type: 'money',
          width: 170,
          total: money,
          text: (r) => (withSum(r) ? formatSom(r.received, 'auto') : ''),
          cell: (r) => <ReceivedCell t={t} r={r} quick={quick} />,
          tileLine: { label: t('report.col.received_short'), amount: (r) => r.received },
        },
        {
          key: 'paid',
          label: t('report.col.paid'),
          type: 'money',
          width: 178,
          total: money,
          text: (r) => (r.act === 'sub' ? '' : formatSom(r.paid, 'auto')),
          cell: (r) => <PaidCell t={t} r={r} quick={quick} />,
          tileLine: {
            label: t('report.col.paid_short'),
            cell: (r) => <PaidTile t={t} r={r} />,
            amount: (r) => r.paid,
          },
        },
        {
          key: 'left',
          label: t('report.col.left'),
          type: 'money',
          width: 140,
          total: money,
          text: (r) => (withSum(r) ? formatSom(Math.max(0, r.amount! - r.paid), 'auto') : ''),
        },
      ]
    : [];
  const statusColumns: GridColumn<ReportRow>[] = o.taxpay
    ? [
        {
          key: 'paymentStatus',
          label: t('report.col.payment_status'),
          type: 'enum',
          width: 170,
          text: (r) => (r.act === 'sub' ? '—' : statusName(t, 'payment', r.paymentStatus)),
          cell: (r) => <PaymentStatusCell t={t} r={r} />,
        },
        {
          key: 'funds',
          label: t('report.col.funds'),
          type: 'enum',
          width: 290,
          text: (r) => fundsText(t, r),
          cell: (r) => <FundsCell t={t} r={r} onReceive={receive(r)} />,
        },
      ]
    : [];
  const statusText = (r: ReportRow) =>
    r.act === 'pay'
      ? '—'
      : [statusName(t, 'report', r.status), reportMarkText(t, r, o.confirm)]
          .filter(Boolean)
          .join(' · ');
  return [
    {
      key: 'cp',
      label: t('report.col.cp'),
      type: 'text',
      width: 220,
      text: (r) => r.contractor.name,
      cell: (r) => (
        <>
          <ActingIcon name={r.acting} />
          <span className="font-semibold">{r.contractor.name}</span>
        </>
      ),
    },
    ...(o.acting?.length
      ? [
          {
            key: 'acting',
            label: t('staff.dep.col'),
            type: 'enum',
            width: 150,
            text: (r) => r.acting ?? '',
          } satisfies GridColumn<ReportRow>,
        ]
      : []),
    {
      key: 'inn',
      label: t('report.col.inn'),
      type: 'text',
      width: 150,
      className: 'font-mono',
      text: (r) => r.contractor.inn,
    },
    {
      key: 'taxOffice',
      label: t('report.col.tax_office'),
      type: 'enum',
      width: 200,
      text: (r) => r.taxOffice ?? '',
    },
    {
      key: 'type',
      label: t('report.col.type'),
      type: 'enum',
      width: 140,
      text: (r) => r.type.shortName,
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <span title={r.place ? `${r.type.name} · ${r.place.area}` : r.type.name}>
            {r.type.shortName}
          </span>
          {/* Метка района у отчёта дополнительного места (доработки 11.12.2026, места учёта, П4). */}
          {r.place ? (
            <span data-report-place="">
              <Tag title={t('rep.card.place')}>{r.place.area}</Tag>
            </span>
          ) : null}
          {r.revision ? <Tag tone="info">{t('report.revision.tag', { n: r.revision })}</Tag> : null}
          {o.phone ? <ActPill act={r.act} label={t(`report.act.${r.act}`)} /> : null}
        </span>
      ),
    },
    {
      key: 'act',
      label: t('report.col.act'),
      type: 'enum',
      width: 175,
      desktopOnly: true,
      text: (r) => t(`report.act.${r.act}`),
      cell: (r) => <ActPill act={r.act} label={t(`report.act.${r.act}`)} />,
    },
    {
      key: 'rate',
      label: t('report.col.rate'),
      type: 'enum',
      width: 130,
      text: (r) => r.rate ?? '',
    },
    { key: 'organ', label: t('report.col.organ'), type: 'enum', width: 110, text: (r) => r.organ },
    {
      key: 'period',
      label: t('report.col.period'),
      type: 'enum',
      width: 112,
      text: (r) => r.periodLabel,
    },
    {
      key: 'due',
      label: t('report.col.due'),
      type: 'date',
      width: 176,
      text: (r) => formatDateRu(r.dueDate),
      cell: (r) => <DueCell t={t} r={r} />,
    },
    {
      key: 'days',
      label: t('report.col.days'),
      type: 'int',
      width: 132,
      text: (r) => (r.days === null ? '' : String(r.days)),
      cell: (r) => <DaysCell t={t} r={r} />,
    },
    {
      key: 'status',
      label: t('report.col.status'),
      type: 'enum',
      width: 175,
      text: statusText,
      cell: (r) => (
        <StatusCell t={t} r={r} confirm={o.confirm} quick={quick} bare={o.bare ?? false} />
      ),
    },
    ...(o.waiting
      ? ([
          {
            key: 'wait',
            label: t('report.col.wait'),
            type: 'int',
            width: 100,
            text: (r) => (r.waitDays === null ? '' : String(r.waitDays)),
            cell: (r) => <WaitCell t={t} r={r} limit={o.waitDays} />,
          },
          {
            key: 'submittedBy',
            label: t('report.col.submitted_by'),
            type: 'enum',
            width: 130,
            text: (r) => r.submittedBy?.shortName ?? r.responsible?.shortName ?? '',
          },
        ] satisfies GridColumn<ReportRow>[])
      : []),
    {
      key: 'submitted',
      label: t('report.col.submitted'),
      type: 'date',
      width: 108,
      text: (r) => (r.act === 'pay' || !r.submittedOn ? '' : formatDateRu(r.submittedOn)),
      cell: (r) =>
        r.act === 'pay' ? <Dash /> : r.submittedOn ? formatDateRu(r.submittedOn) : null,
    },
    {
      // Суммы всегда в одном порядке (решение заказчика 25.10.2026): «К уплате» → «Получено от
      // контрагента» → «Оплачено в бюджет»; на телефоне — одной строкой плитки.
      key: 'amount',
      label: t('report.col.amount'),
      type: 'money',
      width: 130,
      total: money,
      text: amountText,
      cell: (r) => <AmountCell t={t} r={r} quick={quick} />,
      // Прототип v141: у отчёта без суммы к уплате строки денег на плитке нет.
      tileLine: { amount: (r) => (r.act === 'sub' ? null : r.amount) },
    },
    ...moneyColumns,
    {
      key: 'payDue',
      label: t('report.col.pay_due'),
      type: 'date',
      width: 116,
      text: (r) => (r.act === 'sub' || !r.payDue ? '' : formatDateRu(r.payDue)),
      cell: (r) =>
        r.act === 'sub' ? (
          <Dash />
        ) : r.payDue ? (
          <span className={r.payOverdue ? 'font-semibold text-danger' : undefined}>
            {formatDateRu(r.payDue)}
          </span>
        ) : null,
    },
    ...statusColumns,
    {
      key: 'overdue',
      label: t('report.col.overdue'),
      type: 'enum',
      width: 140,
      text: (r) => overdueText(t, r),
    },
    { key: 'pays', label: t('report.col.pays'), type: 'text', width: 220, text: (r) => r.pays },
    {
      key: 'responsible',
      label: t('report.col.responsible'),
      type: 'enum',
      width: 132,
      text: (r) => r.responsible?.shortName ?? '',
    },
    {
      key: 'formCode',
      label: t('report.col.form_code'),
      type: 'text',
      width: 110,
      className: 'font-mono',
      text: (r) => r.formCode,
    },
    {
      key: 'periodFull',
      label: t('report.col.period_full'),
      type: 'text',
      width: 170,
      text: (r) => r.periodFull,
    },
    {
      key: 'dueBase',
      label: t('report.col.due_base'),
      type: 'date',
      width: 120,
      text: (r) => formatDateRu(r.dueBase),
    },
    ...(o.confirm
      ? ([
          {
            key: 'confirm',
            label: t('report.col.confirm'),
            type: 'enum',
            width: 190,
            text: (r) => reportMarkText(t, r, o.confirm),
            cell: (r) => <ConfirmCell t={t} r={r} confirm={o.confirm} quick={quick} />,
          },
          {
            key: 'confirmedOn',
            label: t('report.col.confirmed_on'),
            type: 'date',
            width: 130,
            text: (r) =>
              reportMark(r, o.confirm) === 'confirmed' && r.confirmedAt
                ? formatDateRu(bishkekDate(new Date(r.confirmedAt)))
                : '',
          },
        ] satisfies GridColumn<ReportRow>[])
      : []),
    {
      key: 'version',
      label: t('report.col.version'),
      type: 'enum',
      width: 110,
      text: (r) =>
        r.revision ? t('report.version.revision', { n: r.revision }) : t('report.version.primary'),
    },
    {
      // Аудит 06.12, Н-99 (прототип `rfiles`).
      key: 'rfiles',
      label: t('report.col.files'),
      type: 'int',
      width: 90,
      text: (r) => String(r.fileCount),
    },
    {
      key: 'ownership',
      label: t('report.col.ownership'),
      type: 'enum',
      width: 120,
      text: (r) => r.ownershipForm,
    },
    {
      key: 'regime',
      label: t('report.col.regime'),
      type: 'enum',
      width: 150,
      text: (r) => r.regime ?? '',
    },
    // Аудит полей (доработки 20.12.2026, П5; прототип v214 reportCols), скрыты по умолчанию.
    {
      key: 'cpResponsible',
      label: t('report.col.cp_responsible'),
      type: 'enum',
      width: 200,
      text: (r) => r.cpResponsible ?? '',
    },
    {
      key: 'cpService',
      label: t('report.col.cp_service'),
      type: 'enum',
      width: 210,
      text: (r) => t(`status.service.${r.cpService}`),
    },
    {
      key: 'createdHow',
      label: t('report.col.created_how'),
      type: 'enum',
      width: 130,
      text: (r) => t(`report.how.${r.createdHow}`),
    },
    {
      key: 'fixReason',
      label: t('report.col.fix_reason'),
      type: 'text',
      width: 220,
      text: (r) => r.fixReason ?? '',
    },
    {
      key: 'submittedAt',
      label: t('report.col.submitted_at'),
      type: 'datetime',
      width: 150,
      text: (r) => (r.submittedAt ? formatMomentRu(new Date(r.submittedAt)) : ''),
    },
  ];
}
