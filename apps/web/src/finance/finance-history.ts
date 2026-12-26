import {
  allocationText,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  type Allocation,
  type MoneyOpKind,
  type UiTextKey,
} from '@buhuchet/domain';
import type { Translate } from '../l10n/translate';

/*
 * Строки истории операций с остатком (задача 2.20; прототип modules/contractors.js — `log('cp', …)` у
 * списания и возврата, modules/finance.js — у перевода и обратной записи, modules/fin-op.js — `opLog`
 * у удаления). Общие для окна операции и вкладки «История» контрагента.
 */

interface HistoryChange {
  field: string;
  from?: unknown;
  to?: unknown;
}

/**
 * Подписи окна удаления по виду: у списания и возврата — «Отменить …» и вопрос «Отменить списание на
 * 300 сом?»; у остальных вопроса нет — сумма уже в шапке окна (прототип v136 opDelDlg, `T_`).
 */
export const deleteWords = (kind: MoneyOpKind) =>
  kind === 'bonus' || kind === 'refund'
    ? ({
        title: `fin.del.title_${kind}`,
        ask: `fin.del.ask_${kind}`,
        ok: `fin.del.ok_${kind}`,
        done: `fin.del.done_${kind}`,
      } as const satisfies Record<string, UiTextKey>)
    : ({
        title: 'fin.del.title',
        ask: null,
        ok: 'fin.del.ok',
        done: 'fin.del.done',
      } as const satisfies Record<string, UiTextKey | null>);

/** Знак обратной записи (прототип: `amount < 0 ? '−' : '+'`). */
export const signedSom = (amount: number) =>
  `${amount < 0 ? '−' : '+'}${formatSomWithUnit(Math.abs(amount))}`;

const valueOf = (changes: readonly HistoryChange[], field: string, key: 'from' | 'to') =>
  changes.find((c) => c.field === field)?.[key];

/**
 * Перенос другому контрагенту (версия 223, П7; прототип opMoveDo, opLog): у прежней операции — «Перенесена
 * контрагенту ОсОО «…»: 5 000 сом от 17.10.2026. Причина: …», у новой — «Перенесена от контрагента …».
 * Запись не о переносе — null.
 */
export function movedText(
  t: Translate,
  e: { changes: readonly HistoryChange[]; reason: string | null },
): string | null {
  const reason = e.reason ?? '—';
  const from = valueOf(e.changes, 'movedFrom', 'to');
  if (typeof from === 'string') return t('fin.hist.moved_from', { name: from, reason });
  const to = valueOf(e.changes, 'movedTo', 'to');
  if (typeof to !== 'string') return null;
  const amount = numberOf(valueOf(e.changes, 'amount', 'from')) ?? 0;
  // Часть поступления за обслуживание — тому, кто видит плату.
  const fee = numberOf(valueOf(e.changes, 'feeTotal', 'from')) ?? 0;
  const date = valueOf(e.changes, 'opDate', 'from') ?? valueOf(e.changes, 'paidOn', 'from');
  return t('fin.hist.moved_to', {
    name: to,
    amount: formatSomWithUnit(amount + fee),
    date: typeof date === 'string' ? formatDateRu(date) : '—',
    reason,
  });
}

/** Строки «сотрудник — сумма» из записи истории услуги. */
const bonusLines = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter(
    (b): b is { name: string; amount: number } =>
      typeof b === 'object' &&
      b !== null &&
      typeof (b as { name?: unknown }).name === 'string' &&
      typeof (b as { amount?: unknown }).amount === 'number',
  );

/** «Алишер Т. — 500 сом, …» (прототип `svcBonusTxt`). */
export const serviceBonusList = (
  t: Translate,
  lines: readonly { name: string; amount: number }[],
): string =>
  lines
    .map((b) => t('fin.svc.bonus.line', { name: b.name, amount: formatSomWithUnit(b.amount) }))
    .join(', ');

/** «Бонусы сотрудникам: …» или «Бонусы сотрудникам убраны» (прототип serviceDlg: `bTxt`). */
const serviceBonusesText = (t: Translate, lines: readonly { name: string; amount: number }[]) =>
  lines.length
    ? t('fin.svc.hist.bonuses', { list: serviceBonusList(t, lines) })
    : t('fin.svc.hist.bonuses_off');

/**
 * Удаление операции (прототип opLog): «Списание отменено: списание в бонус на 300 сом от 18.10.2026.
 * Причина: …». Вид, сумма и дата — из записи истории, иначе — из самой операции.
 */
export function operationDeletedText(
  t: Translate,
  changes: readonly HistoryChange[],
  reason: string | null,
  fallback?: { kind: MoneyOpKind; amount: number; date: string },
): string | null {
  const kind = valueOf(changes, 'kind', 'from');
  const amount = valueOf(changes, 'amount', 'from');
  const date = valueOf(changes, 'opDate', 'from');
  // Часть за обслуживание — тому, кто видит плату (сервер иначе её не отдаёт): сумма всего поступления.
  const fee = valueOf(changes, 'feeTotal', 'from');
  const k = (typeof kind === 'string' ? kind : fallback?.kind) as MoneyOpKind | undefined;
  const sum =
    typeof amount === 'number' ? amount + (typeof fee === 'number' ? fee : 0) : fallback?.amount;
  const day = typeof date === 'string' ? date : fallback?.date;
  if (!k || sum === undefined || !day) return null;
  const params = {
    done: t(deleteWords(k).done),
    kind: t(`money.op.${k}`).toLowerCase(),
    amount: formatSomWithUnit(Math.abs(sum)),
    date: formatDateRu(day),
  };
  return reason ? t('fin.hist.deleted_why', { ...params, reason }) : t('fin.hist.deleted', params);
}

/**
 * Ввод операции в истории контрагента: «Списано в бонус 300 сом», «Возврат контрагенту 300 сом»,
 * «Перевод 300 сом со счёта организации на счёт Иванова А.», «Обратная запись к поступлению от
 * 17.10.2026: −100 сом». Поступление и оплата налога — не здесь (null).
 */
export function operationCreatedText(
  t: Translate,
  changes: readonly HistoryChange[],
): string | null {
  const kind = valueOf(changes, 'kind', 'to');
  const amount = valueOf(changes, 'amount', 'to');
  if (typeof amount !== 'number') return null;
  switch (kind) {
    case 'bonus':
      return t('fin.hist.bonus', { amount: formatSomWithUnit(amount) });
    case 'refund':
      return t('fin.hist.refund', { amount: formatSomWithUnit(amount) });
    case 'xfer': {
      const holder = valueOf(changes, 'holder', 'to');
      return t('fin.hist.xfer', {
        amount: formatSomWithUnit(amount),
        name: typeof holder === 'string' ? holder : '—',
      });
    }
    case 'corr': {
      const receipt = valueOf(changes, 'receipt', 'to');
      // Исправление по аудиту 06.12 — не к поступлению: «Обратная запись −X: причина».
      if (typeof receipt !== 'string') {
        const note = valueOf(changes, 'note', 'to');
        return t('fin.hist.correction', {
          amount: signedSom(amount),
          reason: typeof note === 'string' ? note : '—',
        });
      }
      return t('fin.hist.corr', {
        date: typeof receipt === 'string' ? formatDateRu(receipt) : '—',
        amount: signedSom(amount),
      });
    }
    default:
      return null;
  }
}

/**
 * Запись поступления в окне операции (прототип inDlg: «Поступление 5 000 сом записано»): вся сумма,
 * часть за обслуживание — если сервер её отдал.
 */
export function receiptCreatedText(t: Translate, changes: readonly HistoryChange[]): string | null {
  const total = valueOf(changes, 'total', 'to');
  if (typeof total !== 'number') return null;
  const fee = valueOf(changes, 'feeTotal', 'to');
  return t('fin.hist.receipt_created', {
    amount: formatSomWithUnit(total + (typeof fee === 'number' ? fee : 0)),
  });
}

const numberOf = (v: unknown): number | null => (typeof v === 'number' ? v : null);

const reportAmounts = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter(
    (a): a is { report: string; amount: number } =>
      typeof a === 'object' &&
      a !== null &&
      typeof a.report === 'string' &&
      typeof a.amount === 'number',
  );

const monthAmounts = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter(
    (a): a is { month: string; amount: number } =>
      typeof a === 'object' &&
      a !== null &&
      typeof a.month === 'string' &&
      /^\d{4}-\d{2}$/.test(a.month) &&
      typeof a.amount === 'number',
  );

/** Счёт в истории (прототип accName): «счёт организации», «счёт Иванова А.». */
function holderText(t: Translate, v: unknown): string {
  const h = typeof v === 'object' && v !== null ? (v as { kind?: unknown; name?: unknown }) : null;
  if (!h) return '—';
  if (h.kind === 'org') return t('fin.hist.acc_org');
  return t('fin.hist.acc_emp', { name: typeof h.name === 'string' ? h.name : '—' });
}

/** Целые сомы без копеек (прототип `fmtM(x, false)`): «21 490». */
const wholeSom = (x: number) => formatSom(Math.round(x / 100) * 100, 'auto');

/**
 * Детализация поступления (прототип allocText): «НДС 09.2026 — 3 000; обслуживание октябрь 2026 —
 * 14 000; аванс — 1 000» — целые сомы, как `fmtM(x, false)`; без строк — «аванс».
 */
function detailText(
  t: Translate,
  reports: readonly { report: string; amount: number }[],
  fee: readonly { month: string; amount: number }[],
  tax: number | null,
): string {
  const list = [
    ...reports.map((a) => `${a.report} — ${wholeSom(a.amount)}`),
    ...fee.map((a) =>
      t('fee.hist.receipt_item', {
        month: monthLabel(a.month as `${number}-${number}`),
        amount: wholeSom(a.amount),
      }),
    ),
  ];
  const advance = tax === null ? 0 : tax - reports.reduce((sum, a) => sum + a.amount, 0);
  if (list.length && advance > 0)
    list.push(t('cp.hist.receipt_advance', { amount: wholeSom(advance) }));
  return list.join('; ') || t('fin.hist.alloc_none');
}

/** «Возвращён аванс за обслуживание …», «Возврат по услуге …. Причина: …» (версия 223, П8). */
export const refundText = (
  t: Translate,
  key: 'fin.back.hist_fee' | 'fin.back.hist_svc',
  amount: number,
  reason: string | null,
) => {
  const text = t(key, { amount: formatSomWithUnit(amount) });
  return reason ? t('fin.back.why', { text, reason }) : text;
};

const withReason = (t: Translate, parts: readonly string[], reason: string | null) =>
  reason
    ? t('fin.hist.edited_why', { what: parts.join('; '), reason })
    : t('fin.hist.edited', { what: parts.join('; ') });

/**
 * Изменение операции или поступления (прототип opEditDlg и inDlg с `edit`, opLog): «Изменено: сумма
 * 1 000,00 → 1 200,00 сом; дата 18.10.2026 → 17.10.2026; счёт: счёт организации → счёт Иванова А.;
 * примечание «—» → «…». Причина: …». Поступление — «общая сумма …», «детализация «…» → «…»». Запись
 * не об изменении (без поля `kind`) — null.
 */
export function operationEditedText(
  t: Translate,
  changes: readonly HistoryChange[],
  reason: string | null,
): string | null {
  const kind = valueOf(changes, 'kind', 'to');
  if (typeof kind !== 'string') return null;
  const parts: string[] = [];
  const amount = changes.find((c) => c.field === 'amount');
  if (amount) {
    const corr = kind === 'corr';
    const som = (v: unknown) => {
      const n = numberOf(v) ?? 0;
      return corr ? `${n < 0 ? '−' : '+'}${formatSom(Math.abs(n))}` : formatSom(n);
    };
    parts.push(t('fin.hist.ch.amount', { from: som(amount.from), to: som(amount.to) }));
  }
  const total = changes.find((c) => c.field === 'total');
  const fee = changes.find((c) => c.field === 'feeTotal');
  if (total) {
    const from = (numberOf(total.from) ?? 0) + (numberOf(fee?.from) ?? 0);
    const to = (numberOf(total.to) ?? 0) + (numberOf(fee?.to) ?? 0);
    if (from !== to)
      parts.push(t('fin.hist.ch.total', { from: formatSom(from), to: formatSom(to) }));
  }
  const date = changes.find((c) => c.field === 'opDate');
  if (date && typeof date.from === 'string' && typeof date.to === 'string')
    parts.push(t('fin.hist.ch.date', { from: formatDateRu(date.from), to: formatDateRu(date.to) }));
  const allocs = changes.find((c) => c.field === 'allocations');
  const feeAllocs = changes.find((c) => c.field === 'feeAllocations');
  if (allocs || feeAllocs) {
    const from = detailText(
      t,
      reportAmounts(allocs?.from),
      monthAmounts(feeAllocs?.from),
      numberOf(total?.from),
    );
    const to = detailText(
      t,
      reportAmounts(allocs?.to),
      monthAmounts(feeAllocs?.to),
      numberOf(total?.to),
    );
    if (from !== to) parts.push(t('fin.hist.ch.alloc', { from, to }));
  }
  const holder = changes.find((c) => c.field === 'holder');
  if (holder)
    parts.push(
      t('fin.hist.ch.holder', { from: holderText(t, holder.from), to: holderText(t, holder.to) }),
    );
  const note = changes.find((c) => c.field === 'note');
  if (note)
    parts.push(
      t('fin.hist.ch.note', {
        from: (typeof note.from === 'string' && note.from) || '—',
        to: (typeof note.to === 'string' && note.to) || '—',
      }),
    );
  // Поступление, сохранённое без изменений (прототип inDlg с `edit`).
  if (!parts.length) return kind === 'in' && changes.length === 1 ? t('fin.hist.in_same') : null;
  return withReason(t, parts, reason);
}

/**
 * Изменение оплаты за обслуживание (прототип contractor-card.js, `ent:'fp'`): «Изменено: сумма 14 000,00
 * → 16 000,00 сом; дата …; месяцы «октябрь 2026 — 14 000» → «…»; куда: … → …; примечание. Причина: …».
 */
export function feePaymentEditedText(
  t: Translate,
  changes: readonly HistoryChange[],
  reason: string | null,
): string | null {
  const parts: string[] = [];
  const amount = changes.find((c) => c.field === 'amount');
  if (amount && amount.to !== undefined)
    parts.push(
      t('fin.hist.ch.amount', {
        from: formatSom(numberOf(amount.from) ?? 0),
        to: formatSom(numberOf(amount.to) ?? 0),
      }),
    );
  const date = changes.find((c) => c.field === 'paidOn');
  if (date && typeof date.from === 'string' && typeof date.to === 'string')
    parts.push(t('fin.hist.ch.date', { from: formatDateRu(date.from), to: formatDateRu(date.to) }));
  const alloc = changes.find((c) => c.field === 'allocation');
  if (alloc) {
    const text = (v: unknown) =>
      allocationText(t, 0, monthAmounts(v) as Allocation) || t('fin.hist.alloc_none');
    parts.push(t('fin.hist.ch.months', { from: text(alloc.from), to: text(alloc.to) }));
  }
  const to = changes.find((c) => c.field === 'to');
  if (to && typeof to.from === 'string' && typeof to.to === 'string')
    parts.push(t('fin.hist.ch.to', { from: to.from, to: to.to }));
  if (changes.some((c) => c.field === 'note')) parts.push(t('fin.hist.ch.note_word'));
  // Сохранена без изменений (прототип feePayDlg с `edit`).
  if (!parts.length) return changes.length ? null : t('fin.hist.fee_same');
  return withReason(t, parts, reason);
}

/**
 * Удаление оплаты за обслуживание (прототип opDelDlg, opLog): «Операция удалена: оплата за обслуживание
 * на 14 000 сом от 18.10.2026. Причина: …»; часть поступления — «Удалена вместе с поступлением от …».
 */
export function feePaymentDeletedText(
  t: Translate,
  changes: readonly HistoryChange[],
  reason: string | null,
): string | null {
  const receipt = valueOf(changes, 'receipt', 'from');
  if (typeof receipt === 'string') {
    const text = t('fin.hist.fee_receipt_deleted', { date: formatDateRu(receipt) });
    return reason ? `${text} (${reason})` : text;
  }
  const amount = numberOf(valueOf(changes, 'amount', 'from'));
  const date = valueOf(changes, 'paidOn', 'from');
  if (amount === null || typeof date !== 'string') return null;
  const params = { amount: formatSomWithUnit(amount), date: formatDateRu(date) };
  if (valueOf(changes, 'back', 'from')) {
    const text = t('fin.back.hist_del', params);
    return reason ? t('fin.back.why', { text, reason }) : text;
  }
  return reason
    ? t('fin.hist.fee_deleted_why', { ...params, reason })
    : t('fin.hist.fee_deleted', params);
}

/**
 * История разовой услуги и её оплат (задача 2.22; прототип services.js — `log('s', …)`, fin-op.js —
 * opLog с `sp` и `svc`): «Разовая услуга «…» на 5 000 сом, оплачена», «Изменено: стоимость 5 000,00 →
 * 6 000,00 сом; дата … Причина: …», «Услуга изменена», «Оплата 2 000 сом», «Операция удалена: разовая
 * услуга на 5 000 сом от 01.10.2026. Причина: …»; изменение оплаты — как у операции. Файлы — как в
 * карточке отчёта. Общие для карточки услуги, окна оплаты и вкладки «История» контрагента.
 */
export function serviceHistoryText(
  t: Translate,
  e: {
    entity: string;
    action: string;
    changes: readonly HistoryChange[];
    reason: string | null;
  },
  fileText: () => string,
): string {
  if (e.action.startsWith('file_')) return fileText();
  const moved = movedText(t, e);
  if (moved) return moved;
  const payment = e.entity === 'one_off_service_payment';
  const amountTo = numberOf(valueOf(e.changes, 'amount', 'to'));
  if (e.action === 'create') {
    if (payment)
      return valueOf(e.changes, 'back', 'to')
        ? refundText(t, 'fin.back.hist_svc', amountTo ?? 0, e.reason)
        : t('fin.svc.hist.pay', { amount: formatSomWithUnit(amountTo ?? 0) });
    const name = valueOf(e.changes, 'name', 'to');
    const created = t(
      valueOf(e.changes, 'paid', 'to') ? 'fin.svc.hist.created_paid' : 'fin.svc.hist.created',
      {
        name: typeof name === 'string' ? name : '',
        amount: formatSomWithUnit(amountTo ?? 0),
      },
    );
    // Прототип serviceDlg: «Разовая услуга «…» на … . Бонусы сотрудникам: …».
    const lines = bonusLines(valueOf(e.changes, 'bonuses', 'to'));
    return lines.length ? `${created}. ${serviceBonusesText(t, lines)}` : created;
  }
  if (e.action === 'delete') {
    const amount = numberOf(valueOf(e.changes, 'amount', 'from'));
    const date = valueOf(e.changes, payment ? 'paidOn' : 'serviceDate', 'from');
    const params = {
      done: t('fin.del.done'),
      kind: t(
        !payment
          ? 'files.kind.one_off_service'
          : valueOf(e.changes, 'back', 'from')
            ? 'fin.back.svc'
            : 'fin.sp.kind',
      ).toLowerCase(),
      amount: formatSomWithUnit(amount ?? 0),
      date: typeof date === 'string' ? formatDateRu(date) : '—',
    };
    return e.reason
      ? t('fin.hist.deleted_why', { ...params, reason: e.reason })
      : t('fin.hist.deleted', params);
  }
  // Бонусы меняются отдельной записью (прототип serviceDlg: `bCh`).
  const bonuses = payment ? undefined : e.changes.find((c) => c.field === 'bonuses');
  if (bonuses && e.changes.length === 1) return serviceBonusesText(t, bonusLines(bonuses.to));
  const parts: string[] = [];
  // Другой контрагент (версия 223, П9; прототип `serviceDlg`: `ch.unshift('контрагент …')`).
  const contractor = payment ? undefined : e.changes.find((c) => c.field === 'contractor');
  if (typeof contractor?.from === 'string' && typeof contractor.to === 'string')
    parts.push(t('fin.svc.hist.ch.contractor', { from: contractor.from, to: contractor.to }));
  const amount = e.changes.find((c) => c.field === 'amount');
  if (amount)
    parts.push(
      t(payment ? 'fin.hist.ch.amount' : 'fin.svc.hist.ch.amount', {
        from: formatSom(numberOf(amount.from) ?? 0),
        to: formatSom(numberOf(amount.to) ?? 0),
      }),
    );
  const date = e.changes.find((c) => c.field === (payment ? 'paidOn' : 'serviceDate'));
  if (date && typeof date.from === 'string' && typeof date.to === 'string')
    parts.push(t('fin.hist.ch.date', { from: formatDateRu(date.from), to: formatDateRu(date.to) }));
  const note = payment ? e.changes.find((c) => c.field === 'note') : undefined;
  if (note)
    parts.push(
      t('fin.hist.ch.note', {
        from: (typeof note.from === 'string' && note.from) || '—',
        to: (typeof note.to === 'string' && note.to) || '—',
      }),
    );
  // Услуга без смены контрагента, стоимости и даты — «Услуга изменена» (прототип serviceDlg).
  if (!payment && !parts.length) return t('fin.svc.hist.edited');
  if (!parts.length) return t('fin.edit.same');
  return withReason(t, parts, e.reason);
}
