import { CAL_VIEW_KEYS, type CalViewKey } from '../calendar/keys';
import type { CalSaved } from '../calendar/view';
import { MENU_MODULE_IDS, type MenuModuleId } from '../org/modules';

/**
 * Списки записей (ТЗ «Общие элементы интерфейса» → «Списки записей (UnifiedDataGrid)», прототип
 * ui/grid.js): страницы, сортировка, поиск, группировка, ключи списков для настроек вида.
 * Сортировку, страницы, фильтры, поиск и итоги групп выполняет сервер; эти правила общие для API и
 * экрана.
 */

/** «По 25, 50, 100 или «Все записи»» (ТЗ «Страницы»). */
export const LIST_PAGE_SIZES = [25, 50, 100] as const;
export type ListPageSize = (typeof LIST_PAGE_SIZES)[number] | 'all';
export const DEFAULT_PAGE_SIZE: ListPageSize = 25;

/**
 * «Все записи» за один запрос — не больше стольких строк: большой реестр на «Все записи» листается
 * страницами по 5 000, а не грузит в браузер десятки тысяч строк (ТЗ: «большие реестры загружаются
 * с сервера постранично»).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#30 — в прототипе «Все записи» без предела; решение заказчика — А.
export const ALL_ROWS_LIMIT = 5000;

export function isListPageSize(value: unknown): value is ListPageSize {
  return value === 'all' || (LIST_PAGE_SIZES as readonly unknown[]).includes(value);
}

/** Сколько строк на странице. */
export function pageLimit(size: ListPageSize): number {
  return size === 'all' ? ALL_ROWS_LIMIT : size;
}

/** Число страниц; у пустого списка — одна. */
export function pageCount(total: number, size: ListPageSize): number {
  return Math.max(1, Math.ceil(total / pageLimit(size)));
}

/**
 * Номер страницы в пределах списка (с 1): после удаления записей или смены фильтра страница за
 * концом списка становится последней (прототип refresh: `if(s.page>=pages)s.page=pages-1`).
 */
export function clampPage(page: number, total: number, size: ListPageSize): number {
  const whole = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(Math.max(1, whole), pageCount(total, size));
}

/** «Показано 1 – 25 из 140»: номера первой и последней записи страницы; у пустого списка — 0 и 0. */
export function shownRange(
  page: number,
  size: ListPageSize,
  total: number,
): { from: number; to: number } {
  if (total <= 0) return { from: 0, to: 0 };
  const limit = pageLimit(size);
  const current = clampPage(page, total, size);
  return { from: (current - 1) * limit + 1, to: Math.min(total, current * limit) };
}

export type SortDir = 'asc' | 'desc';

export interface ListSort {
  key: string;
  dir: SortDir;
}

/**
 * Клик по заголовку столбца: по возрастанию → по убыванию → без сортировки (ТЗ «Сортировка»,
 * прототип bind, `data-sort`). Клик по другому столбцу начинает с возрастания.
 */
export function nextSort(current: ListSort | null, key: string): ListSort | null {
  if (!current || current.key !== key) return { key, dir: 'asc' };
  return current.dir === 'asc' ? { key, dir: 'desc' } : null;
}

/**
 * Тип столбца (прототип grid.js, `type`): от него зависят фильтр, сортировка и вид значения. Деньги —
 * тыйыны, `datetime` — момент, дата фильтра для него — по Бишкеку.
 */
export type ListColumnType = 'text' | 'enum' | 'int' | 'money' | 'date' | 'datetime';

export type ListFilterType = 'text' | 'enum' | 'num' | 'date';

/** Фильтр у столбца — по его типу (ТЗ «Фильтр у каждого столбца по его типу»; прототип ftype). */
export function filterTypeOf(type: ListColumnType): ListFilterType {
  if (type === 'enum') return 'enum';
  if (type === 'date' || type === 'datetime') return 'date';
  if (type === 'int' || type === 'money') return 'num';
  return 'text';
}

/**
 * Шаг выбора в фильтре-галочках: отметить (`on`) или снять отдельные значения `vals` либо все
 * значения, подпись которых содержит `match` (ТЗ «Поиск и фильтры»: «Выбрать все» отмечает все
 * значения, подходящие под «Найти значение», в том числе не показанные; '' — все значения).
 */
export type EnumStep = { on: boolean; vals: string[] } | { on: boolean; match: string };

/**
 * Выбор в фильтре-галочках: отмеченные значения `vals` ('' — «(Пусто)»), а после них по порядку
 * шаги `steps` (`enumChecked`). Без шагов — просто отмеченные значения, как в прототипе.
 */
export interface EnumSelection {
  vals: string[];
  steps?: EnumStep[];
}

/**
 * Значение фильтра столбца (ТЗ «Поиск и фильтры»): текст — подстрока; справочник — выбор галочками
 * (`EnumSelection`); число — «От» и «До» включительно; дата — `YYYY-MM-DD`, «По дату» — включая весь
 * день.
 */
export type ListFilterValue =
  | { type: 'text'; q: string }
  | ({ type: 'enum' } & EnumSelection)
  | { type: 'num'; from?: number | null; to?: number | null }
  | { type: 'date'; from?: string | null; to?: string | null };

/**
 * Отдельных значений во всех шагах фильтра-галочек — не больше стольких, шагов — не больше стольких:
 * фильтр уходит в адресе запроса. Много значений выбираются шагом «Выбрать все» по поиску.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#36 — в прототипе предела нет; вопрос заказчику задан.
export const ENUM_FILTER_VALS_MAX = 200;
export const ENUM_FILTER_STEPS_MAX = 20;

/** Сколько отдельных значений в выборе: отмеченные и значения всех шагов. */
export function enumSelectionSize(selection: EnumSelection): number {
  return (selection.steps ?? []).reduce(
    (n, s) => n + ('vals' in s ? s.vals.length : 0),
    selection.vals.length,
  );
}

/**
 * Подходит ли значение под «Найти значение» в фильтре-галочках (прототип filterPop: подпись содержит
 * текст без учёта регистра и «ё»): '' — подходит любое; у пустого значения подписи нет — «(Пусто)»
 * поиском не находится, как в прототипе. У столбца с контрагентами (прототип v93, `c.inn`) значение
 * находится и по ИНН: `digits` — ИНН контрагента, текст из одних цифр (пробелы не в счёт) ищется в
 * нём подряд. Эталон для поиска значений на сервере.
 */
export function matchesValue(label: string | null, match: string, digits?: string | null): boolean {
  const needle = searchText(match.trim());
  if (!needle) return true;
  if (label !== null && searchText(label).includes(needle)) return true;
  if (!digits) return false;
  const compact = needle.replace(/\s/g, '');
  return /^\d+$/.test(compact) && digits.includes(compact);
}

function stepCovers(
  step: EnumStep,
  value: string,
  label: string | null,
  digits: string | null | undefined,
): boolean {
  return 'match' in step ? matchesValue(label, step.match, digits) : step.vals.includes(value);
}

/**
 * Отмечено ли значение (код `value`, подпись как на экране `label`): решает последний шаг, который
 * его касается; если ни один — отмечено ли оно в `vals`. Эталон для условия фильтра на сервере.
 * `digits` — ИНН значения у столбца с контрагентами (`matchesValue`).
 */
export function enumChecked(
  selection: EnumSelection,
  value: string,
  label: string | null,
  digits?: string | null,
): boolean {
  const steps = selection.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    if (stepCovers(steps[i]!, value, label, digits)) return steps[i]!.on;
  }
  return selection.vals.includes(value);
}

/** Выбрано всё — фильтра нет. */
export function enumAll(): EnumSelection {
  return { vals: [], steps: [{ on: true, match: '' }] };
}

export function isEnumAll(selection: EnumSelection): boolean {
  const [first, ...rest] = selection.steps ?? [];
  return !!first && !rest.length && first.on && 'match' in first && !searchText(first.match.trim());
}

/** Подпись значения, если она уже приходила с сервера; undefined — не известна. */
export type EnumLabelOf = (value: string) => string | null | undefined;

/** ИНН значения столбца с контрагентами, если значение уже приходило с сервера (`matchesValue`). */
export type EnumDigitsOf = (value: string) => string | null | undefined;

/**
 * Отмечены ли наверняка все значения, подпись которых содержит `match` ('' — все значения): галочка
 * «Выбрать все», когда пришли не все подходящие (прототип: `m.every(k => on.has(k))`). Да — если
 * есть шаг «отметить всё, что содержит …», покрывающий этот поиск, и после него ни один шаг не мог
 * снять подходящее значение. В сомнении — «не все»: тогда «Выбрать все» отметит, а не снимет.
 */
export function enumMatchChecked(
  selection: EnumSelection,
  match: string,
  labelOf: EnumLabelOf,
  digitsOf?: EnumDigitsOf,
): boolean {
  const needle = searchText(match.trim());
  const steps = selection.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]!;
    if (s.on) {
      if ('match' in s && needle.includes(searchText(s.match.trim()))) return true;
    } else if (
      'match' in s ||
      s.vals.some((v) => {
        const label = labelOf(v);
        return label === undefined || matchesValue(label, needle, digitsOf?.(v));
      })
    ) {
      return false;
    }
  }
  return false;
}

/** Отмечено ли значение, если это можно сказать по известным подписям; undefined — нельзя. */
function knownChecked(
  selection: EnumSelection,
  value: string,
  labelOf: EnumLabelOf,
  digitsOf: EnumDigitsOf | undefined,
): boolean | undefined {
  const label = labelOf(value);
  if (label === undefined && (selection.steps ?? []).some((s) => 'match' in s)) return undefined;
  return enumChecked(selection, value, label ?? null, digitsOf?.(value));
}

/**
 * Следующий шаг выбора (прототип filterPop: галочка значения, «Выбрать все» по «Найти значение»):
 * новый шаг перекрывает прежние у тех значений, которых касается, поэтому перекрытые значения и
 * более узкие поиски из прежних шагов убираются; шаг, который ничего не меняет (отметить уже
 * отмеченное, снять снятое), не добавляется; без поиска выбор остаётся просто набором значений.
 */
export function addEnumStep(
  selection: EnumSelection,
  step: EnumStep,
  labelOf: EnumLabelOf,
  digitsOf?: EnumDigitsOf,
): EnumSelection {
  if ('vals' in step && !step.vals.length) return selection;
  const needle = 'match' in step ? searchText(step.match.trim()) : '';
  if ('match' in step && !needle) return step.on ? enumAll() : { vals: [] };
  const covered = (value: string) => {
    if ('vals' in step) return step.vals.includes(value);
    const label = labelOf(value);
    return label !== undefined && matchesValue(label, needle, digitsOf?.(value));
  };
  let vals = selection.vals.filter((v) => !covered(v));
  const steps: EnumStep[] = [];
  for (const s of selection.steps ?? []) {
    if ('vals' in s) {
      const rest = s.vals.filter((v) => !covered(v));
      if (rest.length) steps.push({ on: s.on, vals: rest });
    } else if (!needle || !searchText(s.match.trim()).includes(needle)) {
      steps.push(s);
    }
  }
  const before: EnumSelection = { vals, steps };
  const unchanged =
    'match' in step
      ? step.on && enumMatchChecked(before, step.match, labelOf, digitsOf)
      : step.vals.every((v) => knownChecked(before, v, labelOf, digitsOf) === step.on);
  const last = steps.at(-1);
  if (unchanged) {
    // Шаг ничего не меняет — выбор остаётся прежним (без перекрытых им записей).
  } else if ('vals' in step && last && 'vals' in last && last.on === step.on) {
    steps[steps.length - 1] = { on: step.on, vals: [...last.vals, ...step.vals] };
  } else {
    steps.push('vals' in step ? { on: step.on, vals: [...step.vals] } : step);
  }
  // Снятие, когда ещё ничего не отмечено, ничего не меняет; до «все значения» отмеченные не нужны.
  while (!vals.length && steps[0] && !steps[0].on) steps.shift();
  const first = steps[0];
  if (first && first.on && 'match' in first && !searchText(first.match.trim())) vals = [];
  if (steps.some((s) => 'match' in s)) return { vals, steps };
  const set = new Set(vals);
  for (const s of steps as { on: boolean; vals: string[] }[]) {
    for (const v of s.vals) {
      if (s.on) set.add(v);
      else set.delete(v);
    }
  }
  return { vals: [...set] };
}

/**
 * Поиск из верхней панели (ТЗ «Общий поиск», «Поиск и фильтры»): текст и столбцы, которые видны на
 * экране, — ищется по тому, что видно. Без столбцов — по всем столбцам списка.
 */
export interface ListSearch {
  q: string;
  keys: readonly string[];
}

/**
 * Запрос страницы списка: `sort` undefined — по умолчанию списка, null — без сортировки; `group` —
 * столбцы группировки (до двух), `agg` — итог в строке группы у числовых столбцов.
 */
export interface ListQuery {
  sort: ListSort | null | undefined;
  page: number;
  size: ListPageSize;
  filters: Readonly<Record<string, ListFilterValue>>;
  search?: ListSearch;
  group?: readonly string[];
  agg?: Readonly<Record<string, GroupAgg>>;
}

/** Строк в выгрузке в Excel — не больше стольких за раз (годовые отчёты большой организации — около 8 000). */
export const EXPORT_ROWS_LIMIT = 50_000;

/**
 * «В Excel» — не больше стольких выгрузок за час на пользователя и одна одновременно: файл собирается в
 * памяти сервера (docs/decisions.md, п. 38).
 */
export const EXPORT_HOURLY_LIMIT = 20;

/** Целое с разрядами через неразрывный пробел: «50 000» (как суммы `formatSom`, без копеек). */
export function formatCount(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
}

/** В сгруппированном списке страниц по 25 нет: все записи по 5 000 за раз, как «Все записи». */
export function listPageSize(query: Pick<ListQuery, 'size' | 'group'>): ListPageSize {
  return query.group?.length ? 'all' : query.size;
}

/**
 * Текст для поиска (прототип `norm`): без учёта регистра, «ё» = «е», неразрывный пробел — обычный.
 */
export function searchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\u00a0/g, ' ');
}

/** Знаки, которые поиск пропускает (прототип `strip`): пробелы, дефисы, скобки, «+», точки, запятые… */
export const SEARCH_SKIP_CHARS = /[\s\-()+.,№«»"]/g;

/** Сжатый поиск (без пробелов и знаков) — только с трёх оставшихся символов, иначе находит всё подряд. */
export const SEARCH_COMPACT_MIN = 3;

export function compactSearchText(value: string): string {
  return searchText(value).replace(SEARCH_SKIP_CHARS, '');
}

/**
 * Подходит ли текст ячейки под поиск (прототип compute): подстрока без учёта регистра и «ё»; а с
 * трёх значащих символов — ещё и без пробелов, дефисов и скобок с обеих сторон, поэтому «0555
 * 123456» находит «+996 555 123 456», а «1250,50» — «1 250,50». Эталон для поиска на сервере.
 */
export function matchesSearch(text: string, q: string): boolean {
  const needle = searchText(q.trim());
  if (!needle) return true;
  if (searchText(text).includes(needle)) return true;
  const compact = compactSearchText(q);
  return compact.length >= SEARCH_COMPACT_MIN && compactSearchText(text).includes(compact);
}

/** Не больше двух уровней группировки (ТЗ «Группировка»). */
export const MAX_GROUP_LEVELS = 2;

/** Итог числового столбца в строке группы (ТЗ «Группировка»; прототип `AGG_L`). */
export const GROUP_AGGS = ['sum', 'avg', 'min', 'max', 'count'] as const;
export type GroupAgg = (typeof GROUP_AGGS)[number];

/** Выбор итога в окне «Группировка»: итог или «Не считать». */
export type GroupAggChoice = GroupAgg | 'none';

export function isNumericColumn(type: ListColumnType): boolean {
  return type === 'int' || type === 'money';
}

/**
 * Итог столбца в строке группы: у числовых — выбор пользователя («Не считать» — нет итога), иначе
 * сумма (ТЗ: «сумма (по умолчанию)»; docs/deviations.md, п. 33, решение А — у всех числовых, прототип
 * поправят); у остальных итога нет.
 */
export function groupAggOf(type: ListColumnType, saved?: GroupAggChoice): GroupAgg | null {
  if (!isNumericColumn(type) || saved === 'none') return null;
  return saved ?? 'sum';
}

/**
 * «Группировать по этому столбцу» / «Убрать группировку по этому столбцу» в меню столбца (прототип
 * filterPop, `gf-grp`): столбец в группировке — уходит из неё; уровней меньше двух — становится
 * следующим; оба заняты — заменяет второй (`replaced`: «Не больше двух уровней — второй уровень
 * заменён»).
 */
export function toggleGroupLevel(
  group: readonly string[],
  key: string,
): { group: string[]; replaced: boolean } {
  if (group.includes(key)) return { group: group.filter((k) => k !== key), replaced: false };
  if (group.length < MAX_GROUP_LEVELS) return { group: [...group, key], replaced: false };
  return { group: [group[0]!, key], replaced: true };
}

/** Уровни из окна «Группировка» (прототип groupPop): без пустых и повторов, второй — только при первом. */
export function groupLevels(first: string, second: string): string[] {
  if (!first) return [];
  return second && second !== first ? [first, second] : [first];
}

/**
 * Группа сгруппированного списка (ТЗ «Группировка»: название, число записей, итоги; итоги считает
 * сервер): `key` — значение столбца строкой ('' — пусто; у момента — день по Бишкеку), `label` — как
 * на экране (null — «(Пусто)»), `aggs` — итоги числовых столбцов, `sub` — группы второго уровня.
 */
export interface ListGroup {
  key: string;
  label: string | null;
  count: number;
  aggs: Record<string, number | null>;
  sub?: ListGroup[];
}

/**
 * Сортировка по умолчанию во всех списках — от новых к старым по системному столбцу «Создано»
 * (ТЗ «Сортировка»; у расчётных списков без «Создано» своя, её задаёт список).
 */
export const DEFAULT_LIST_SORT: ListSort = { key: 'createdAt', dir: 'desc' };

/**
 * Настройки вида списка у пользователя (ТЗ «Настройки вида»; прототип gsave): вид «Таблица /
 * Карточки / Доска» — отдельно на ПК (`view`) и на телефоне (`phoneView`), столбец доски (`kb`), плотность, ширина, показанные и скрытые столбцы (столбца нет ни там, ни там — он
 * появился позже, у него видимость по умолчанию), порядок, ширины в px, сортировка (null —
 * пользователь выключил сортировку, нет поля — по умолчанию), записей на странице, группировка
 * (до двух столбцов) и итоги групп (`agg`). У страницы модуля (`statsViewKey`) — только «Статистика»:
 * показана ли она на ПК (`stats`) и на телефоне (`phoneStats`). Схема для API — `ViewSettings` в
 * `@buhuchet/shared`.
 */
/** Вид списка: «Таблица», «Карточки» и «Доска» (канбан; только у списков, где она есть). */
export const GRID_VIEWS = ['table', 'cards', 'kanban'] as const;
export type GridViewKind = (typeof GRID_VIEWS)[number];

export interface GridViewSettings {
  group?: string[];
  agg?: Record<string, GroupAggChoice>;
  stats?: boolean;
  phoneStats?: boolean;
  view?: GridViewKind;
  phoneView?: GridViewKind;
  /** Вид «Доска»: столбец списка, по значениям которого разложены записи (прототип `s.kb`). */
  kb?: string;
  density?: 'normal' | 'compact';
  width?: 'full' | 'center';
  /** Вид «Карточки»: карточек в ряд, 0 — авто (доработки 20.12.2026, П3; прототип v214 `ccols`). */
  ccols?: number;
  shown?: string[];
  hidden?: string[];
  order?: string[];
  widths?: Record<string, number>;
  sort?: ListSort | null;
  size?: ListPageSize;
  /** Календарь места (ключи `cal.<место>`, доработки 29.11.2026): вид, мини-кнопки, праздники, фильтры. */
  cal?: CalSaved;
}

/**
 * Списки, у которых сохраняются настройки вида пользователя (ТЗ «Настройки вида … запоминаются для
 * каждого пользователя и каждого списка»): ключ — «модуль.вкладка». Новый список добавляет свой ключ
 * сюда — сервер не хранит настройки списков, которых нет.
 */
export const GRID_KEYS = [
  // «Главная» → «Аналитика»: выручка по контрагентам (прототип `'an-cps'`).
  'home.analytics',
  // «Главная» → «Активность»: сотрудники за период (прототип v84 `'home-act'`).
  'home.act',
  // «Контрагенты»: вкладки «Все», «Мои контрагенты» и «Должники» (`'cps-'+tab` в прототипе) и «Отчёты к
  // сдаче» карточки.
  'cps.all',
  'cps.mine',
  'cps.debtors',
  'cps.reports',
  // «Обращения с сайта» (доработки 20.12.2026, сайт П8).
  'cps.appeals',
  // «Отчеты для сдачи»: у каждой вкладки свой вид, как `'rep-'+tab` в прототипе.
  'reports.week',
  'reports.overdue',
  'reports.waiting',
  'reports.all',
  // Таблица среза «Календаря» (прототип `'rep-cal'`; доработки 29.11 — срез дня, недели или месяца).
  'reports.calendar',
  // «По месяцам»: что сдать и оплатить за месяц по всем контрагентам (прототип `'rep-months'`).
  'reports.months',
  // «Задачи»: у каждой вкладки свой вид, как `'tasks-'+tab` в прототипе.
  'tasks.mine',
  'tasks.byme',
  'tasks.all',
  'tasks.overdue',
  // «Повторы»: одна строка на серию (доработки 28.11.2026, прототип `'tasks-series'`).
  'tasks.series',
  // Таблица среза «Календаря» задач (доработки 29.11.2026, прототип `'tasks-cal'`).
  'tasks.cal',
  'staff.list',
  'staff.roles',
  // «Списания в бонус» (прототип `'bonus'`).
  'staff.bonus',
  // «Бонусы» (прототип v84): «Остатки», «Начисления и списания», журнал одного сотрудника
  // (`'bonus-bal'`, `'bonus-log'`, `'bonus-emp'`).
  'staff.bonus.bal',
  'staff.bonus.log',
  'staff.bonus.emp',
  // «Финансовые операции»: у каждой вкладки свой вид, как `'fin-'+tab` в прототипе; «Журнал
  // поступлений» — `'fin-journal'`.
  'fin.all',
  'fin.tax',
  'fin.fee',
  'fin.proj',
  'fin.wo',
  'fin.journal',
  // «Проекты контрагентов»: вкладки «Активные», «Все», «Мои» (`'proj-'+tab` в прототипе).
  'projects.active',
  'projects.all',
  'projects.mine',
  // «Показатели контрагентов»: вкладки «За период» и «Не заполнено»; у «Ввода за месяц» — только итог
  // под каждым столбцом (`agg`: ключ — `i` и id показателя без дефисов; прототип `g5.kpitot`).
  'kpi.month',
  'kpi.period',
  'kpi.missing',
  // «Файловый менеджер»: вкладок нет.
  'files.list',
  'files.sent',
  'kb.team',
  // «Видео» и «Просмотры видео» (прототип v79).
  'kb.video',
  'kb.vviews',
  // Админка → «База знаний (содержимое)»: «Шаги уроков», «Статьи», «Показы» (2.39), «Новости» (2.32),
  // «Видео» и «Просмотры видео» (прототип v79).
  'kbadm.steps',
  'kbadm.arts',
  'kbadm.shows',
  'kbadm.news',
  'kbadm.video',
  'kbadm.vviews',
  'accounts.list',
  'orgs.list',
  // Админка → «Организации» → «Активность» (прототип v84).
  'orgs.act',
  // Карточка организации: «Сотрудники», «Контрагенты», «Отчёты» (доработки 20.11.2026, пакет 2, блок 1).
  'orgs.card.staff',
  'orgs.card.cps',
  'orgs.card.rep',
  'orgs.card.repm',
  // Карточка организации → «Файлы» (доработки 20.11.2026, пакет 2, блок 4).
  'orgs.card.files',
  // Админка → «Организации» → «Заявки» (задача #165).
  'orgs.leads',
  // Админка → «Организации» → «Подписки»: организации и виды подписок (доработки 20.11.2026, блок 6).
  'orgs.subs',
  'orgs.subkinds',
  // Админка → «Организации» → «Сайты организаций»: сайты, жалобы, шаблоны (доработки 20.12.2026, сайт П7).
  'orgs.sites',
  'orgs.sitecmp',
  'orgs.sitetpl',
  // Админка → «Файлы» → «Все файлы» (доработки 20.11.2026, пакет 2, блок 3; прототип `'adm-files'`).
  'afiles.all',
  // «Витрина данных» → «API Токены»: у организации и в Админке (прототип `'dm-tok'`, `'dm-tok-adm'`).
  'dm.tok',
  'dm.tok.adm',
  // «Витрина данных» → «Ссылки» (доработки 11.12.2026: дашборды, блок 5; прототип `'dm-links'`): у
  // организации и в Админке (со столбцом «Организация», блок 6, пункт 3).
  'dm.lnk',
  'dm.lnk.adm',
  'dm.log',
  // Админка → «Витрина данных» → «Шаблоны» (прототип `'dm-tpl'`).
  'dm.tpl',
  // «Витрина данных» → «Вывод»: таблица результата шаблона — один вид на все шаблоны (прототип
  // `'dm-' + код`; docs/deviations.md п. И-16).
  'dm.out',
  'l10n.list',
  // Админка → «Документация платформы»: «API» (прототип v83), «Таблицы», «Все поля», «Значения полей»,
  // «Функции базы» и «Модули» (прототип v170 `adm-td-*`).
  'tdocs.api',
  'tdocs.tables',
  'tdocs.fields',
  'tdocs.enums',
  'tdocs.fns',
  'tdocs.mods',
  'dicts.types',
  // «Справочники платформы»: «Поиск по всем значениям» и окно каждого справочника (ORG_DICT_WINDOW_IDS).
  'dicts.platform',
  'dicts.platform.taxes',
  'dicts.platform.en_rates',
  'dicts.platform.law_acts',
  'dicts.platform.bases',
  'dicts.platform.regimes',
  'dicts.platform.benefits',
  'dicts.platform.gked',
  'dicts.platform.forms',
  'dicts.platform.phones',
  'dicts.platform.organs',
  'dicts.platform.ugns',
  'dicts.platform.banks',
  'dicts.platform.bik',
  'dicts.platform.calendar',
  'dicts.platform.statuses',
  'dicts.platform.cats',
  'dicts.platform.templates',
  // Админка → «Справочники платформы»: справочник каждой вкладки (у «Налогов и ставок» — три таблицы),
  // «Загрузки» и «Запросы».
  'pdicts.types',
  'pdicts.taxes',
  'pdicts.en_rates',
  'pdicts.property_rates',
  // «Акты и редакции» (доработки 30.11.2026, прототип v181 `'adm-lawacts'`).
  'pdicts.lawacts',
  // «Среднемесячная зарплата» (доработки 04.12.2026, прототип v192 `'adm-smz'`).
  'pdicts.smz',
  'pdicts.bases',
  'pdicts.regimes',
  'pdicts.benefits',
  'pdicts.gked',
  'pdicts.forms',
  'pdicts.phones',
  'pdicts.organs',
  'pdicts.ugns',
  'pdicts.banks',
  // «БИК банков» (доработки 19.12.2026, П5; прототип v107 `'adm-bik'`).
  'pdicts.bik',
  // «Производственный календарь», вид «Список» (доработки 23.12.2026, П2; прототип v215 `'pcal-days'`).
  'prodcal.days',
  'pdicts.cats',
  'pdicts.reasons',
  'pdicts.perms',
  'pdicts.loads',
  'pdicts.requests',
  // «Мои запросы» организации и Админка → «Запросы» (доработки 28.11.2026: запросы администратору,
  // прототип v169 `'my-req'`, `'adm-reqs-<вкладка>'` — у продукта один ключ, вкладка уходит параметром).
  'req.my',
  'req.adm',
  // Админка → «Запуски»: «Задачи» и «Запуски» (прототип `'run-jobs'`, `'run-list'`).
  'runs.jobs',
  'runs.list',
  // Админка → «Телеграм» → «Журнал» (прототип `'tg-log'`).
  'tg.log',
  // Подключение ИИ (доработки 25.12.2026, П7, П12; прототип v221 `'ai-conns'`, `'ai-log-<кому>'`): подключения и
  // журнал Админки, журнал владельца и «только мои» в окне «Мой ИИ».
  'ai.conns',
  'ai.log',
  'ai.orglog',
  'ai.mylog',
  // «Управленческий учёт» (доработки 01.01.2027; прототип v229, списки `ma-…`).
  'ma.ops',
  'ma.debt',
  'ma.state',
  'ma.cp',
  'ma.docs',
  'ma.docp',
  'ma.pls',
  'ma.outs',
  'ma.ppl',
  'ma.time',
  'ma.timep',
  'ma.flow',
  'ma.pf',
  'ma.plan',
  'ma.cal',
  'ma.close',
  'ma.sup',
  'ma.cats',
  'ma.accs',
] as const;
export type GridKey = (typeof GRID_KEYS)[number];

export function isGridKey(value: string): value is GridKey {
  return (GRID_KEYS as readonly string[]).includes(value);
}

/**
 * Ключ «Статистики» модуля в настройках вида: плашки-итоги скрываются и показываются для каждого
 * пользователя и каждого модуля отдельно (ТЗ «Статистика модуля»).
 */
export type StatsViewKey = `stats.${MenuModuleId}`;

export function statsViewKey(moduleId: MenuModuleId): StatsViewKey {
  return `stats.${moduleId}`;
}

/** Ключ настроек вида, которые хранит сервер: список или «Статистика» модуля. */
export type ViewKey = GridKey | StatsViewKey | CalViewKey;

export function isViewKey(value: string): value is ViewKey {
  if (isGridKey(value)) return true;
  if ((CAL_VIEW_KEYS as readonly string[]).includes(value)) return true;
  return MENU_MODULE_IDS.some((id) => value === statsViewKey(id));
}

/**
 * Показана ли «Статистика» модуля: выбор пользователя (свой на ПК и на телефоне), иначе — скрыта и на
 * ПК, и на телефоне (решение заказчика 13.11.2026, прототип v88; docs/deviations.md п. И-1).
 */
export function statsShown(settings: GridViewSettings, phone: boolean): boolean {
  return (phone ? settings.phoneStats : settings.stats) ?? false;
}

/**
 * Форма слова после числа: 1 сотрудник, 2 сотрудника, 5 сотрудников, 11 сотрудников (прототип
 * core/utils.js, plural).
 */
export function pluralForm(n: number): 'one' | 'few' | 'many' {
  const m = Math.abs(Math.trunc(n)) % 100;
  const k = m % 10;
  if (m > 10 && m < 20) return 'many';
  if (k > 1 && k < 5) return 'few';
  return k === 1 ? 'one' : 'many';
}
