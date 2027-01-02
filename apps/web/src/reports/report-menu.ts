import {
  OPEN_REPORT_STATUSES,
  reportBack,
  reportConfirmRefusal,
  reportHasAmount,
  reportNotRequiredAllowed,
  reportWaiting,
  type ReportFacts,
} from '@buhuchet/domain';
import { formatSomWithUnit, monthLabel, type YearMonth } from '@buhuchet/domain';
import type { ReportRow } from '@buhuchet/shared';
import type { ActionEntry, ActionItem } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { payFirstWhy, reportReceivable, reportWaitsPayment } from '../money/report-money';
import type { MonthShut } from '../mgmt/close/month-shut';
import { statusName } from '../status/status-view';

/** Действия с отчётом из меню, кнопок карточки и шагов шкалы. */
export type ReportAction =
  | 'open'
  | 'type'
  | 'submit'
  | 'start'
  | 'confirm'
  | 'fix'
  | 'reject'
  | 'due'
  | 'amount'
  | 'receive'
  | 'pay'
  | 'remind'
  | 'file'
  | 'revision'
  | 'rollback'
  | 'cancel_pay'
  | 'not_required'
  | 'past_undo';

/** Что делают пункты меню отчёта: открывают окно или спрашивают. */
export type ReportMenuRun = Record<ReportAction, (r: ReportRow) => void>;

/** Строка списка (прежних версий в списке нет) или карточка отчёта. */
export type ReportMenuRow = ReportRow & { superseded?: boolean };

/**
 * Кто действует: права пунктов меню, учётная политика (подтверждение сдачи, «Файлы в карточках»),
 * вошедший сотрудник (свой сданный отчёт он не подтверждает, кроме владельца).
 */
export interface ReportActor {
  employeeId: string | null;
  /** Кого он сегодня замещает (версия 223, П4). */
  actingFor?: readonly string[];
  isOwner: boolean;
  confirmOn: boolean;
  filesOn: boolean;
  /** «Учёт оплаты налогов» и «Сдача отчёта только после оплаты» (учётная политика). */
  taxpay: boolean;
  payFirst: boolean;
  /**
   * «Статус «В работе» у отчётов» и «Частичная оплата налога» учётной политики (доработки 05.12.2026,
   * П3): выключены — «Взять в работу» нет, шкалы сдачи и оплаты из двух шагов.
   */
  inWork: boolean;
  partPay: boolean;
  /** Почему отчёт закрытого месяца менять нельзя (версия 229, Н6); нет — функции «Учёт» нет. */
  shut?: MonthShut;
  /**
   * Область «Финансовых операций» — «Все контрагенты»; иначе только контрагенты, за которых отвечает
   * сам (быстрые «Принять», «Оплатить» и суммы-ссылки списка, docs/deviations.md п. О-149).
   */
  finAll: boolean;
  can: Readonly<
    Record<
      | 'changeStatus'
      | 'repDue'
      | 'repConfirm'
      | 'changeSum'
      | 'rollback'
      | 'filesUpload'
      | 'assign'
      | 'money'
      | 'finView',
      boolean
    >
  >;
}

/** Отчёт глазами правил: подтверждён ли и кто сдал (сотрудник). */
export const reportFacts = (r: ReportMenuRow): ReportFacts => ({
  status: r.status,
  act: r.act,
  superseded: r.superseded ?? false,
  confirmed: r.confirmedAt !== null,
  submittedBy: r.submittedBy?.id ?? null,
  closedSubmit: r.closedSubmit ?? false,
  closedPay: r.closedPay ?? false,
});

/** Почему нельзя «Подтвердить» и «На исправление» (прототип repConfWhy); null — можно. */
export function confirmRefusal(r: ReportMenuRow, actor: ReportActor) {
  return reportConfirmRefusal(
    reportFacts(r),
    { canConfirm: actor.can.repConfirm, userId: actor.employeeId, isOwner: actor.isOwner },
    actor.confirmOn,
  );
}

/** Причина закрытого месяца (прототип `mcRep`): прежняя версия уже заменена, её месяц не мешает. */
export const reportShut = (r: ReportMenuRow, actor: ReportActor): string =>
  r.superseded ? '' : (actor.shut?.('rep', r.dueDate) ?? '');

/** Что закрытый месяц не даёт; повторная сдача после отказа органа остаётся (Н7а, прототип `mcRej`). */
export const shutActionWhy = (action: string, r: ReportMenuRow, actor: ReportActor): string =>
  SHUT_ACTIONS.has(action) && !(action === 'submit' && r.status === 'needs_fix')
    ? reportShut(r, actor)
    : '';
const SHUT_ACTIONS: ReadonlySet<string> = new Set<ReportAction>([
  'submit',
  'start',
  'due',
  'amount',
  'rollback',
  'not_required',
  'past_undo',
]);

/** Куда откатить на шаг (прототип scBack): шаг, отказ «сначала уточнённую версию» или null. */
export const reportBackOf = (r: ReportMenuRow, actor: ReportActor) =>
  reportBack(reportFacts(r), actor.confirmOn, actor.inWork);

const locked = (ok: boolean, reason: string): Partial<ActionItem> =>
  ok ? {} : { disabled: true, reason };

/**
 * Пункты меню отчёта (прототип modules/reports.js, `reportActions`): «Открыть карточку»; у несданного
 * со сдачей — «Отметить сданным», у «К сдаче» — «Взять в работу»; у ждущего подтверждения —
 * «Подтвердить» и «На исправление»; у сданного — «Требует исправления»; «Изменить срок»; у вида с
 * уплатой — «Указать сумму»; «Прикрепить файл» (с «Файлами в карточках» и правом «Загружать файлы»);
 * у сданного — «Создать уточнённый»; черта; откат сдачи на шаг у любого статуса, где он есть («Снять
 * подтверждение», «Снять «Не требуется»» или «Откатить в «…»»), «Отменить последнюю оплату» и «Не
 * требуется» — полной шкалы в карточке нет (доработки 05.12.2026, П2; прототип v195). Без права пункт
 * виден бледным с причиной. У прежней версии (её открывают из «Версий» карточки) сервер действия
 * отклоняет — в меню только «Прикрепить файл» и откат с причиной. `card` — меню «Действия» карточки:
 * без пунктов, которые уже стоят кнопками шагов (`STEP_ACTIONS`). С «Учётом оплаты налогов» у отчёта,
 * который ждёт оплаты, — «Принять деньги» и «Отметить оплаченным» (право «Учёт денег»); при «Сдаче
 * только после оплаты» «Отметить сданным» без оплаты неактивна с причиной (задача 2.19).
 */
export function reportMenuEntries({
  t,
  actor,
  run,
  card = false,
  typeKnown,
}: {
  t: Translate;
  actor: ReportActor;
  run: ReportMenuRun;
  card?: boolean;
  /**
   * Вид отчёта есть в справочнике видов — тогда второй пункт «Подробнее о виде отчёта» (прототип v182
   * `reportActions`; план 01.12.2026, этап 2, П12), и у прежней версии тоже. Не задано — пункта нет.
   */
  typeKnown?: (r: ReportMenuRow) => boolean;
}): (r: ReportMenuRow) => ActionEntry[] {
  const no = t('report.menu.no_status');
  return (r) => {
    const facts = reportFacts(r);
    const cs = actor.can.changeStatus;
    // У вида «Уплата» шкалы сдачи нет (прототип `st = '—'`).
    const st = r.act === 'pay' ? null : r.status;
    const item = (id: ReportAction, rest: Omit<ActionItem, 'id' | 'run'>): ActionItem => ({
      id,
      ...rest,
      run: () => run[id](r),
    });
    const items: ActionEntry[] = card
      ? []
      : [item('open', { label: t('report.act.open'), icon: 'file' })];
    if (typeKnown?.(r)) items.push(item('type', { label: t('report.act.type'), icon: 'info' }));
    const file =
      actor.filesOn && actor.can.filesUpload
        ? [item('file', { label: t('report.act.file'), icon: 'clip' })]
        : [];
    // ОТКЛОНЕНИЕ: docs/deviations.md#Б-7 (решение «А») — в прототипе у прежней версии меню как у последней.
    if (facts.superseded) {
      const old = st === 'submitted' ? [rollbackItem(t, r, actor, item)] : [];
      return [...items, ...file, ...(old.length ? [SEP, ...old] : [])];
    }
    if (st && OPEN_REPORT_STATUSES.has(st)) {
      const why = payFirstWhy(t, r, actor.taxpay && actor.payFirst);
      items.push(
        item('submit', {
          label: t('report.act.submit'),
          icon: 'send',
          ...locked(cs && !why, cs ? why : no),
        }),
      );
    }
    // «Взять в работу» — только при включённом «Статусе «В работе»» (прототип v195 `repWorkOn`).
    if (st === 'todo' && actor.inWork)
      items.push(item('start', { label: t('report.act.start'), icon: 'clock', ...locked(cs, no) }));
    if (reportWaiting(facts, actor.confirmOn)) {
      const why = confirmRefusal(r, actor);
      const lock = locked(!why, why ? t(`err.${why}`) : '');
      items.push(
        item('confirm', {
          label: t('report.act.confirm'),
          icon: 'check',
          sub: t('report.act.confirm_sub'),
          ...lock,
        }),
        item('fix', {
          label: t('report.act.fix'),
          icon: 'refresh',
          danger: true,
          sub: t('report.act.fix_sub'),
          ...lock,
        }),
      );
    }
    if (st === 'submitted')
      items.push(
        item('reject', {
          label: t('report.act.reject'),
          icon: 'alert',
          sub: t('report.act.reject_sub'),
          ...locked(cs, no),
        }),
      );
    if (r.act !== 'pay' && OPEN_REPORT_STATUSES.has(r.status))
      items.push(
        item('due', {
          label: t('report.menu.due'),
          icon: 'calendar',
          ...locked(actor.can.repDue, t('report.menu.due_no')),
        }),
      );
    if (reportHasAmount(r.act) && r.status !== 'not_required')
      items.push(
        item('amount', {
          label: t('report.act.amount'),
          icon: 'coins',
          ...locked(actor.can.changeSum, t('report.act.amount_no')),
        }),
      );
    if (actor.taxpay && reportWaitsPayment(r)) {
      const money = locked(actor.can.money, t('report.act.money_no'));
      const f = r.funds;
      if (reportReceivable(r))
        items.push(
          item('receive', {
            label: t('report.act.receive'),
            icon: 'download',
            sub: t('report.act.receive_sub'),
            ...money,
          }),
        );
      items.push(
        item('pay', {
          label: t('report.act.mark_paid'),
          icon: 'wallet',
          ...(f?.state === 'enough'
            ? {}
            : {
                sub:
                  f?.state === 'short'
                    ? t('report.act.pay_short_n', { amount: formatSomWithUnit(f.short) })
                    : t('report.act.pay_short'),
              }),
          ...money,
        }),
        // Прототип: «Напомнить в WhatsApp» без отдельного права (`waDlg({r})`).
        item('remind', { label: t('btn.remind_wa'), icon: 'chat' }),
      );
    }
    items.push(...file);
    if (st === 'submitted')
      items.push(
        item('revision', { label: t('report.menu.revision'), icon: 'repeat', ...locked(cs, no) }),
      );
    const tail: ActionEntry[] = [];
    if (st && reportBackOf(r, actor)) tail.push(rollbackItem(t, r, actor, item));
    const cancel = cancelPayItem(t, r, actor, item);
    if (cancel) tail.push(cancel);
    if (reportNotRequiredAllowed(facts, actor.confirmOn))
      tail.push(
        item('not_required', {
          label: t('report.act.not_required'),
          icon: 'ban',
          ...locked(cs, no),
        }),
      );
    // Только владелец (версия 229, Р4; прототип `rc-more`): вернуть закрытое окном «Закрыть прошлые отчёты».
    if (r.closed && actor.isOwner)
      tail.push(
        item('past_undo', {
          label: t('report.past.undo'),
          icon: 'history',
          sub: t('report.past.undo_sub'),
        }),
      );
    const all = (tail.length ? [...items, SEP, ...tail] : items).map((x): ActionEntry => {
      const why = 'separator' in x ? '' : shutActionWhy(x.id, r, actor);
      return why ? { ...x, disabled: true, reason: why } : x;
    });
    return card ? withoutSteps(all) : all;
  };
}

const SEP: ActionEntry = { id: 'sep', separator: true };

/**
 * Пункты, которые в карточке стоят кнопками шагов (прототип v195 `RL_DUP`): в «Действиях» карточки
 * их нет.
 */
const STEP_ACTIONS: ReadonlySet<string> = new Set<ReportAction>([
  'open',
  'submit',
  'confirm',
  'fix',
  'amount',
  'receive',
  'pay',
]);

/** Меню карточки без пунктов-шагов; черта — только между пунктами (прототип `rc-more`). */
function withoutSteps(items: ActionEntry[]): ActionEntry[] {
  const kept = items.filter((x) => !STEP_ACTIONS.has(x.id));
  const sep = (x: ActionEntry | undefined) => !!x && 'separator' in x;
  return kept.filter((x, k) => !sep(x) || (k > 0 && k < kept.length - 1 && !sep(kept[k - 1])));
}

/**
 * «Отменить последнюю оплату» (прототип v195 `scBack('pay')` в «Действиях»): у вида с уплатой при «Учёте
 * оплаты налогов», когда оплата есть; без права «Откат статусов» или «Учёт денег» — бледный с
 * причиной; месяц последней оплаты закрыт (видно по карточке) — тоже.
 */
function cancelPayItem(
  t: Translate,
  r: ReportMenuRow & { money?: { cancelClosed: string | null } | null },
  actor: ReportActor,
  item: (id: ReportAction, rest: Omit<ActionItem, 'id' | 'run'>) => ActionItem,
): ActionItem | null {
  if (!actor.taxpay || !reportHasAmount(r.act) || !(r.paid > 0)) return null;
  const closed = r.money?.cancelClosed ?? null;
  if (r.closedPay) return null;
  const reason = !actor.can.rollback
    ? t('status.need_rollback_right')
    : !actor.can.money
      ? t('report.act.money_no')
      : closed
        ? t('err.payment_month_closed', { month: monthLabel(closed as YearMonth) })
        : '';
  return item('cancel_pay', {
    label: t('report.act.cancel_pay'),
    icon: 'history',
    sub: t('report.act.cancel_pay_sub'),
    ...locked(!reason, reason),
  });
}

/** «Снять подтверждение» или «Откатить в «…»» (прототип: без права — с причиной, у прежней версии — «—»). */
function rollbackItem(
  t: Translate,
  r: ReportMenuRow,
  actor: ReportActor,
  item: (id: ReportAction, rest: Omit<ActionItem, 'id' | 'run'>) => ActionItem,
): ActionItem {
  const back = reportBackOf(r, actor);
  const to = back && 'to' in back ? back.to : null;
  const label =
    to === 'waiting'
      ? t('status.unconfirm')
      : r.status === 'not_required'
        ? t('report.act.unset_na')
        : t('status.rollback_to', { name: to ? statusName(t, 'report', to) : '—' });
  const reason = !actor.can.rollback
    ? t('status.need_rollback_right')
    : back && 'refusal' in back
      ? t(`err.${back.refusal}`)
      : '';
  return item('rollback', { label, icon: 'history', ...locked(!reason && !!to, reason) });
}

/**
 * Последствия отката (прототип rollbackDlg): снять подтверждение — отчёт снова ждёт подтверждения; шаг
 * назад у «Не требуется» — отчёт снова активен, у просроченного —
 * снова в просроченных, у сданного снимается дата сдачи, «Требует исправления» снова ждёт
 * подтверждения; файлы не удаляются.
 */
export function reportRollbackEffect(
  t: Translate,
  r: ReportMenuRow,
  to: string,
  o: { confirmOn: boolean; today: string },
): string {
  if (to === 'waiting') {
    return r.confirmedBy
      ? t('report.rollback.unconfirm_by', { who: r.confirmedBy.shortName })
      : t('status.unconfirm_effect');
  }
  const st = r.status;
  return [
    st === 'not_required' ? t('report.rollback.effect_none') : '',
    r.dueDate < o.today && (to === 'todo' || to === 'in_progress') && st !== 'needs_fix'
      ? t('report.rollback.effect_todo')
      : '',
    st === 'submitted' ? t('report.rollback.effect_date') : '',
    st === 'needs_fix' && o.confirmOn ? t('report.rollback.effect_wait') : '',
    t('report.rollback.effect_files'),
  ]
    .filter(Boolean)
    .join(' ');
}

/** «НДС · ОсОО «Ала-Тоо» · сентябрь 2026» под заголовком окон отчёта (прототип `sub`). */
export const reportSub = (r: ReportRow, name: 'short' | 'full' = 'short') =>
  `${name === 'full' ? r.type.name : r.type.shortName} · ${r.contractor.name} · ${r.periodFull}`;
