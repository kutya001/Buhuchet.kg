import { type RedueScope, type Tx } from '@buhuchet/db';
import {
  IO_COLUMNS,
  ioCellText,
  type IoColumn,
  type IoDict,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import { ioContextOf, recordsOf, runImport } from './admin-io';

/*
 * Правка одного поля одной записи справочника для предложений ИИ администратора (доработки 25.12.2026, П12).
 * Это та же загрузка из Excel из одной строки: проверки, история и пересчёт сроков — её же, своих правил нет.
 */

/** Что можно предложить через ИИ: текст, число, сумма и дата. Связи, перечни и «Активно» — только на экране. */
const TYPES: ReadonlySet<IoColumn['field']['type']> = new Set(['text', 'int', 'money', 'date']);

export const cellColumns = (dict: IoDict): IoColumn[] =>
  IO_COLUMNS[dict].filter(
    (c) => c.key !== 'code' && !c.readonly && !c.onlyNew && TYPES.has(c.field.type),
  );

/** Поле по коду или по заголовку столбца. */
export function cellColumn(dict: IoDict, field: string, t: Translate): IoColumn | undefined {
  const name = field.trim().toLowerCase();
  const columns = cellColumns(dict);
  return (
    columns.find((c) => c.key.toLowerCase() === name) ??
    columns.find((c) => t(c.title).toLowerCase() === name)
  );
}

export interface DictCell {
  name: string;
  /** Нынешнее значение — как в ячейке выгрузки. */
  text: string;
  /** Ставка расписана по датам (`periods`): одно число её не меняет. */
  dated: boolean;
}

/** Нынешние значения полей записей одного справочника. */
export async function readCells(
  tx: Tx,
  dict: IoDict,
  t: Translate,
  today: IsoDate,
): Promise<(code: string, key: string) => DictCell | null> {
  const ctx = await ioContextOf(tx, dict, t);
  const records = new Map((await recordsOf(tx, dict, today)).map((x) => [x.code, x]));
  return (code, key) => {
    const record = records.get(code);
    const column = cellColumns(dict).find((c) => c.key === key);
    if (!record || !column) return null;
    const periods = record.data.periods;
    return {
      name: record.name,
      text: ioCellText(column, record, ctx),
      dated: Array.isArray(periods) && periods.length > 0,
    };
  };
}

export type CellSaved =
  | { ok: true; from: string; to: string; redue: RedueScope | null }
  /** Пустая причина — значение и так такое. */
  | { ok: false; why: string };

/** Записать поле существующей записи; звать в точке сохранения — отказ оставляет её вызывающему. */
export async function writeCell(
  tx: Tx,
  cell: { dict: IoDict; code: string; column: IoColumn; text: string },
  t: Translate,
  today: IsoDate,
): Promise<CellSaved> {
  const code = IO_COLUMNS[cell.dict][0]!;
  const { preview, redue } = await runImport(
    tx,
    cell.dict,
    [
      [t(code.title), t(cell.column.title)],
      [cell.code, cell.text],
    ],
    t,
    today,
  );
  const failed = preview.errors[0];
  if (failed) return { ok: false, why: failed.errors.join('; ') };
  // Записи с таким кодом уже нет: загрузка завела бы новую, правка — нет.
  if (preview.add.length) return { ok: false, why: t('pdicts.io.err.changed') };
  const change = preview.change[0]?.changes[0];
  return change ? { ok: true, from: change.from, to: change.to, redue } : { ok: false, why: '' };
}
