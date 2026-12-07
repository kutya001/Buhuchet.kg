/**
 * Строки таблицы списка «виртуально» (аудит 06.12.2026, Н-12): при «Все записи» и группировке в списке
 * до 5 000 строк, а в странице — только видимые и запас вокруг; выше и ниже — пустые строки той же
 * высоты, поэтому полоса прокрутки и итоги внизу — как у полной таблицы.
 */

/** С какого числа строк таблица рисует только видимые. */
export const VIRTUAL_FROM = 300;
/** Запас строк выше и ниже видимых: быстрая прокрутка не показывает пустоту. */
export const VIRTUAL_OVERSCAN = 30;

export interface VirtualWindow {
  /** Первая рисуемая строка. */
  start: number;
  /** Строка после последней рисуемой. */
  end: number;
  /** Высота пустого места над рисуемыми строками и под ними, px. */
  before: number;
  after: number;
}

/**
 * Какие строки рисовать: `top` и `bottom` — видимая часть тела таблицы в пикселях от его начала
 * (может выходить за тело). Строк меньше `VIRTUAL_FROM` — все.
 */
export function virtualWindow(
  count: number,
  rowHeight: number,
  top: number,
  bottom: number,
  overscan = VIRTUAL_OVERSCAN,
): VirtualWindow {
  if (count < VIRTUAL_FROM || rowHeight <= 0) return { start: 0, end: count, before: 0, after: 0 };
  const first = Math.floor(Math.max(0, top) / rowHeight);
  const last = Math.ceil(Math.max(0, bottom) / rowHeight);
  const start = Math.min(count, Math.max(0, first - overscan));
  const end = Math.min(count, Math.max(start, last + overscan));
  return { start, end, before: start * rowHeight, after: (count - end) * rowHeight };
}
