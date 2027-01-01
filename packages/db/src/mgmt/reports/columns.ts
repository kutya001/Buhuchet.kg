import { EXTRA_TYPES, type ExtraCells, type ExtraKey } from '../extra-columns';
import type { ComputedColumn } from '../money/computed-list';

/** Общие скрытые столбцы (О7) строки, у которой их значения лежат в `cells`. */
export const extraColumns = <R extends { cells: ExtraCells }>(
  keys: readonly ExtraKey[],
): ComputedColumn<R>[] =>
  keys.map((key) => ({
    key,
    type: EXTRA_TYPES[key] ?? 'text',
    label: `mac.${key}`,
    val: (x) => x.cells[key],
  }));
