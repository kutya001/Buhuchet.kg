import {
  bishkekDate,
  bishkekTime,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
} from '@buhuchet/domain';
import type { TimelineItem } from '@buhuchet/ui';
import { fileHistoryText } from '../files/file-history';
import { movedText } from '../finance/finance-history';
import type { Translate } from '../l10n/translate';
import { withHandover } from '../staff/handover-mark';

/** Запись истории проекта: что сделано и поля «было → стало»; `paymentId` — запись о транше. */
export interface ProjectHistoryEntry {
  action: string;
  paymentId?: string | null;
  changes: readonly { field: string; from?: unknown; to?: unknown }[];
  reason: string | null;
}

const valueOf = (e: ProjectHistoryEntry, field: string, key: 'from' | 'to'): unknown =>
  e.changes.find((c) => c.field === field)?.[key];

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);

/**
 * Запись о транше (прототип: `log('p', p.id, 'Оплата 5 000 сом (аванс)', …, {sub})` при записи, fin-op.js
 * `opLog` при изменении и удалении): «Оплата 5 000 сом (аванс)», «Изменено: сумма 50 000,00 → 45 000,00
 * сом; дата …; примечание «…» → «…». Причина: …», «Операция удалена: оплата по проекту на 45 000 сом от
 * 15.10.2026. Причина: …». Файлы — как в карточке отчёта.
 */
export function projectPaymentHistoryText(t: Translate, e: ProjectHistoryEntry): string {
  // Прикрепление с примечанием и «Изменить файл» (прототип v95) — одинаково во всех карточках.
  const shared = fileHistoryText(t, e);
  if (shared !== null) return shared;
  if (e.action === 'file_attach')
    return t('report.hist.file_attach', { name: str(valueOf(e, 'file', 'to')) });
  if (e.action === 'file_delete')
    return t('report.hist.file_delete', { name: str(valueOf(e, 'file', 'from')) });
  if (e.action === 'file_hide')
    return t('files.hist.page_hide', { name: str(valueOf(e, 'file', 'to')) });
  if (e.action === 'file_show')
    return t('files.hist.page_show', { name: str(valueOf(e, 'file', 'to')) });
  if (e.action === 'create') {
    const amount = formatSomWithUnit(num(valueOf(e, 'amount', 'to')));
    const note = str(valueOf(e, 'note', 'to'));
    // Возврат по проекту (П9 аудита 06.12; прототип v196 `projBack`): «Возврат по проекту N сом: …».
    if (valueOf(e, 'back', 'to') === true)
      return note ? t('proj.hist.back_note', { amount, note }) : t('proj.hist.back', { amount });
    return note ? t('proj.hist.pay_note', { amount, note }) : t('proj.hist.pay', { amount });
  }
  const moved = movedText(t, e);
  if (moved) return moved;
  if (e.action === 'delete') {
    const date = str(valueOf(e, 'paidOn', 'from'));
    const params = {
      done: t('fin.del.done'),
      kind: t(valueOf(e, 'back', 'from') === true ? 'fin.pt.back' : 'fin.pt.kind').toLowerCase(),
      amount: formatSomWithUnit(num(valueOf(e, 'amount', 'from'))),
      date: date ? formatDateRu(date) : '—',
    };
    return e.reason
      ? t('fin.hist.deleted_why', { ...params, reason: e.reason })
      : t('fin.hist.deleted', params);
  }
  const parts: string[] = [];
  const amount = e.changes.find((c) => c.field === 'amount');
  if (amount)
    parts.push(
      t('fin.hist.ch.amount', { from: formatSom(num(amount.from)), to: formatSom(num(amount.to)) }),
    );
  const date = e.changes.find((c) => c.field === 'paidOn');
  if (date && typeof date.from === 'string' && typeof date.to === 'string')
    parts.push(t('fin.hist.ch.date', { from: formatDateRu(date.from), to: formatDateRu(date.to) }));
  const note = e.changes.find((c) => c.field === 'note');
  if (note)
    parts.push(t('fin.hist.ch.note', { from: str(note.from) || '—', to: str(note.to) || '—' }));
  if (!parts.length) return t('fin.edit.same');
  const what = parts.join('; ');
  return e.reason
    ? t('fin.hist.edited_why', { what, reason: e.reason })
    : t('fin.hist.edited', { what });
}

/**
 * Проект перешёл с делами сотрудника (версия 223, П3; прототип modules/handover.js): «Ответственные: … → …,
 * невыполненных работ передано: N»; другая правка — null.
 */
function handoverText(
  t: Translate,
  e: ProjectHistoryEntry,
  names: Readonly<Record<string, string>>,
): string | null {
  const members = e.changes.find((c) => c.field === 'members');
  if (!members || !e.changes.some((c) => c.field === 'handover')) return null;
  const list = (v: unknown) =>
    (Array.isArray(v) ? v : []).map((id) => names[String(id)] ?? '—').join(', ') || '—';
  const params = { from: list(members.from), to: list(members.to) };
  const n = num(valueOf(e, 'worksMoved', 'to'));
  return n ? t('proj.hist.members_works', { ...params, n }) : t('proj.hist.members', params);
}

/**
 * Что произошло с проектом — строкой, как в прототипе (modules/projects.js, `log('p', …)`): «Проект «…»
 * создан», «Проект изменён», «Сделано: …», «Снова в работе: …», «Добавлена работа: … (исполнитель, до
 * даты)», «Прикреплён файл «…»», «Удалён файл «…»»; записи траншей — `projectPaymentHistoryText`. Смены
 * статуса — в «Истории статусов». Имена сотрудников — из `names` ответа.
 */
export function projectHistoryText(
  t: Translate,
  e: ProjectHistoryEntry,
  names: Readonly<Record<string, string>>,
): string {
  if (e.paymentId) return projectPaymentHistoryText(t, e);
  let text: string;
  switch (e.action) {
    case 'create':
      text = t('proj.hist.created', { name: str(valueOf(e, 'name', 'to')) });
      break;
    case 'work_done':
      text = t('proj.hist.work_done', { name: str(valueOf(e, 'work', 'to')) });
      break;
    case 'work_undone':
      text = t('proj.hist.work_undone', { name: str(valueOf(e, 'work', 'to')) });
      break;
    case 'work_add': {
      const exec = names[str(valueOf(e, 'executor', 'to'))] ?? '';
      const due = str(valueOf(e, 'due', 'to'));
      const name = str(valueOf(e, 'work', 'to'));
      text = due
        ? t('proj.hist.work_add_due', { name, exec, date: formatDateRu(due) })
        : t('proj.hist.work_add', { name, exec });
      break;
    }
    case 'file_attach':
    case 'file_edit':
      text =
        fileHistoryText(t, e) ??
        t('report.hist.file_attach', { name: str(valueOf(e, 'file', 'to')) });
      break;
    case 'file_delete':
      text =
        fileHistoryText(t, e) ??
        t('report.hist.file_delete', { name: str(valueOf(e, 'file', 'from')) });
      break;
    case 'file_restore':
      text = fileHistoryText(t, e) ?? '';
      break;
    case 'file_hide':
      text = t('files.hist.page_hide', { name: str(valueOf(e, 'file', 'to')) });
      break;
    case 'file_show':
      text = t('files.hist.page_show', { name: str(valueOf(e, 'file', 'to')) });
      break;
    default: {
      // Другой контрагент (версия 223, П9; прототип `ownSetCp`): запись видна в истории обоих.
      const from = str(valueOf(e, 'contractor', 'from'));
      const to = str(valueOf(e, 'contractor', 'to'));
      const n = num(valueOf(e, 'tasksMoved', 'to'));
      text = !to
        ? withHandover(t, e.changes, handoverText(t, e, names) ?? t('proj.hist.updated'))
        : n
          ? t('proj.hist.contractor_tasks', { from, to, n })
          : t('proj.hist.contractor', { from, to });
    }
  }
  return e.reason ? `${text} (${e.reason})` : text;
}

/** Лента «История» карточки проекта: сверху новые. */
export function projectHistoryItems(
  t: Translate,
  rows: readonly (ProjectHistoryEntry & { id: number; at: string; actor: string | null })[],
  names: Readonly<Record<string, string>>,
): TimelineItem[] {
  return rows.map((h) => {
    const at = new Date(h.at);
    return {
      id: String(h.id),
      date: formatDateRu(bishkekDate(at)),
      time: bishkekTime(at),
      text: projectHistoryText(t, h, names),
      who: h.actor ?? t('status.system'),
    };
  });
}
