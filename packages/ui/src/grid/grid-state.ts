import {
  DEFAULT_PAGE_SIZE,
  nextSort,
  type GridViewKind,
  type GridViewSettings,
  type ListPageSize,
  type ListSort,
} from '@buhuchet/domain';

/**
 * Правила вида списка (прототип ui/grid.js: `cols`, `vis`, `defHidden`, `colsPop`, сортировка по
 * заголовку, перетаскивание и ширина столбцов) — чистые функции над настройками вида пользователя
 * (`GridViewSettings`). Экран хранит настройки на сервере и передаёт их списку пропсом.
 */

/** Ширина столбца: перетаскиванием границы — не уже 70 px (прототип `Math.max(70, …)`). */
export const MIN_COLUMN_WIDTH = 70;
export const MAX_COLUMN_WIDTH = 1200;
export const DEFAULT_COLUMN_WIDTH = 140;

export interface ColumnShape {
  key: string;
  width?: number;
}

/**
 * Порядок столбцов: сохранённый порядок пользователя; столбец, которого в нём нет (появился позже), —
 * на своё место по умолчанию (прототип `cols()`).
 */
export function orderedKeys(keys: readonly string[], saved?: readonly string[]): string[] {
  const order = (saved ?? []).filter((k, i, all) => keys.includes(k) && all.indexOf(k) === i);
  keys.forEach((k, i) => {
    if (!order.includes(k)) order.splice(i, 0, k);
  });
  return order;
}

/**
 * Скрыт ли столбец: явный выбор пользователя, иначе — видимость по умолчанию (ТЗ «по умолчанию
 * видны только основные столбцы, остальные скрыты и включаются в меню «Столбцы»»).
 */
export function isHidden(
  key: string,
  settings: GridViewSettings,
  defaultVisible: readonly string[],
): boolean {
  if (settings.hidden?.includes(key)) return true;
  if (settings.shown?.includes(key)) return false;
  return !defaultVisible.includes(key);
}

/** Видимые столбцы по порядку; если скрыты все — первый (прототип `vis()`). */
export function visibleKeys(
  keys: readonly string[],
  settings: GridViewSettings,
  defaultVisible: readonly string[],
): string[] {
  const ordered = orderedKeys(keys, settings.order);
  const visible = ordered.filter((k) => !isHidden(k, settings, defaultVisible));
  return visible.length ? visible : ordered.slice(0, 1);
}

/**
 * Столбцы, которые видны на этом экране (прототип `vis()`): выбранные в «Столбцах», а на телефоне — без
 * столбцов только для ПК (`desktopOnly`); если не осталось ни одного — первый по порядку.
 */
export function screenVisibleKeys(
  columns: readonly { key: string; desktopOnly?: boolean }[],
  settings: GridViewSettings,
  defaultVisible: readonly string[],
  phone: boolean,
): string[] {
  const keys = columns.map((c) => c.key);
  const visible = visibleKeys(keys, settings, defaultVisible);
  if (!phone) return visible;
  const desktop = new Set(columns.filter((c) => c.desktopOnly).map((c) => c.key));
  const shown = visible.filter((k) => !desktop.has(k));
  return shown.length ? shown : orderedKeys(keys, settings.order).slice(0, 1);
}

/**
 * Показать или скрыть столбец в меню «Столбцы»; последний видимый скрыть нельзя. Сохраняется выбор
 * по всем столбцам списка — столбец, добавленный позже, получит видимость по умолчанию.
 */
export function setColumnVisible(
  keys: readonly string[],
  settings: GridViewSettings,
  defaultVisible: readonly string[],
  key: string,
  visible: boolean,
): GridViewSettings {
  if (!keys.includes(key)) return settings;
  const current = new Set(visibleKeys(keys, settings, defaultVisible));
  if (visible) current.add(key);
  else if (current.has(key) && current.size === 1) return settings;
  else current.delete(key);
  return {
    ...settings,
    shown: keys.filter((k) => current.has(k)),
    hidden: keys.filter((k) => !current.has(k)),
  };
}

/** Мини-кнопки меню «Столбцы» и «Поля карточки» (доработки 20.12.2026, П4; прототип v214 `data-cq`). */
export type ColumnsQuick = 'all' | 'none' | 'default';

/**
 * «Выделить все» — видны все столбцы; «Убрать все» — остаётся первый по текущему порядку; «По умолчанию» —
 * видимые и порядок, как задано изначально (ширины, сортировка и группировка не меняются).
 */
export function columnsQuick(
  keys: readonly string[],
  settings: GridViewSettings,
  quick: ColumnsQuick,
): GridViewSettings {
  if (quick === 'default') {
    const { shown: _shown, hidden: _hidden, order: _order, ...rest } = settings;
    return rest;
  }
  const order = orderedKeys(keys, settings.order);
  const on = quick === 'all' ? order : order.slice(0, 1);
  return {
    ...settings,
    shown: keys.filter((k) => on.includes(k)),
    hidden: keys.filter((k) => !on.includes(k)),
  };
}

/** Карточек в ряд (доработки 20.12.2026, П3; прототип v214 `ccols`): 0 — авто, по ширине экрана. */
export const CARDS_PER_ROW = [1, 2, 3, 4, 5] as const;

/** Сколько карточек в ряд показать: на телефоне всегда авто (одна в ряд), иначе выбор или авто. */
export function cardsPerRow(settings: GridViewSettings, phone: boolean): number {
  const n = settings.ccols ?? 0;
  return phone || !(CARDS_PER_ROW as readonly number[]).includes(n) ? 0 : n;
}

/**
 * Столбец на место `to` в полном порядке: стрелки «Выше» / «Ниже» и перетаскивание строки в меню
 * «Столбцы» (прототип colsPop, `move`).
 */
export function moveColumn(
  keys: readonly string[],
  settings: GridViewSettings,
  key: string,
  to: number,
): GridViewSettings {
  const order = orderedKeys(keys, settings.order);
  const from = order.indexOf(key);
  const target = Math.max(0, Math.min(order.length - 1, to));
  if (from < 0 || target === from) return settings;
  order.splice(from, 1);
  order.splice(target, 0, key);
  return { ...settings, order };
}

/** Заголовок `key` перетащили на заголовок `onto`: встаёт перед ним (прототип `th.ondrop`). */
export function dropColumn(
  keys: readonly string[],
  settings: GridViewSettings,
  key: string,
  onto: string,
): GridViewSettings {
  if (key === onto) return settings;
  const order = orderedKeys(keys, settings.order);
  if (!order.includes(key) || !order.includes(onto)) return settings;
  order.splice(order.indexOf(key), 1);
  order.splice(order.indexOf(onto), 0, key);
  return { ...settings, order };
}

export function clampWidth(width: number): number {
  return Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width)));
}

export function columnWidth(column: ColumnShape, settings: GridViewSettings): number {
  return settings.widths?.[column.key] ?? column.width ?? DEFAULT_COLUMN_WIDTH;
}

export function setColumnWidth(
  settings: GridViewSettings,
  key: string,
  width: number,
): GridViewSettings {
  return { ...settings, widths: { ...settings.widths, [key]: clampWidth(width) } };
}

/**
 * Сортировка списка: выбор пользователя (null — выключил), иначе по умолчанию; столбца сортировки
 * уже нет — по умолчанию.
 */
export function effectiveSort(
  settings: GridViewSettings,
  defaultSort: ListSort | null,
  keys: readonly string[],
): ListSort | null {
  const sort = settings.sort === undefined ? defaultSort : settings.sort;
  if (sort && !keys.includes(sort.key)) return defaultSort;
  return sort;
}

/** Клик по заголовку: по возрастанию → по убыванию → без сортировки; выбор запоминается. */
export function toggleSort(
  settings: GridViewSettings,
  defaultSort: ListSort | null,
  keys: readonly string[],
  key: string,
): GridViewSettings {
  return { ...settings, sort: nextSort(effectiveSort(settings, defaultSort, keys), key) };
}

export function pageSizeOf(settings: GridViewSettings): ListPageSize {
  return settings.size ?? DEFAULT_PAGE_SIZE;
}

/**
 * Вид списка: закреплённый модулем, выбранный пользователем или по умолчанию — «Таблица» на ПК,
 * «Карточки» на телефоне (ТЗ «Вид»). Выбор запоминается отдельно для ПК и телефона: таблица,
 * выбранная на ПК, не открывается на телефоне вместо карточек. «Доска» — только у списка, где она
 * есть (`kanban`): у остальных сохранённая «Доска» открывается видом по умолчанию.
 */
export function effectiveView(
  settings: GridViewSettings,
  phone: boolean,
  fixed?: 'table' | 'cards',
  kanban = false,
): GridViewKind {
  if (fixed) return fixed;
  const base = phone ? 'cards' : 'table';
  const view = (phone ? settings.phoneView : settings.view) ?? base;
  return view === 'kanban' && !kanban ? base : view;
}

/** Виды списка по порядку переключателя: «Таблица», «Карточки» и, если есть, «Доска». */
export function gridViews(kanban: boolean): GridViewKind[] {
  return kanban ? ['table', 'cards', 'kanban'] : ['table', 'cards'];
}

/** Телефон: кнопка вида переключает виды по кругу (прототип `views[(i + 1) % views.length]`). */
export function nextView(view: GridViewKind, kanban: boolean): GridViewKind {
  const views = gridViews(kanban);
  return views[(views.indexOf(view) + 1) % views.length]!;
}

/** Выбор вида на этом устройстве (ПК или телефон). */
export function setView(
  settings: GridViewSettings,
  phone: boolean,
  view: GridViewKind,
): GridViewSettings {
  return phone ? { ...settings, phoneView: view } : { ...settings, view };
}
