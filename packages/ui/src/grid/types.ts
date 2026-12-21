import type { GroupAgg, ListColumnType, ListGroup } from '@buhuchet/domain';
import type { ReactNode } from 'react';
import type { IconName } from '../icons';

/**
 * Столбец списка (прототип ui/grid.js, `cfg.cols`): ключ — тот же, что у столбца на сервере (сортировка
 * и фильтры), подпись — из словаря. Значения уже приходят строкой для показа (`text`): деньги, даты и
 * телефоны форматирует экран.
 */
export interface GridColumn<Row> {
  key: string;
  label: string;
  type: ListColumnType;
  /** Ширина по умолчанию, px (`w` прототипа); без неё — 140. */
  width?: number;
  /** Значение строкой: подсказка ячейки, карточка, «—» для пустого. */
  text: (row: Row) => string;
  /** Своя разметка ячейки (метка, аватар); без неё — `text`. */
  cell?: (row: Row) => ReactNode;
  /**
   * Карточка рисует `cell` и при пустом `text`, а не «—»: подпись пустого значения — в `cell`
   * («не привязано», «нет значения»), как `html` столбца прототипа в карточке.
   */
  emptyCell?: boolean;
  /** Классы ячейки, например моноширинный шрифт логина. */
  className?: string;
  /**
   * Свои атрибуты ячейки строки в виде «Таблица» (прототип `c.td(r)`): классы и подсказка ячейки,
   * `data-*` для таблицы ввода как в Excel. Классы добавляются к `className`, подсказка заменяет `text`.
   */
  td?: (row: Row) => GridCellProps;
  /** Число справа (по умолчанию — у `int` и `money`). */
  numeric?: boolean;
  /** Служебный столбец «Создал», «Создано», «Изменил», «Изменено» (в меню «Столбцы» — «системный»). */
  audit?: 'created' | 'updated';
  /** Сортировка по заголовку; по умолчанию есть. */
  sortable?: boolean;
  /** Фильтр у заголовка (кнопка «Фильтр» и меню столбца); по умолчанию есть (`nofilter` прототипа). */
  filterable?: boolean;
  /** Итог столбца по фильтру из `totals` ответа сервера — строкой для показа. */
  total?: (value: number) => string;
  /**
   * На плитке (вид «Карточки») — в общей строке вместо пары «подпись — значение» (`cline` прототипа):
   * «К уплате 5 000 · Получено 5 000 · Оплачено 3 000». `label` — короткая подпись (`cl`), без неё —
   * подпись столбца; `cell` — значение на плитке (`cv`), без него — `text`. Пустое значение не
   * показывается.
   */
  tileLine?: {
    label?: string;
    cell?: (row: Row) => ReactNode;
    /**
     * Значение числом (прототип v141 `clineHtml`): общая строка плитки показывается, только когда у
     * первого её столбца оно больше нуля — у отчёта без суммы к уплате строки денег нет.
     */
    amount?: (row: Row) => number | null;
  };
  /** Только на ПК (`deskOnly` прототипа): на телефоне столбец не показывается, даже если выбран. */
  desktopOnly?: boolean;
}

/**
 * Короткая карточка записи на телефоне (прототип v141 ui/grid.js `cfg.mcard`, стили `.gc-m`, `.gc-sub`,
 * `.gc-r`; решение заказчика 17.11.2026 «Меньше текста»): главное — строкой под заголовком и справа от
 * него, остальные видимые столбцы — парами ниже.
 */
export interface GridShortCard {
  /** Столбцы, которые карточка уже показала под заголовком и справа: в парах ниже их нет. */
  keys: readonly string[];
  /** Строка под заголовком: мелко и серым («НДС · октябрь 2026 · до 25.11 · Айгуль М.»). */
  sub?: ReactNode;
  /** Справа от заголовка: статус. */
  right?: ReactNode;
}

/** Атрибуты ячейки из `GridColumn.td`. */
export type GridCellProps = {
  className?: string;
  title?: string;
} & { [data: `data-${string}`]: string | undefined };

/** Страница списка с сервера (`listPageSchema` в `@buhuchet/shared`). */
export interface GridPage<Row> {
  items: readonly Row[];
  total: number;
  page: number;
  totals: Readonly<Record<string, number>>;
  /** Сгруппированный список: группы по всем отфильтрованным записям (итоги считает сервер). */
  groups?: readonly ListGroup[];
  /** Ключи групп каждой строки страницы — по порядку `items`. */
  rowGroups?: readonly (readonly string[])[];
}

/**
 * Значения столбца для фильтра-галочек (`ListValues` в `@buhuchet/shared`): код, подпись как на
 * экране (null — «(Пусто)») и число записей; `more` — значений больше, чем пришло. У столбца с
 * контрагентами (`byDigits`, прототип v93) значение ищется и по ИНН — `digits` значения.
 */
export interface GridValues {
  items: readonly { value: string; label: string | null; count: number; digits?: string }[];
  /** Сколько всего значений (под «Найти значение» — подходящих); `more` — пришли не все. */
  total: number;
  more: boolean;
  byDigits?: boolean;
}

/**
 * Служебные столбцы «Создал», «Изменил», «Создано», «Изменено» (прототип `auditCols`): их добавляет
 * сам список, экран даёт только значения строкой. На сервере у списка — столбцы `createdBy`,
 * `updatedBy`, `createdAt`, `updatedAt`; «Изменил» без правок — тот, кто создал.
 */
export interface GridAudit<Row> {
  createdBy: (row: Row) => string;
  updatedBy: (row: Row) => string;
  createdAt: (row: Row) => string;
  updatedAt: (row: Row) => string;
}

/**
 * Массовое действие над отмеченными строками (прототип `cfg.bulk`, ТЗ «Действия над записью»):
 * кнопка на панели «Выбрано: N». `done()` снимает выбор, когда действие выполнено.
 */
export interface GridBulkAction<Row> {
  id: string;
  label: string;
  icon?: IconName;
  danger?: boolean;
  /**
   * Строки — в порядке списка на экране (прототип `cpFillDlg`, `ord`), а не в порядке отметок (`grid.js`,
   * `[...s.sel]`): нужно окну, где строки идут таблицей («Заполнить по списку»).
   */
  listOrder?: boolean;
  run: (rows: readonly Row[], done: () => void) => void;
}

/** Отмеченные строки списка с массовыми действиями (галочки в таблице и карточках). */
export interface GridRowSelection<Row> {
  has: (row: Row) => boolean;
  toggle: (row: Row, on: boolean) => void;
  /** Все строки страницы отмечены — галочка в заголовке стоит. */
  allOnPage: boolean;
  togglePage: (on: boolean) => void;
}

/** Подсветка строки (прототип `rowClass`): заблокированный — приглушённо, просроченный — красным. */
export type GridRowTone = 'muted' | 'overdue' | 'warn';

/**
 * Цветная полоска слева у строки и плитки (прототип `.gt tr.k-day`, `.gcard.k-month`): вид срока задачи
 * — «На день» синим, «На месяц» фиолетовым; цвет дополняет текстовая метка в строке.
 */
export type GridRowStripe = 'info' | 'violet';

/** Тексты списка из словаря (компонент своих текстов не пишет). */
export interface GridLabels {
  /** «250 сотрудников». */
  count: (total: number) => string;
  /** Группа кнопок вида: «Вид списка». */
  view: string;
  table: string;
  cards: string;
  /** Третий вид — «Доска»; подсказка кнопки — «Доска: записи карточками по столбцам». */
  kanban: string;
  kanbanHint: string;
  /** Кнопка столбца доски: «Столбцы: Статус»; подсказка — «Выбрать, по какому полю разложить записи на доске». */
  boardBy: (label: string) => string;
  boardByHint: string;
  /** На доске вместо «Столбцы» — «Поля»; подсказка — «Какие поля показывать на карточке: первые пять видимых». */
  boardFields: string;
  boardFieldsHint: string;
  /** Пункт «⋯» на телефоне: «Поля карточки». */
  boardFieldsName: string;
  /** Столбец доски для диктора: «В работе: 12». */
  boardColumn: (label: string, count: number) => string;
  /** Пустой столбец: «Нет записей». */
  boardEmpty: string;
  /** «Показать ещё 30 из 45». */
  boardMore: (next: number, left: number) => string;
  /** «Показаны первые 60 столбцов из 75 — сузьте список фильтром или поиском». */
  boardCut: (shown: number, total: number) => string;
  /** Низ доски: «Как перенести» и подсказка «?» к нему (прототип v139). */
  boardHow: string;
  /** Текст подсказки: «Карточку можно перетащить в другой столбец», «Перенос — в меню карточки «⋯»». */
  boardTipDrag: string;
  boardTipMenu: string;
  /** Пункт меню карточки: «Перенести в столбец…». */
  boardMove: string;
  /** Телефон (прототип v139): «Сортировка», «по возрастанию», «по убыванию», «Без сортировки». */
  sort: string;
  sortAsc: string;
  sortDesc: string;
  sortNone: string;
  /** Телефон: кнопка «Фильтр» с числом для диктора — «Фильтр: 2». */
  filterN: (n: number) => string;
  /** Телефон: кнопка «⋯» — «Ещё», для диктора — «Ещё: вид, группировка, поля, Excel». */
  more: string;
  moreHint: string;
  /** Телефон, пункты «⋯»: «Столбцы доски», «5 из 9», «Плотность», «Выбрать несколько». */
  boardColumns: string;
  shownOf: (n: number, total: number) => string;
  density: string;
  selectMany: string;
  /** «Столбцы». */
  columns: string;
  /** Пояснение в меню «Столбцы». */
  columnsHint: string;
  /** Метка служебного столбца: «системный». */
  system: string;
  moveUp: string;
  moveDown: string;
  /** Подсказка у ручки строки: «Перетащите, чтобы поменять порядок». */
  dragHint: string;
  /** Кнопка настроек вида: «Настройки вида», подсказка — «Плотность и ширина». */
  viewOptions: string;
  viewOptionsHint: string;
  densityNormal: string;
  densityCompact: string;
  widthFull: string;
  widthCenter: string;
  resetView: string;
  resetViewSub: string;
  /** «Карточек в ряд» (доработки 20.12.2026, П3): кнопка «В ряд: авто», меню «Авто» и «3 карточки в ряд». */
  perRow: (n: number) => string;
  perRowHint: string;
  perRowMenu: (n: number) => string;
  perRowAny: string;
  perRowAnySub: string;
  perRowN: (n: number) => string;
  /** Мини-кнопки меню «Столбцы» (П4): «Выделить все», «Убрать все», «По умолчанию». */
  colsQuick: string;
  colsAll: string;
  colsNone: string;
  colsNoneHint: string;
  colsDefault: string;
  colsDefaultHint: string;
  /** Подсказка заголовка: «Сортировать: ФИО». */
  sortBy: (label: string) => string;
  columnWidth: string;
  /** Кнопка «⋯» и меню записи: «Действия». */
  actions: string;
  /** «1–25 из 250» (прототип v139). */
  shown: (from: number, to: number, total: number) => string;
  perPage: string;
  allRows: string;
  prev: string;
  next: string;
  loadError: string;
  loadErrorText: string;
  retry: string;
  /** Строка итогов: «Итого по фильтру · 12». */
  totalByFilter: (count: number) => string;
  /** Панель массовых действий: «Выбрано: 3». */
  selected: (count: number) => string;
  clearSelection: string;
  selectAll: string;
  selectRow: string;
  /** Галочка карточки: «Выбрать». */
  selectCard: string;
  /** Подписи служебных столбцов. */
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  /** Строка карточки: «Создал: Алишер Т., 12.03.2026 10:15». */
  createdLine: (text: string) => string;
  updatedLine: (text: string) => string;
  /** «Ничего не найдено»: заголовок и «Сбросить фильтры» (прототип v139: без пояснения). */
  notFound: string;
  resetFilters: string;
  /** Кнопка фильтра у заголовка: подсказка «Фильтр», для диктора — «Фильтр: ФИО». */
  filter: string;
  filterOf: (label: string) => string;
  filterContains: string;
  filterFrom: string;
  filterTo: string;
  filterBounds: string;
  filterSince: string;
  filterUntil: string;
  filterBadNumber: string;
  filterFind: string;
  /** Поле поиска значений у столбца с контрагентами — «Название или ИНН». */
  filterFindDigits: string;
  filterAll: string;
  /** Пустое значение в фильтре, группе и чипе: «(Пусто)». */
  empty: string;
  filterLoading: string;
  filterLoadError: string;
  /** «Показаны первые 500 значений из 1 240 — сузьте список поиском». */
  filterMore: (n: number, total: number) => string;
  /** Отдельных отметок больше, чем уходит в фильтр. */
  filterTooMany: string;
  clear: string;
  apply: string;
  groupByColumn: string;
  ungroupColumn: string;
  /** Уведомление: «Не больше двух уровней — второй уровень заменён». */
  groupReplaced: string;
  /** Кнопка «Группировка» и «Группировка (2)». */
  group: string;
  groupN: (n: number) => string;
  groupButtonHint: string;
  groupLevel1: string;
  groupLevel2: string;
  groupNone: string;
  groupAggs: string;
  groupHint: string;
  groupRemove: string;
  /** Итоги в строке группы: «Не считать», «Сумма», «Среднее», «Минимум», «Максимум», «Количество». */
  aggNone: string;
  agg: Readonly<Record<GroupAgg, string>>;
  /** Низ сгруппированного списка: «Групп: 4 · записей: 52». */
  groupsShown: (groups: number, total: number) => string;
  /** Кнопка над сгруппированным списком: «Свернуть все», а когда все группы свёрнуты — «Развернуть все». */
  expandAll: string;
  collapseAll: string;
  /** Подсказки кнопки: «Развернуть все группы», «Свернуть все группы». */
  expandAllHint: string;
  collapseAllHint: string;
  /** Чипы над списком: «Группировка:», «Поиск:», «от 100», «до 200», «с 01.03.2026», «по …», «+3». */
  chipGroup: string;
  chipSearch: string;
  chipFrom: (v: string) => string;
  chipTo: (v: string) => string;
  chipSince: (v: string) => string;
  chipUntil: (v: string) => string;
  chipMore: (n: number) => string;
  /** Галочки по «Выбрать все» с поиском: «все», «содержит «ИП»», «кроме Стажёр», «кроме содержащих «ИП»». */
  chipAll: string;
  chipMatch: (q: string) => string;
  chipExcept: (v: string) => string;
  chipExceptMatch: (q: string) => string;
  ungroup: string;
  clearSearch: string;
  removeFilter: string;
  resetAll: string;
  /** «В Excel» и подсказка к ней. */
  excel: string;
  excelHint: string;
}
