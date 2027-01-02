import { viaText } from '../status/via';
import {
  bishkekDate,
  bishkekTime,
  formatDateRu,
  formatSomWithUnit,
  type UiTextKey,
} from '@buhuchet/domain';
import type { ReportHistoryEntry } from '@buhuchet/shared';
import type { TimelineItem } from '@buhuchet/ui';
import { fileHistoryText } from '../files/file-history';
import type { Translate } from '../l10n/translate';
import { withHandover } from '../staff/handover-mark';
import { statusName } from '../status/status-view';

type Change = ReportHistoryEntry['changes'][number];

/** Подписи полей отчёта в истории «было → стало». */
const FIELD_LABEL: Readonly<Record<string, UiTextKey>> = {
  amount: 'report.hist.field.amount',
  dueDate: 'report.hist.field.due_date',
  payDue: 'report.hist.field.pay_due',
  periodStart: 'report.hist.field.period_start',
  eventDate: 'report.hist.field.event_date',
  submittedOn: 'report.hist.field.submitted_on',
  responsibleEmployeeId: 'report.hist.field.responsible',
  status: 'report.hist.field.status',
};

const DATE_FIELDS = new Set(['dueDate', 'payDue', 'periodStart', 'eventDate', 'submittedOn']);

/** Строка суммы в истории: «ЕНС-04 · безналичная выручка, 4 %: выручка 300 000 сом, налог 12 000 сом». */
interface LineValue {
  label: string;
  revenue: number | null;
  tax: number;
}

const isLines = (v: unknown): v is LineValue[] =>
  Array.isArray(v) && v.every((l) => typeof l === 'object' && l !== null && 'label' in l);

/** Строки суммы словами (прототип linesTxt). */
export function linesText(t: Translate, lines: readonly LineValue[]): string {
  return lines
    .map((l) =>
      t('report.hist.line', {
        label: l.label,
        revenue:
          l.revenue === null
            ? ''
            : t('report.hist.line_revenue', { revenue: formatSomWithUnit(l.revenue) }),
        tax: formatSomWithUnit(l.tax),
      }),
    )
    .join('; ');
}

/** Значение поля словами: сумма — «1 250,50 сом», пустая — «не указана»; дата — ДД.ММ.ГГГГ. */
function valueText(t: Translate, field: string, v: unknown): string {
  if (v === null || v === undefined || v === '')
    return field === 'amount' ? t('report.hist.none') : '—';
  if (field === 'amount' && typeof v === 'number') return formatSomWithUnit(v);
  if (DATE_FIELDS.has(field) && typeof v === 'string') return formatDateRu(v);
  // Массовое «Не требуется» (доработки 05.12.2026, П5): «Статус: К сдаче → Не требуется».
  if (field === 'status' && typeof v === 'string') return statusName(t, 'report', v);
  return String(v);
}

/** Оплата в истории отчёта (задача 2.19): сумма, дата, «оплатил контрагент сам», переплата. */
interface PaymentValue {
  amount: number;
  date: string;
  self?: boolean;
  over?: number;
}

const isPayment = (v: unknown): v is PaymentValue =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as PaymentValue).amount === 'number' &&
  typeof (v as PaymentValue).date === 'string';

/** Возврат по уточнённому расчёту (задача 2.20): сколько вернулось в остаток и номер версии. */
const isRevisionRefund = (v: unknown): v is { amount: number; revision: number; over?: unknown } =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { amount?: unknown }).amount === 'number' &&
  typeof (v as { revision?: unknown }).revision === 'number';

/** «Оплата в бюджет 3 000 сом от 18.10.2026 (оплатил контрагент сам)» (прототип payDlg, `log`). */
function paymentText(t: Translate, p: PaymentValue): string {
  return (
    t('report.hist.payment', { amount: formatSomWithUnit(p.amount), date: formatDateRu(p.date) }) +
    (p.self ? t('report.hist.payment_self') : '') +
    (p.over ? t('report.hist.payment_over', { amount: formatSomWithUnit(p.over) }) : '')
  );
}

/** Срок строки «По сроку в днях» в истории: «Действует с», срок в днях и (у нового) «Действует по». */
const isTerm = (v: unknown): v is { start: string; days: number; end?: unknown } =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { start?: unknown }).start === 'string' &&
  typeof (v as { days?: unknown }).days === 'number';

/**
 * Строки одного изменения (прототип report-card.js, «История изменений»; ТЗ «История изменений» —
 * было → стало): сумма и даты — «Поле: было → стало»; строки суммы — «строки: …» или «строки по ставкам
 * очищены»; файлы, загруженные в окне, — «Прикреплены файлы: …»; прежняя версия — «Создан уточнённый
 * отчёт, версия N»; оплата и её отмена — «Оплата в бюджет …», «Отменена оплата в бюджет …»; сумма,
 * сохранённая без «было», — «Сумма к уплате: …».
 */
function changeLines(t: Translate, c: Change, revision: number): string[] {
  if (c.field === 'lines') {
    if (!isLines(c.to) || c.to.length === 0) return [t('report.hist.lines_cleared')];
    return [`${t('report.hist.field.lines')}: ${linesText(t, c.to)}`];
  }
  if (c.field === 'files' && Array.isArray(c.to))
    return [t('report.hist.files', { names: c.to.map(String).join(', ') })];
  if (c.field === 'superseded')
    return c.to ? [t('report.hist.superseded', { n: revision + 1 })] : [];
  if (c.field === 'payment' && isPayment(c.to)) return [paymentText(t, c.to)];
  if (c.field === 'paymentCancel' && isPayment(c.from))
    return [
      t('report.hist.payment_cancel', {
        amount: formatSomWithUnit(c.from.amount),
        date: formatDateRu(c.from.date),
      }),
    ];
  // Уточнённый расчёт меньше оплаченного (прототип v196 `revBack`, ТЗ «Доработки 06.12.2026», П1): со счёта —
  // «Возврат … в остаток контрагента», уплаченное контрагентом самим — «Переплата контрагента в бюджет».
  if (c.field === 'revisionRefund' && isRevisionRefund(c.to)) {
    const { amount, revision } = c.to;
    const over = typeof c.to.over === 'number' ? c.to.over : 0;
    const parts = [
      ...(amount > 0
        ? [t('fin.hist.revision_refund', { n: revision, amount: formatSomWithUnit(amount) })]
        : []),
      ...(over > 0 ? [t('fin.hist.revision_over', { amount: formatSomWithUnit(over) })] : []),
    ];
    return parts.length ? [parts.join('; ')] : [];
  }
  // «изменить срок» строки «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 dTermDlg).
  if (c.field === 'term' && isTerm(c.from) && isTerm(c.to))
    return [
      t('report.term.history', {
        wasFrom: formatDateRu(c.from.start),
        wasDays: c.from.days,
        from: formatDateRu(c.to.start),
        days: c.to.days,
        to: formatDateRu(typeof c.to.end === 'string' ? c.to.end : c.to.start),
      }),
    ];
  // «Закрыть прошлые отчёты» и отмена (версия 229): причина — в скобках после текста.
  const status = (scale: 'report' | 'payment', v: unknown) => statusName(t, scale, String(v));
  if (c.field === 'closeSubmit')
    return [t('report.past.hist.submit', { from: status('report', c.from) })];
  if (c.field === 'closePay')
    return [t('report.past.hist.pay', { from: status('payment', c.from) })];
  if (c.field === 'closeUndoSubmit')
    return [t('report.past.hist.undo_submit', { to: status('report', c.to) })];
  if (c.field === 'closeUndoPay')
    return [t('report.past.hist.undo_pay', { to: status('payment', c.to) })];
  // «Напомнить в WhatsApp» по отчёту (прототип `waDlg({r})`).
  if (c.field === 'taxReminder') return [t('fin.hist.tax_reminder')];
  // Сумма без «было» — сохранена окном «Сдан» без оплаты (прототип: «Сумма к уплате: 5 000 сом»).
  if (c.field === 'amount' && !('from' in c))
    return [t('report.hist.amount_set', { amount: valueText(t, 'amount', c.to) })];
  const label = FIELD_LABEL[c.field];
  if (!label) return [];
  return [
    t('report.hist.changed', {
      field: t(label),
      from: valueText(t, c.field, c.from),
      to: valueText(t, c.field, c.to),
    }),
  ];
}

/** Что произошло — строкой; причина — в скобках, как в прототипе. */
export function reportHistoryText(
  t: Translate,
  entry: ReportHistoryEntry,
  revision: number,
): string {
  const file = (key: 'from' | 'to') =>
    String(entry.changes.find((c) => c.field === 'file')?.[key] ?? '');
  let text: string;
  switch (entry.action) {
    case 'create': {
      const rev = entry.changes.find((c) => c.field === 'revision')?.to;
      text =
        typeof rev === 'number' && rev > 0
          ? rev > 1
            ? t('report.hist.revision_from', { n: rev - 1 })
            : t('report.hist.revision_from_first')
          : t('report.hist.create');
      // «Разовый отчёт» на нерабочий день: «…; срок 21.11.2026 — нерабочий день, перенесён на 23.11.2026».
      const shift = entry.changes.find((c) => c.field === 'dueShift');
      if (shift && typeof shift.from === 'string' && typeof shift.to === 'string')
        text += `; ${t('report.hist.due_shift', { from: formatDateRu(shift.from), to: formatDateRu(shift.to) })}`;
      break;
    }
    case 'file_attach':
    case 'file_edit':
      text = fileHistoryText(t, entry) ?? t('report.hist.file_attach', { name: file('to') });
      break;
    case 'file_delete':
      text = fileHistoryText(t, entry) ?? t('report.hist.file_delete', { name: file('from') });
      break;
    case 'file_restore':
      text = fileHistoryText(t, entry) ?? '';
      break;
    // Показ файла на странице контрагента (решение заказчика 06.11.2026, прототип v74 `pgFileSet`).
    case 'file_hide':
      text = t('files.hist.page_hide', { name: file('to') });
      break;
    case 'file_show':
      text = t('files.hist.page_show', { name: file('to') });
      break;
    default:
      text =
        entry.changes.flatMap((c) => changeLines(t, c, revision)).join('; ') ||
        t('report.hist.update');
  }
  // «· массовое изменение» — поле `bulk` записи (прототип v195 `repNaDlg`, `repRespDlg`; как у контрагентов).
  if (entry.changes.some((c) => c.field === 'bulk' && c.to === true))
    text = t('cp.hist.bulk', { text });
  text = withHandover(t, entry.changes, text);
  return entry.reason ? `${text} (${entry.reason})` : text;
}

/** Запись «Истории изменений» карточки отчёта для ленты: дата и время по Бишкеку, что, кто. */
export function reportHistoryItem(
  t: Translate,
  entry: ReportHistoryEntry,
  index: number,
  revision: number,
): TimelineItem {
  const at = new Date(entry.at);
  return {
    id: `${entry.at}-${index}`,
    date: formatDateRu(bishkekDate(at)),
    time: bishkekTime(at),
    text: reportHistoryText(t, entry, revision),
    who: entry.actor ?? t('status.system'),
    via: viaText(t, entry.via),
  };
}
