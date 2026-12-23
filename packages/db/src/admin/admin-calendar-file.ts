import {
  applyCalendarFile,
  calendarAdminYears,
  calendarFileChanges,
  calendarKindOff,
  type CalendarFile,
  type IsoDate,
} from '@buhuchet/domain';
import { calendarStamp, saveCalendar, storedCalendar } from './admin-calendar';
import { insertDictLoad } from './admin-dict-io';
import { lockDictLoads } from './dict-loads-lock';
import type { Tx } from '../client';

/*
 * «Загрузить файл года» (доработки 23.12.2026, П2; прототип v215 pcalFileDlg, pcalApply): приказ
 * Министерства труда — сразу весь год; загрузка — в «Загрузки», откат возвращает календарь до неё.
 */

export type AdminCalendarFileResult =
  | { ok: true; loadId: string; changed: number }
  /** `year` — год не текущий и не следующий; `changed` — календарь изменился после чтения файла. */
  | { ok: false; reason: 'year' | 'changed' };

/** `stamp` — отметка календаря, с которым администратор видел сравнение; без неё — предпросмотр сроков. */
export async function adminCalendarLoadFile(
  tx: Tx,
  input: { file: CalendarFile; fileName: string; stamp: string | null },
  today: IsoDate,
): Promise<AdminCalendarFileResult> {
  const { file } = input;
  if (!calendarAdminYears(today).includes(file.year)) return { ok: false, reason: 'year' };
  await lockDictLoads(tx);
  const stored = await storedCalendar(tx);
  const before = stored.state;
  if (input.stamp !== null && input.stamp !== calendarStamp(before))
    return { ok: false, reason: 'changed' };
  const changes = calendarFileChanges(before, file);
  await saveCalendar(tx, stored, applyCalendarFile(before, file, input.fileName));
  const added = changes.filter((x) => calendarKindOff(x.to) && !calendarKindOff(x.from)).length;
  const loadId = await insertDictLoad(tx, {
    dict: 'calendar',
    rows: Object.keys(file.holidays).length + Object.keys(file.decided).length + file.short.length,
    errors: 0,
    addedCount: added,
    changed: changes.length - added,
    disabled: 0,
    before: [],
    added: [],
    snapshot: { before, after: (await storedCalendar(tx)).state },
    details: [
      { field: 'year', to: file.year },
      ...(file.orderNo ? [{ field: 'orderNo', to: file.orderNo }] : []),
      ...(file.orderNo && file.orderDate ? [{ field: 'orderDate', to: file.orderDate }] : []),
    ],
  });
  return { ok: true, loadId, changed: changes.length };
}
