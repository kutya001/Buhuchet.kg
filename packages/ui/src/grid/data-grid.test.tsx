import type { GridViewSettings } from '@buhuchet/domain';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ActionList, menuPosition, type ActionEntry } from '../action-menu';
import { Chip } from '../chip';
import {
  DataGrid,
  bulkRows,
  GridChips,
  GridFooter,
  pickRows,
  pickedInListOrder,
  type DataGridProps,
} from './data-grid';
import { GridErrorReportContext } from './error-report';
import { FilterPanel } from './grid-filter';
import { GridCards } from './grid-cards';
import { GridTable } from './grid-table';
import {
  ColumnsPanel,
  GridBulkBar,
  GridFoldButton,
  GridToolbar,
  GroupPanel,
  phoneMenus,
  phoneSort,
  type PhoneMenuArgs,
} from './grid-toolbar';
import { rowEvents } from './row-events';
import type { GridColumn, GridLabels, GridRowSelection } from './types';

interface Person {
  id: string;
  name: string;
  login: string;
  role: string;
  active: boolean;
  balance: number;
  by: string;
  at: string;
}

const COLUMNS: GridColumn<Person>[] = [
  { key: 'name', label: 'ФИО', type: 'text', width: 270, text: (p) => p.name },
  {
    key: 'login',
    label: 'Логин',
    type: 'text',
    width: 100,
    text: (p) => p.login,
    className: 'font-mono',
  },
  { key: 'role', label: 'Роль', type: 'enum', width: 170, text: (p) => p.role },
  {
    key: 'active',
    label: 'Статус',
    type: 'enum',
    text: (p) => (p.active ? 'Активен' : 'Заблокирован'),
  },
  {
    key: 'balance',
    label: 'Баланс',
    type: 'money',
    text: (p) => String(p.balance),
    total: (v) => `${v} сом`,
  },
  { key: 'by', label: 'Создал', type: 'enum', audit: 'created', text: (p) => p.by },
  { key: 'at', label: 'Создано', type: 'datetime', audit: 'created', text: (p) => p.at },
];
const DEFAULT_VISIBLE = ['name', 'role', 'active'];
const BY_CREATED = { key: 'at', dir: 'desc' } as const;

const LABELS: GridLabels = {
  count: (n) => `${n} сотрудников`,
  view: 'Вид списка',
  table: 'Таблица',
  cards: 'Карточки',
  kanban: 'Доска',
  kanbanHint: 'Доска: записи карточками по столбцам',
  boardBy: (label) => `Столбцы: ${label}`,
  boardByHint: 'Выбрать, по какому полю разложить записи на доске',
  boardFields: 'Поля',
  boardFieldsHint: 'Какие поля показывать на карточке: первые пять видимых',
  boardFieldsName: 'Поля карточки',
  boardColumn: (label, count) => `${label}: ${count}`,
  boardEmpty: 'Нет записей',
  boardMore: (next, left) => `Показать ещё ${next} из ${left}`,
  boardCut: (shown, total) =>
    `Показаны первые ${shown} столбцов из ${total} — сузьте список фильтром или поиском`,
  boardHow: 'Как перенести',
  boardTipDrag: 'Карточку можно перетащить в другой столбец',
  boardTipMenu: 'Перенос — в меню карточки «⋯»',
  boardMove: 'Перенести в столбец…',
  sort: 'Сортировка',
  sortAsc: 'по возрастанию',
  sortDesc: 'по убыванию',
  sortNone: 'Без сортировки',
  filterN: (n) => `Фильтр: ${n}`,
  more: 'Ещё',
  moreHint: 'Ещё: вид, группировка, поля, Excel',
  boardColumns: 'Столбцы доски',
  shownOf: (n, total) => `${n} из ${total}`,
  density: 'Плотность',
  selectMany: 'Выбрать несколько',
  columns: 'Столбцы',
  columnsHint: 'Галочка — показать столбец.',
  system: 'системный',
  moveUp: 'Выше',
  moveDown: 'Ниже',
  dragHint: 'Перетащите, чтобы поменять порядок',
  viewOptions: 'Настройки вида',
  viewOptionsHint: 'Плотность и ширина',
  densityNormal: 'Обычно',
  densityCompact: 'Компактно',
  widthFull: 'На весь экран',
  widthCenter: 'По центру',
  resetView: 'Сбросить вид',
  resetViewSub: 'Столбцы, порядок, ширины, сортировка, плотность',
  perRow: (n: number) => `В ряд: ${n || 'авто'}`,
  perRowHint: 'Сколько карточек в ряд',
  perRowMenu: (n: number) => `Карточек в ряд: ${n || 'авто'}`,
  perRowAny: 'Авто',
  perRowAnySub: 'По ширине экрана',
  perRowN: (n: number) => `${n} карточек в ряд`,
  colsQuick: 'Быстрый выбор',
  colsAll: 'Выделить все',
  colsNone: 'Убрать все',
  colsNoneHint: 'Останется первый столбец',
  colsDefault: 'По умолчанию',
  colsDefaultHint: 'Столбцы и порядок, как задано изначально',
  sortBy: (label) => `Сортировать: ${label}`,
  columnWidth: 'Ширина столбца',
  actions: 'Действия',
  shown: (from, to, total) => `${from}–${to} из ${total}`,
  perPage: 'На странице',
  allRows: 'Все записи',
  prev: 'Назад',
  next: 'Вперёд',
  loadError: 'Не удалось загрузить список',
  loadErrorText: 'Проверьте подключение к интернету и попробуйте ещё раз.',
  retry: 'Повторить',
  totalByFilter: (n) => `Итого по фильтру · ${n}`,
  createdLine: (t) => `Создал: ${t}`,
  updatedLine: (t) => `Изменил: ${t}`,
  selected: (n) => `Выбрано: ${n}`,
  clearSelection: 'Снять выбор',
  selectAll: 'Выбрать все на странице',
  selectRow: 'Выбрать строку',
  selectCard: 'Выбрать',
  createdBy: 'Создал',
  updatedBy: 'Изменил',
  createdAt: 'Создано',
  updatedAt: 'Изменено',
  notFound: 'Ничего не найдено',
  resetFilters: 'Сбросить фильтры',
  filter: 'Фильтр',
  filterOf: (label) => `Фильтр: ${label}`,
  filterContains: 'Содержит…',
  filterFrom: 'От',
  filterTo: 'До',
  filterBounds: 'Границы включительно',
  filterSince: 'С даты',
  filterUntil: 'По дату',
  filterBadNumber: 'Введите число, например 1 250,50',
  filterFind: 'Найти значение',
  filterFindDigits: 'Название или ИНН',
  filterAll: 'Выбрать все',
  empty: '(Пусто)',
  filterLoading: 'Загружаю значения…',
  filterLoadError: 'Не удалось загрузить значения.',
  filterMore: (n, total) => `Показаны первые ${n} значений из ${total}`,
  filterTooMany: 'Слишком много отдельных отметок.',
  clear: 'Очистить',
  apply: 'Применить',
  groupByColumn: 'Группировать по этому столбцу',
  ungroupColumn: 'Убрать группировку по этому столбцу',
  groupReplaced: 'Не больше двух уровней — второй уровень заменён',
  group: 'Группировка',
  groupN: (n) => `Группировка (${n})`,
  groupButtonHint: 'Группировать список по столбцам (до двух уровней)',
  groupLevel1: 'Уровень 1',
  groupLevel2: 'Уровень 2 (внутри первого)',
  groupNone: '— нет —',
  groupAggs: 'Итоги в строке группы',
  groupHint: 'Не больше двух уровней.',
  groupRemove: 'Убрать',
  aggNone: 'Не считать',
  agg: { sum: 'Сумма', avg: 'Среднее', min: 'Минимум', max: 'Максимум', count: 'Количество' },
  groupsShown: (g, n) => `Групп: ${g} · записей: ${n}`,
  expandAll: 'Развернуть все',
  collapseAll: 'Свернуть все',
  expandAllHint: 'Развернуть все группы',
  collapseAllHint: 'Свернуть все группы',
  chipGroup: 'Группировка:',
  chipSearch: 'Поиск:',
  chipFrom: (v) => `от ${v}`,
  chipTo: (v) => `до ${v}`,
  chipSince: (v) => `с ${v}`,
  chipUntil: (v) => `по ${v}`,
  chipMore: (n) => `+${n}`,
  chipAll: 'все',
  chipMatch: (q) => `содержит «${q}»`,
  chipExcept: (v) => `кроме ${v}`,
  chipExceptMatch: (q) => `кроме содержащих «${q}»`,
  ungroup: 'Убрать группировку',
  clearSearch: 'Очистить поиск',
  removeFilter: 'Убрать фильтр',
  resetAll: 'Сбросить всё',
  excel: 'В Excel',
  excelHint: 'Скачать файл Excel со всеми отфильтрованными записями',
};

const people = (n: number): Person[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Сотрудник ${i + 1}`,
    login: `user${i + 1}`,
    role: 'Бухгалтер',
    active: i % 2 === 0,
    balance: 100,
    by: 'Кутман О.',
    at: '12.03.2026 10:15',
  }));

function grid(over: Partial<DataGridProps<Person>> = {}) {
  const props: DataGridProps<Person> = {
    columns: COLUMNS,
    defaultVisible: DEFAULT_VISIBLE,
    defaultSort: BY_CREATED,
    settings: {},
    onSettingsChange: () => {},
    onResetView: () => {},
    data: { items: people(25), total: 250, page: 1, totals: {} },
    onPageChange: () => {},
    empty: <p>пусто</p>,
    rowKey: (p) => p.id,
    label: 'Сотрудники',
    labels: LABELS,
    ...over,
  };
  return renderToStaticMarkup(<DataGrid {...props} />);
}

/** Заголовки таблицы по порядку. */
const headers = (html: string) =>
  [...html.matchAll(/<th scope="col" data-column="(\w+)"/g)].map((m) => m[1]);

type Clickable = ReactElement<{
  onClick?: () => void;
  onChange?: (e: { target: { value: string; checked?: boolean } }) => void;
  'aria-label'?: string;
  'aria-pressed'?: boolean;
  disabled?: boolean;
  title?: string;
  children?: ReactNode;
}>;

/** Элементы нужного тега внутри разметки (компонент без хуков вызывается как функция). */
function find(tree: ReactNode, tag: string): Clickable[] {
  const found: Clickable[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    // Плашка без хуков — раскрыть, чтобы найти её крестик.
    if (n.type === Chip) return walk(Chip(n.props as Parameters<typeof Chip>[0]));
    if (n.type === tag) found.push(n as Clickable);
    walk(n.props.children);
  };
  walk(tree);
  return found;
}

describe('UnifiedDataGrid: таблица (ТЗ «Списки записей», прототип ui/grid.js)', () => {
  it('видны столбцы по умолчанию, остальные — в «Столбцы (видно / всего)»', () => {
    const html = grid();
    expect(headers(html)).toEqual(['name', 'role', 'active']);
    expect(html).toContain('Столбцы (3/7)');
    expect(html).toContain('250 сотрудников');
    expect(html).toContain('aria-label="Сотрудники"');
  });

  it('выбор пользователя: скрытые, порядок, ширина и плотность', () => {
    const settings: GridViewSettings = {
      shown: ['login', 'name'],
      hidden: ['role', 'active', 'balance', 'by', 'at'],
      order: ['login', 'name'],
      widths: { name: 320 },
      density: 'compact',
    };
    const html = grid({ settings });
    expect(headers(html)).toEqual(['login', 'name']);
    expect(html).toContain('<col style="width:100px"/><col style="width:320px"/>');
    expect(html).toContain('style="width:420px"');
    expect(html).toContain('data-density="compact"');
    expect(html).toContain('h-[31px]');
    expect(html).toContain('font-mono');
  });

  it('ширина «По центру»: предел 1180 px, который снимает «На всю ширину» оболочки (прототип v85)', () => {
    const root = (html: string) => /<div data-grid="[^"]*"[^>]*class="([^"]*)"/.exec(html)![1]!;
    const centered = root(grid({ settings: { width: 'center' } }));
    expect(centered).toContain('mx-auto');
    expect(centered).toContain('max-w-[1180px]');
    // `.app.wide .grid[data-width=center]{max-width:none}` прототипа: признак `data-wide` стоит на каркасе.
    expect(centered).toContain('group-data-[wide=true]/app:max-w-none');
    const full = root(grid());
    expect(full).not.toContain('max-w-[1180px]');
    expect(full).not.toContain('max-w-none');
  });

  it('сортировка: стрелка у столбца и aria-sort', () => {
    const html = grid({ settings: { sort: { key: 'name', dir: 'asc' } } });
    expect(html).toMatch(/data-column="name"[^>]*aria-sort="ascending"/);
    expect(html).toMatch(/data-column="role"[^>]*aria-sort="none"/);
    expect(html).toContain('title="Сортировать: ФИО"');
  });

  it('в ответе только текущая страница; внизу — «Показано», «На странице» и страницы', () => {
    const html = grid({ data: { items: people(25), total: 250, page: 2, totals: {} } });
    expect(html.match(/<tr data-id=/g)).toHaveLength(25);
    expect(html).toContain('26–50 из 250');
    expect(html).toContain('2 / 10');
    expect(html).toContain('<option value="all">Все записи</option>');
  });

  it('действия записи — столбец «⋯»; без открытия строка не выглядит нажимаемой', () => {
    const withActions = grid({
      actions: () => [{ id: 'reset', label: 'Сбросить пароль', run: () => {} }],
      onOpen: () => {},
    });
    expect(withActions).toContain('aria-label="Действия"');
    expect(withActions).toContain('data-row-menu');
    expect(withActions).toContain('cursor-pointer');
    const plain = grid();
    expect(plain).not.toContain('data-row-menu');
    expect(plain).not.toMatch(/<tr data-id="p1" tabindex="0"[^>]*cursor-pointer/);
  });

  it('свои атрибуты ячейки (таблица ввода как в Excel): классы, подсказка и data-атрибуты', () => {
    const columns = COLUMNS.map((c) =>
      c.key === 'role'
        ? {
            ...c,
            td: (p: Person) => ({
              className: 'bg-pane-alt!',
              title: `Роль: ${p.role}`,
              'data-kx': p.id,
              'data-kno': p.active ? undefined : '',
            }),
          }
        : c,
    );
    const html = grid({ columns });
    expect(html).toMatch(/<td title="Роль: [^"]+" class="[^"]*bg-pane-alt![^"]*" data-kx="p1">/);
    expect(html).toMatch(/data-kx="p2" data-kno=""/);
  });

  it('итоги по фильтру — закреплённая строка внизу из ответа сервера', () => {
    const html = grid({
      settings: { shown: ['name', 'balance'] },
      data: { items: people(3), total: 3, page: 1, totals: { balance: 300 } },
    });
    expect(html).toContain('<tfoot>');
    expect(html).toContain('Итого по фильтру · 3');
    expect(html).toContain('300 сом');
  });

  it('приглушённая строка (заблокированный сотрудник) — не бледнее второстепенного текста', () => {
    const html = grid({ rowTone: (p) => (p.active ? undefined : 'muted') });
    expect(html).toMatch(/data-id="p2"[^>]*\[&amp;&gt;td\]:text-muted/);
    expect(html).not.toMatch(/data-id="p1"[^>]*\[&amp;&gt;td\]:text-muted/);
    expect(html).not.toContain('[&amp;&gt;td]:text-faint');
  });

  it('цветная полоска слева (вид срока задачи): поверх полоски просрочки, фон просрочки остаётся', () => {
    const html = grid({
      rowTone: (p) => (p.active ? undefined : 'overdue'),
      rowStripe: (p) => (p.active ? 'info' : 'violet'),
    });
    expect(html).toMatch(/data-id="p1"[^>]*var\(--bu-blue\)/);
    expect(html).toMatch(/data-id="p2"[^>]*bg-danger-bg[^>]*var\(--bu-purple\)/);
    expect(html).not.toMatch(/data-id="p2"[^>]*var\(--bu-red\)/);
  });

  it('служебные столбцы «Создал», «Изменил», «Создано», «Изменено» список добавляет сам', () => {
    const own = COLUMNS.filter((c) => !c.audit);
    const html = grid({
      columns: own,
      audit: {
        createdBy: (p) => p.by,
        updatedBy: () => '',
        createdAt: (p) => p.at,
        updatedAt: () => '',
      },
      settings: { shown: ['name', 'createdBy', 'createdAt'] },
    });
    expect(headers(html)).toEqual(['name', 'role', 'active', 'createdBy', 'createdAt']);
    expect(html).toContain('Столбцы (5/9)');
    expect(html).toContain('title="Кутман О."');
    const cards = grid({
      columns: own,
      audit: {
        createdBy: (p) => p.by,
        updatedBy: () => '',
        createdAt: (p) => p.at,
        updatedAt: () => '',
      },
      settings: { view: 'cards', shown: ['createdBy', 'createdAt'] },
    });
    expect(cards).toContain('Создал: Кутман О., 12.03.2026 10:15');
  });
});

describe('выбор строк галочками и массовые действия (ТЗ «Действия над записью», прототип cfg.bulk)', () => {
  const bulk = [{ id: 'confirm', label: 'Подтвердить', run: vi.fn() }];
  const selection = (ids: string[], over: Partial<GridRowSelection<Person>> = {}) => ({
    has: (p: Person) => ids.includes(p.id),
    toggle: vi.fn(),
    allOnPage: false,
    togglePage: vi.fn(),
    ...over,
  });
  const table = (sel: GridRowSelection<Person>, rows = people(3)) =>
    renderToStaticMarkup(
      <GridTable
        columns={COLUMNS.slice(0, 2)}
        allKeys={COLUMNS.map((c) => c.key)}
        rows={rows}
        rowKey={(p) => p.id}
        settings={{}}
        onSettingsChange={() => {}}
        sort={null}
        onSort={() => {}}
        totals={{}}
        total={rows.length}
        hasActions={false}
        clickable={false}
        events={rowEvents({ timer: undefined, start: null, pressed: false }, {})}
        selection={sel}
        label="Сотрудники"
        labels={LABELS}
      />,
    );

  it('без массовых действий галочек нет', () => {
    expect(grid()).not.toContain('Выбрать строку');
  });

  it('с действиями — столбец галочек и «Выбрать все на странице»; пока ничего не выбрано — число записей', () => {
    const html = grid({ bulk });
    expect(html.match(/aria-label="Выбрать строку"/g)).toHaveLength(25);
    expect(html).toContain('aria-label="Выбрать все на странице"');
    expect(html).toContain('<col style="width:38px"/>');
    expect(html).toContain('250 сотрудников');
    expect(html).not.toContain('data-grid-bulk');
  });

  it('отмеченная строка подсвечена; все отмечены — галочка в заголовке', () => {
    const html = table(selection(['p2']));
    expect(html).toMatch(/data-id="p2"[^>]*\[&amp;&gt;td\]:bg-sel/);
    expect(html).not.toMatch(/data-id="p1"[^>]*\[&amp;&gt;td\]:bg-sel/);
    const boxes = html.match(/<input type="checkbox"[^>]*>/g)!;
    expect(boxes.filter((b) => b.includes('checked=""'))).toHaveLength(1);
    const all = table(selection(['p1', 'p2', 'p3'], { allOnPage: true }));
    expect(all).toMatch(
      /<input type="checkbox" aria-label="Выбрать все на странице"[^>]*checked=""/,
    );
  });

  it('галочка строки и «Выбрать все на странице» передают выбор', () => {
    const sel = selection([]);
    const html = table(sel);
    expect(html).toContain('aria-label="Выбрать строку"');
    const tree = GridCards<Person>({
      columns: COLUMNS.slice(0, 3),
      rows: people(2),
      rowKey: (p) => p.id,
      clickable: false,
      events: rowEvents({ timer: undefined, start: null, pressed: false }, {}),
      selection: sel,
      totals: {},
      total: 2,
      labels: LABELS,
    });
    const [box] = find(tree, 'input');
    expect(box!.props['aria-label']).toBe('Выбрать');
    box!.props.onChange!({ target: { value: '', checked: true } });
    expect(sel.toggle).toHaveBeenCalledWith(people(2)[0], true);
  });

  it('выбор по ключу записи: отметить, снять, страница целиком', () => {
    const key = (p: Person) => p.id;
    const [a, b, c] = people(3);
    let picked = pickRows(new Map(), [a!], true, key);
    picked = pickRows(picked, [b!, c!], true, key);
    expect([...picked.keys()]).toEqual(['p1', 'p2', 'p3']);
    picked = pickRows(picked, [b!], false, key);
    expect([...picked.values()]).toEqual([a, c]);
    expect(pickRows(picked, [a!, b!, c!], false, key).size).toBe(0);
  });

  it('действие с listOrder получает выбранные в порядке списка, выбранные на других страницах — после (прототип `cpFillDlg`, `ord`); остальные — в порядке отметок (`grid.js`)', () => {
    const key = (p: Person) => p.id;
    const [a, b, c, d] = people(4);
    // Отмечали c, другую страницу (d), потом a; на экране — a, b, c.
    const picked = pickRows(
      pickRows(pickRows(new Map(), [c!], true, key), [d!], true, key),
      [a!],
      true,
      key,
    );
    expect(pickedInListOrder(picked, [a!, b!, c!], key)).toEqual([a, c, d]);
    expect(pickedInListOrder(picked, [], key)).toEqual([c, d, a]);
    // Порядок списка — только у действия с `listOrder` («Заполнить по списку»); остальные — в порядке отметок.
    expect(bulkRows({ listOrder: true }, picked, [a!, b!, c!], key)).toEqual([a, c, d]);
    expect(bulkRows({}, picked, [a!, b!, c!], key)).toEqual([c, d, a]);
  });

  it('панель «Выбрано: N»: действие получает отмеченные строки, «Снять выбор»', () => {
    const run = vi.fn();
    const clear = vi.fn();
    const action = {
      id: 'block',
      label: 'Заблокировать',
      icon: 'lock' as const,
      danger: true,
      run,
    };
    const bar = { count: 2, actions: [bulk[0]!, action], onRun: vi.fn(), onClear: clear };
    const html = renderToStaticMarkup(<GridBulkBar selection={bar} labels={LABELS} />);
    expect(html).toContain('<b>Выбрано: 2</b>');
    expect(html).toContain('role="toolbar"');
    expect(html).toMatch(/<button[^>]*bg-danger-btn[^>]*>.*Заблокировать/);
    const buttons = find(GridBulkBar({ selection: bar, labels: LABELS }), 'button');
    expect(buttons.map((x) => x.props['aria-label'])).toEqual([
      undefined,
      undefined,
      'Снять выбор',
    ]);
    buttons[1]!.props.onClick!();
    expect(bar.onRun).toHaveBeenCalledWith(action);
    buttons[2]!.props.onClick!();
    expect(clear).toHaveBeenCalledOnce();
  });
});

describe('UnifiedDataGrid: состояния', () => {
  it('загрузка — заготовка строк, без страниц', () => {
    const html = grid({ data: undefined });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('animate-shimmer');
    expect(html).not.toContain('Показано');
  });

  it('ошибка — «Не удалось загрузить список» и «Повторить»', () => {
    const html = grid({ error: true, onRetry: () => {} });
    expect(html).toContain('Не удалось загрузить список');
    expect(html).toContain('Повторить');
    expect(html).not.toContain('250 сотрудников');
  });

  it('ошибка — «Сообщить об ошибке», только когда оболочка его даёт (блок 2, пункт 2)', () => {
    expect(grid({ error: true })).not.toContain('data-grid-report');
    const report = vi.fn();
    const withReport = renderToStaticMarkup(
      <GridErrorReportContext value={{ label: 'Сообщить об ошибке', report }}>
        <DataGrid
          {...({
            columns: COLUMNS,
            defaultVisible: DEFAULT_VISIBLE,
            defaultSort: BY_CREATED,
            settings: {},
            onSettingsChange: () => {},
            onResetView: () => {},
            data: undefined,
            onPageChange: () => {},
            empty: <p>пусто</p>,
            rowKey: (p: Person) => p.id,
            label: 'Сотрудники',
            labels: LABELS,
            error: true,
          } as DataGridProps<Person>)}
        />
      </GridErrorReportContext>,
    );
    expect(withReport).toContain('data-grid-report');
    expect(withReport).toContain('Сообщить об ошибке');
  });

  it('ошибка с причиной от сервера — причина вместо «проверьте подключение»', () => {
    const html = grid({ error: true, errorText: 'Запрос выполнялся слишком долго.' });
    expect(html).toContain('Не удалось загрузить список');
    expect(html).toContain('Запрос выполнялся слишком долго.');
    expect(html).not.toContain('Проверьте подключение');
  });

  it('пустой список — пустое состояние экрана', () => {
    const html = grid({ data: { items: [], total: 0, page: 1, totals: {} } });
    expect(html).toContain('<p>пусто</p>');
    expect(html).not.toContain('<table');
    expect(html).not.toContain('Показано');
    // Н-108: рамка пустого состояния растягивается вместе с блоком «до низа» (прототип `gridFill`).
    expect(html).toMatch(/data-grid-state=""[^>]*\[&amp;&gt;\*\]:flex-1/);
  });
});

describe('UnifiedDataGrid: карточки', () => {
  it('заголовок, пары «подпись — значение», строка «Создал»', () => {
    const html = grid({
      settings: { view: 'cards', shown: ['name', 'role', 'by', 'at'] },
      titleKey: 'name',
      data: { items: people(2), total: 2, page: 1, totals: {} },
    });
    expect(html).toContain('data-grid-cards');
    expect(html).not.toContain('<table');
    expect(html).toContain('<dt class="min-w-0 leading-[1.3] text-faint">Роль</dt>');
    expect(html).not.toContain('<dt class="min-w-0 leading-[1.3] text-faint">ФИО</dt>');
    // Доработки 05.12.2026, П10 (прототип v195): карточка не уже 440 px, подпись — не шире 55 %.
    expect(html).toContain('grid-cols-[repeat(auto-fill,minmax(min(100%,440px),1fr))]');
    expect(html).toContain('grid-cols-[fit-content(55%)_minmax(0,1fr)]');
    expect(html).toContain('Создал: Кутман О., 12.03.2026 10:15');
    expect(html).toContain('data-view="cards"');
  });

  it('пустое значение — «—», а у столбца с emptyCell — его разметка (прототип: html столбца в карточке)', () => {
    const login = (emptyCell?: boolean): GridColumn<Person> => ({
      key: 'login',
      label: 'Логин',
      type: 'text',
      text: () => '',
      cell: () => <span data-no-login>не задан</span>,
      ...(emptyCell ? { emptyCell } : {}),
    });
    const cards = (emptyCell?: boolean) =>
      grid({
        columns: [COLUMNS[0]!, login(emptyCell)],
        settings: { view: 'cards', shown: ['name', 'login'] },
        titleKey: 'name',
        data: { items: people(1), total: 1, page: 1, totals: {} },
      });
    expect(cards()).toContain('<span class="text-faint">—</span>');
    expect(cards()).not.toContain('data-no-login');
    expect(cards(true)).toContain('<span data-no-login="true">не задан</span>');
    expect(cards(true)).not.toContain('<span class="text-faint">—</span>');
  });

  it('суммы, которые читаются вместе, — одной строкой «К уплате · Получено · Оплачено» (прототип cline)', () => {
    const money = (
      key: string,
      label: string,
      value: (p: Person) => string,
    ): GridColumn<Person> => ({
      key,
      label,
      type: 'money',
      text: value,
      tileLine: {},
    });
    const html = grid({
      columns: [
        COLUMNS[0]!,
        money('due', 'К уплате', () => '5 000'),
        COLUMNS[2]!,
        money('got', 'Получено', () => ''),
        money('paid', 'Оплачено', () => '3 000'),
        ...COLUMNS.slice(3),
      ],
      settings: { view: 'cards', shown: ['name', 'due', 'role', 'got', 'paid'] },
      titleKey: 'name',
      data: { items: people(1), total: 1, page: 1, totals: {} },
    });
    // Текст строки без разметки: содержимое между «>» и «<» (вырезание тегов заменой неполно — CodeQL).
    const line = [...html.match(/<dd data-tile-line[^>]*>(.*?)<\/dd>/)![1]!.matchAll(/>([^<>]+)</g)]
      .map((m) => m[1])
      .join('');
    // Пустая сумма не показывается; строка стоит на месте первой суммы — выше роли.
    expect(line).toBe('К уплате 5 000·Оплачено 3 000');
    expect(html.indexOf('data-tile-line')).toBeLessThan(html.indexOf('>Роль</dt>'));
    expect(html).not.toContain('<dt class="min-w-0 leading-[1.3] text-faint">К уплате</dt>');
  });

  it('(прототип v141 `clineHtml`) у первой суммы строки значение не больше нуля — строки сумм на плитке нет', () => {
    const due = (amount: number | null): GridColumn<Person> => ({
      key: 'due',
      label: 'К уплате',
      type: 'money',
      text: () => (amount === null ? '' : String(amount)),
      tileLine: { amount: () => amount },
    });
    const paid: GridColumn<Person> = {
      key: 'paid',
      label: 'Оплачено',
      type: 'money',
      text: () => '0',
      tileLine: {},
    };
    const cards = (amount: number | null) =>
      grid({
        columns: [COLUMNS[0]!, due(amount), paid, ...COLUMNS.slice(2)],
        settings: { view: 'cards', shown: ['name', 'due', 'paid', 'role'] },
        titleKey: 'name',
        data: { items: people(1), total: 1, page: 1, totals: {} },
      });
    expect(cards(5000)).toContain('data-tile-line');
    expect(cards(0)).not.toContain('data-tile-line');
    expect(cards(null)).not.toContain('data-tile-line');
  });

  it('(прототип v141 `mcard`) короткая карточка телефона: под заголовком — строка главного, справа — статус без точек шкалы, ниже — только остальные столбцы', () => {
    const short = vi.fn((p: Person, visible: ReadonlySet<string>) => ({
      keys: ['role', 'active'],
      sub: visible.has('role') ? p.role : '',
      right: <span data-status-dots="">●●</span>,
    }));
    const cards = (over: Partial<Parameters<typeof GridCards<Person>>[0]> = {}) =>
      renderToStaticMarkup(
        <>
          {GridCards<Person>({
            columns: COLUMNS.slice(0, 4),
            titleKey: 'name',
            rows: people(1),
            rowKey: (p) => p.id,
            clickable: true,
            events: rowEvents({ timer: undefined, start: null, pressed: false }, {}),
            totals: {},
            total: 1,
            labels: LABELS,
            short,
            ...over,
          })}
        </>,
      );
    const html = cards();
    expect(short.mock.calls[0]![1]).toEqual(new Set(['name', 'login', 'role', 'active']));
    expect(html).toContain('data-card-short=""');
    expect(html).toMatch(/data-card-sub="true"[^>]*>Бухгалтер</);
    expect(html).toMatch(
      /data-card-right="true" class="[^"]*\[&amp;_\[data-status-dots\]\]:hidden/,
    );
    // «Роль» и «Статус» уже показаны: в парах остаётся только «Логин».
    expect(html.match(/<dt /g)).toHaveLength(1);
    expect(html).toContain('<dt class="min-w-0 leading-[1.3] text-faint">Логин</dt>');
    // Все столбцы показаны в строке и справа — блока пар нет вовсе.
    expect(cards({ columns: [COLUMNS[0]!, COLUMNS[2]!, COLUMNS[3]!] })).not.toContain('<dl');
    // Без `short` карточка обычная: все столбцы парами.
    const plain = cards({ short: undefined });
    expect(plain).not.toContain('data-card-short');
    expect(plain.match(/<dt /g)).toHaveLength(3);
  });

  it('«⋯» только у записей с действиями — в карточках и в таблице', () => {
    const actions = (p: Person) =>
      p.id === 'p1' ? [] : [{ id: 'reset', label: 'Сбросить пароль', run: () => {} }];
    const data = { items: people(3), total: 3, page: 1, totals: {} };
    for (const view of ['cards', 'table'] as const) {
      const html = grid({ settings: { view }, data, actions });
      expect(html.match(/data-row-menu/g)).toHaveLength(2);
      const owner = html.slice(html.indexOf('data-id="p1"'), html.indexOf('data-id="p2"'));
      expect(owner).not.toContain('data-row-menu');
    }
    // На телефоне область касания «⋯» больше самой кнопки (ТЗ: не меньше 44 px; `TOUCH_AREA`).
    const menu = grid({ data, actions }).match(/<button[^>]*data-row-menu[^>]*>/)![0];
    expect(menu).toContain('max-md:before:h-[max(100%,44px)] max-md:before:w-[max(100%,44px)]');
  });

  it('закреплённый вид — без переключателя «Таблица / Карточки»', () => {
    const html = grid({ fixedView: 'table', settings: { view: 'cards' } });
    expect(html).toContain('data-view="table"');
    expect(html).not.toContain('aria-label="Вид списка"');
  });
});

describe('UnifiedDataGrid: доска (прототип v84, ui/grid.js kanbanHtml)', () => {
  const KANBAN = {
    by: ['active', 'role'],
    def: 'active',
    order: { active: ['yes', 'no'] },
    show: { active: [{ key: 'new', label: 'Новый' }] },
  };
  const board = (over: Partial<DataGridProps<Person>> = {}) =>
    grid({
      kanban: KANBAN,
      titleKey: 'name',
      settings: { view: 'kanban', shown: ['name', 'role', 'active', 'balance'] },
      data: {
        items: people(3),
        total: 12,
        page: 1,
        totals: {},
        groups: [
          { key: 'no', label: 'Заблокирован', count: 5, aggs: { balance: 500 } },
          { key: 'yes', label: 'Активен', count: 7, aggs: { balance: 700 } },
        ],
        rowGroups: [['yes'], ['no'], ['yes']],
      },
      ...over,
    });

  it('столбцы — значения столбца списка по порядку доски: число записей, сумма, карточки; пустой — «Нет записей»', () => {
    const html = board();
    expect(html).toContain('data-grid-board');
    expect(html).not.toContain('<table');
    const columns = [...html.matchAll(/data-board-column="(\w+)" aria-label="([^"]+)"/g)].map(
      (m) => `${m[1]}|${m[2]}`,
    );
    expect(columns).toEqual(['yes|Активен: 7', 'no|Заблокирован: 5', 'new|Новый: 0']);
    expect(html).toMatch(/data-board-count="[^"]*"[^>]*>7</);
    expect(html).toMatch(/data-board-sum="[^"]*"[^>]*>700 сом</);
    expect(html).toContain('Нет записей');
    // Карточка: заголовок и видимые поля, кроме столбца доски.
    expect([...html.matchAll(/data-board-card/g)]).toHaveLength(3);
    expect(html).toContain('<dt class="text-faint">Роль</dt>');
    expect(html).not.toContain('<dt class="text-faint">Статус</dt>');
    // Заголовок карточки — столбец-заголовок, даже когда он скрыт (прототип `ac.find`).
    const hidden = board({ settings: { view: 'kanban', shown: ['role', 'active', 'balance'] } });
    expect(hidden).toContain(people(1)[0]!.name);
    // Прототип v139: строки «Столбцов: N · записей: M» внизу доски нет.
    expect(html).not.toContain('Столбцов:');
  });

  it('над доской — «Столбцы: …» вместо «Группировки» и «Поля» вместо «Столбцы»; три вида', () => {
    const html = board();
    expect(html).toContain('data-grid-board-by');
    expect(html).toContain('Столбцы: Статус');
    expect(html).not.toContain('data-grid-group-button');
    expect(html).toContain('Поля (4/7)');
    expect(html).toContain('data-view="kanban"');
    expect(board({ settings: { view: 'kanban', kb: 'role' } })).toContain('Столбцы: Роль');
  });

  it('без переноса карточки не перетаскиваются и подсказки нет; с переносом — перетаскиваются, у каждой — «⋯»', () => {
    const plain = board();
    expect(plain).not.toContain('draggable="true"');
    expect(plain).not.toContain('data-board-tip');
    const movable = board({ kanban: { ...KANBAN, drop: () => {} } });
    expect([...movable.matchAll(/draggable="true"/g)]).toHaveLength(3);
    // Прототип v139: внизу — «Как перенести» и «?» с пояснением.
    expect(movable).toMatch(/data-board-tip="true"[^>]*>Как перенести/);
    expect(movable).toContain('data-help-tip');
    expect([...movable.matchAll(/data-row-menu/g)]).toHaveLength(3);
  });

  it('сумма в шапке столбца: свой формат доски (`sum`); у столбца с записями без сумм — ноль, у пустого суммы нет', () => {
    const html = board({
      kanban: { ...KANBAN, sum: (value: number) => `≈${value / 100}` },
      data: {
        items: people(3),
        total: 12,
        page: 1,
        totals: {},
        groups: [
          { key: 'no', label: 'Заблокирован', count: 5, aggs: {} },
          { key: 'yes', label: 'Активен', count: 7, aggs: { balance: 700 } },
        ],
        rowGroups: [['yes'], ['no'], ['yes']],
      },
    });
    const sums = [...html.matchAll(/data-board-sum="[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1]);
    // «Активен» — 700, «Заблокирован» — без сумм, ноль; у пустого «Новый» суммы нет.
    expect(sums).toEqual(['≈7', '≈0']);
  });

  it('у списка без доски сохранённая «Доска» открывается таблицей, третьей кнопки вида нет', () => {
    const html = grid({ settings: { view: 'kanban' } });
    expect(html).toContain('<table');
    expect(html).not.toContain('data-view="kanban"');
  });

  it('пока группы не пришли — заготовка, без доски', () => {
    const html = board({ data: { items: people(3), total: 3, page: 1, totals: {} } });
    expect(html).not.toContain('data-grid-board=');
    expect(html).not.toContain('data-board-column');
  });
});

/** Нажать пункт меню (не черту). */
function press(item: ActionEntry | undefined) {
  if (!item || 'separator' in item) throw new Error('пункта меню нет');
  item.run();
}

/** Список на телефоне в виде «Таблица», без доски, группировки и выгрузки. */
const MENU: PhoneMenuArgs<Person> = {
  columns: COLUMNS,
  defaultVisible: DEFAULT_VISIBLE,
  settings: {},
  onSettingsChange: () => {},
  view: 'table',
  views: ['table', 'cards'],
  group: [],
  exporting: false,
  openFilter: () => {},
  open: () => {},
  labels: LABELS,
};

describe('панель над списком', () => {
  const toolbar = (over: Partial<Parameters<typeof GridToolbar<Person>>[0]> = {}) =>
    GridToolbar<Person>({
      columns: COLUMNS,
      defaultVisible: DEFAULT_VISIBLE,
      settings: {},
      onSettingsChange: () => {},
      onResetView: () => {},
      view: 'table',
      phone: false,
      total: 250,
      group: [],
      onGroupChange: () => {},
      labels: LABELS,
      ...over,
    });

  it('ПК: «Таблица» и «Карточки» подписаны, выбор запоминается в настройках', () => {
    const change = vi.fn();
    const seg = find(toolbar({ onSettingsChange: change }), 'button');
    expect(seg.map((b) => b.props['aria-pressed'])).toEqual([true, false]);
    seg[1]!.props.onClick!();
    expect(change).toHaveBeenCalledWith({ view: 'cards' });
  });

  it('выбраны строки — вместо числа записей панель «Выбрано: N»', () => {
    const html = renderToStaticMarkup(
      toolbar({
        selection: { count: 3, actions: [], onRun: () => {}, onClear: () => {} },
      }),
    );
    expect(html).toContain('Выбрано: 3');
    expect(html).not.toContain('250 сотрудников');
  });

  it('доска: кнопки «Плотность и ширина» нет; на телефоне под «⋯» — «Столбцы доски» и «Поля карточки», без «Плотности»', () => {
    const board = {
      key: 'role',
      options: [
        { key: 'active', label: 'Статус' },
        { key: 'role', label: 'Роль' },
      ],
    };
    const pc = renderToStaticMarkup(toolbar({ view: 'kanban', board }));
    expect(pc).toContain('Столбцы: Роль');
    expect(pc).toContain('Поля (3/7)');
    expect(pc).not.toContain('data-grid-options-button');
    expect(renderToStaticMarkup(toolbar())).toContain('data-grid-options-button');
    const phone = renderToStaticMarkup(toolbar({ phone: true, view: 'kanban', board }));
    expect(phone).not.toContain('data-grid-options-button');
    const more = phoneMenus({
      ...MENU,
      view: 'kanban',
      views: ['table', 'cards', 'kanban'],
      board,
    });
    expect(more.more.map((i) => i.id)).toEqual([
      'view-table',
      'view-cards',
      'view-kanban',
      'more-sep',
      'board',
      'columns',
    ]);
    expect(more.more.find((i) => i.id === 'board')).toMatchObject({
      label: 'Столбцы доски',
      sub: 'Роль',
    });
    expect(more.more.find((i) => i.id === 'columns')).toMatchObject({
      label: 'Поля карточки',
      sub: '3 из 7',
    });
  });

  it('(прототип v139) телефон: на виду «Фильтр» с числом, «Сортировка» и «⋯»; кнопок вида, «Столбцы» и «Настройки вида» нет', () => {
    const html = renderToStaticMarkup(
      toolbar({
        phone: true,
        view: 'cards',
        phoneTools: {
          filters: { active: { role: 'Бухгалтер' }, onOpen: () => {}, onReset: () => {} },
          sort: { key: 'name', dir: 'desc' },
          onSort: () => {},
        },
      }),
    );
    expect(html).toContain('data-grid-tools="phone"');
    expect(html).toMatch(/aria-label="Фильтр: 1"[^>]*data-grid-phone="filter"/);
    expect(html).toMatch(/aria-hidden="true"[^>]*>1<\/span>/);
    expect(html).toMatch(/aria-label="Сортировка"[^>]*data-grid-phone="sort"/);
    expect(html).toMatch(
      /aria-label="Ещё: вид, группировка, поля, Excel"[^>]*data-grid-phone="more"/,
    );
    expect(html).not.toContain('Вид списка');
    expect(html).not.toContain('data-grid-columns-button');
    expect(html).not.toContain('data-grid-options-button');
    // Список без фильтров и своей сортировки (нет `phoneTools`) — только «⋯».
    const bare = renderToStaticMarkup(toolbar({ phone: true, view: 'cards' }));
    expect(bare).not.toContain('data-grid-phone="filter"');
    expect(bare).not.toContain('data-grid-phone="sort"');
    expect(bare).toContain('data-grid-phone="more"');
  });

  it('(прототип v139 `mfilt`) меню «Фильтр»: видимые столбцы, у стоящего фильтра — значение; «Сбросить фильтры» — когда фильтр есть', () => {
    const openFilter = vi.fn();
    const onReset = vi.fn();
    const tools = (active: Record<string, string>) => ({
      filters: { active, onOpen: () => {}, onReset },
      sort: null,
      onSort: () => {},
    });
    const none = phoneMenus({ ...MENU, tools: tools({}), openFilter });
    expect(none.filterCount).toBe(0);
    expect(none.filter.map((i) => i.id)).toEqual(DEFAULT_VISIBLE);
    press(none.filter[0]);
    expect(openFilter).toHaveBeenCalledWith(DEFAULT_VISIBLE[0]);
    const one = phoneMenus({ ...MENU, tools: tools({ role: 'Бухгалтер' }), openFilter });
    expect(one.filterCount).toBe(1);
    expect(one.filter.find((i) => i.id === 'role')).toMatchObject({ on: true, sub: 'Бухгалтер' });
    expect(one.filter.at(-1)).toMatchObject({ id: 'filter-reset', label: 'Сбросить фильтры' });
    press(one.filter.at(-1));
    expect(onReset).toHaveBeenCalled();
  });

  it('(прототип v139 `msort`) меню «Сортировка»: тот же столбец — в обратную сторону, другой — по возрастанию; «Без сортировки»', () => {
    expect(phoneSort(null, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(phoneSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' });
    expect(phoneSort({ key: 'name', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(phoneSort({ key: 'name', dir: 'desc' }, 'role')).toEqual({ key: 'role', dir: 'asc' });
    const onSort = vi.fn();
    const menu = phoneMenus({
      ...MENU,
      tools: { sort: { key: 'name', dir: 'desc' }, onSort },
    });
    expect(menu.sort.find((i) => i.id === 'name')).toMatchObject({
      on: true,
      sub: 'по убыванию',
      icon: 'dn',
    });
    press(menu.sort.find((i) => i.id === 'name'));
    expect(onSort).toHaveBeenLastCalledWith({ key: 'name', dir: 'asc' });
    expect(menu.sort.at(-1)).toMatchObject({ id: 'sort-none', label: 'Без сортировки' });
    press(menu.sort.at(-1));
    expect(onSort).toHaveBeenLastCalledWith(null);
    // Сортировки нет — нет и «Без сортировки».
    const plain = phoneMenus({ ...MENU, tools: { sort: null, onSort } });
    expect(plain.sort.map((i) => i.id)).not.toContain('sort-none');
  });

  it('(прототип v139 `mmore`) меню «⋯»: вид (запоминается отдельно от ПК), группировка, столбцы, плотность, «Выбрать несколько», «В Excel»', () => {
    const change = vi.fn();
    const open = vi.fn();
    const onToggle = vi.fn();
    const onExport = vi.fn();
    const menu = phoneMenus({
      ...MENU,
      view: 'cards',
      onSettingsChange: change,
      group: ['role', 'active'],
      fold: { shut: false, onToggle: () => {} },
      onExport,
      tools: { sort: null, onSort: () => {}, select: { on: true, onToggle } },
      open,
    });
    expect(menu.more.map((i) => i.id)).toEqual([
      'view-table',
      'view-cards',
      'more-sep',
      'group',
      'fold',
      'columns',
      'options',
      'select',
      'excel',
    ]);
    expect(menu.more.find((i) => i.id === 'view-cards')).toMatchObject({ on: true });
    press(menu.more.find((i) => i.id === 'view-table'));
    expect(change).toHaveBeenCalledWith({ phoneView: 'table' });
    expect(menu.more.find((i) => i.id === 'group')).toMatchObject({
      label: 'Группировка',
      sub: 'Роль → Статус',
    });
    expect(menu.more.find((i) => i.id === 'fold')).toMatchObject({ label: 'Свернуть все' });
    // В виде «Карточки» столбцы — это поля карточки.
    expect(menu.more.find((i) => i.id === 'columns')).toMatchObject({
      label: 'Поля карточки',
      sub: '3 из 7',
    });
    for (const id of ['group', 'columns', 'options'] as const) {
      press(menu.more.find((i) => i.id === id));
      expect(open).toHaveBeenLastCalledWith(id);
    }
    expect(menu.more.find((i) => i.id === 'select')).toMatchObject({
      label: 'Выбрать несколько',
      on: true,
    });
    press(menu.more.find((i) => i.id === 'select'));
    expect(onToggle).toHaveBeenCalled();
    press(menu.more.find((i) => i.id === 'excel'));
    expect(onExport).toHaveBeenCalled();
    // Вид закреплён модулем, массовых действий и выгрузки нет — остаются группировка, столбцы и плотность.
    const fixed = phoneMenus({ ...MENU, views: [] });
    expect(fixed.more.map((i) => i.id)).toEqual(['group', 'columns', 'options']);
    expect(fixed.more.find((i) => i.id === 'columns')).toMatchObject({ label: 'Столбцы' });
  });
});

describe('меню «Столбцы» (прототип colsPop)', () => {
  const panel = (settings: GridViewSettings, onSettingsChange = vi.fn()) =>
    renderToStaticMarkup(
      <ColumnsPanel
        columns={COLUMNS}
        defaultVisible={DEFAULT_VISIBLE}
        settings={settings}
        onSettingsChange={onSettingsChange}
        labels={LABELS}
      />,
    );

  it('все столбцы по порядку с галочками; служебные помечены «системный»', () => {
    const html = panel({});
    expect([...html.matchAll(/data-column="(\w+)"/g)].map((m) => m[1])).toEqual([
      'name',
      'login',
      'role',
      'active',
      'balance',
      'by',
      'at',
    ]);
    expect(html.match(/<input type="checkbox"[^>]*checked=""/g)).toHaveLength(3);
    expect(html.match(/>системный</g)).toHaveLength(2);
    expect(html).toContain('disabled="" aria-label="Выше: ФИО"');
  });

  it('последний видимый столбец скрыть нельзя', () => {
    const html = panel({ hidden: ['role', 'active'] });
    const boxes = html.match(/<input type="checkbox"[^>]*>/g)!;
    expect(boxes.filter((b) => b.includes('checked=""'))).toHaveLength(1);
    expect(boxes.filter((b) => b.includes('disabled=""'))).toEqual(
      boxes.filter((b) => b.includes('checked=""')),
    );
  });
});
describe('доработки 20.12.2026, П3–П4: «В ряд» и мини-кнопки меню «Столбцы»', () => {
  const panel = (settings: GridViewSettings, title?: string) =>
    renderToStaticMarkup(
      <ColumnsPanel
        columns={COLUMNS}
        defaultVisible={DEFAULT_VISIBLE}
        settings={settings}
        onSettingsChange={vi.fn()}
        title={title}
        labels={LABELS}
      />,
    );

  it('мини-кнопки «Выделить все», «Убрать все», «По умолчанию» над списком; у карточек — «Поля карточки»', () => {
    const html = panel({});
    expect(
      [...html.matchAll(/data-columns-quick-btn="(\w+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]),
    ).toEqual([
      ['all', 'Выделить все'],
      ['none', 'Убрать все'],
      ['default', 'По умолчанию'],
    ]);
    expect(html).toContain('title="Останется первый столбец"');
    expect(html.indexOf('data-columns-quick')).toBeLessThan(html.indexOf('data-columns-list'));
    expect(panel({}, 'Поля карточки')).toContain('>Поля карточки</h4>');
  });

  it('вид «Карточки» на ПК: кнопка «В ряд: авто», в настройках вида — «Карточек в ряд»; у таблицы и на телефоне — нет', () => {
    const toolbar = (over: Partial<Parameters<typeof GridToolbar<Person>>[0]>) =>
      renderToStaticMarkup(
        <GridToolbar
          columns={COLUMNS}
          defaultVisible={DEFAULT_VISIBLE}
          settings={{}}
          onSettingsChange={() => {}}
          onResetView={() => {}}
          view="cards"
          phone={false}
          total={2}
          group={[]}
          onGroupChange={() => {}}
          labels={LABELS}
          {...over}
        />,
      );
    expect(toolbar({})).toContain('В ряд: авто');
    expect(toolbar({ settings: { ccols: 3 } })).toContain('В ряд: 3');
    expect(toolbar({ settings: { ccols: 3 } })).toContain('data-grid-per-row="3"');
    expect(toolbar({ view: 'table' })).not.toContain('data-grid-per-row');
    expect(toolbar({ phone: true })).not.toContain('data-grid-per-row');
  });

  it('карточки по выбору: ровно N в ряд; без выбора — по ширине экрана', () => {
    const data = { items: people(3), total: 3, page: 1, totals: {} };
    expect(grid({ settings: { view: 'cards', ccols: 2 }, titleKey: 'name', data })).toContain(
      'grid-template-columns:repeat(2,minmax(0,1fr))',
    );
    expect(grid({ settings: { view: 'cards' }, titleKey: 'name', data })).not.toContain(
      'grid-template-columns:repeat(',
    );
  });
});

describe('низ списка', () => {
  it('«Назад» и «Вперёд» листают, «На странице» меняет размер', () => {
    const go = vi.fn();
    const size = vi.fn();
    const tree = GridFooter({
      page: 1,
      total: 250,
      size: 25,
      onPageChange: go,
      onSizeChange: size,
      labels: LABELS,
    });
    const [prev, next] = find(tree, 'button');
    expect(prev!.props.disabled).toBe(true);
    expect(next!.props.disabled).toBe(false);
    next!.props.onClick!();
    expect(go).toHaveBeenCalledWith(2);
    const [select] = find(tree, 'select');
    select!.props.onChange!({ target: { value: 'all' } });
    select!.props.onChange!({ target: { value: '100' } });
    expect(size.mock.calls).toEqual([['all'], [100]]);
  });

  it('«Все записи» — одна страница', () => {
    const html = renderToStaticMarkup(
      <GridFooter
        page={1}
        total={250}
        size="all"
        onPageChange={() => {}}
        onSizeChange={() => {}}
        labels={LABELS}
      />,
    );
    expect(html).toContain('1–250 из 250');
    expect(html).toContain('1 / 1');
  });
});

describe('меню действий записи (прототип ui/popups.js, menu и openPop)', () => {
  it('опасное — красным, недоступное — с причиной, группы — через черту', () => {
    const run = vi.fn();
    const pick = vi.fn();
    const items = [
      { id: 'open', label: 'Открыть', icon: 'eye' as const, run },
      { id: 'sep', separator: true as const },
      { id: 'block', label: 'Заблокировать', icon: 'lock' as const, danger: true, run },
      {
        id: 'reset',
        label: 'Сбросить пароль',
        icon: 'key' as const,
        disabled: true,
        reason: 'Пароль владельца сбрасывает администратор платформы',
        run,
      },
    ];
    const html = renderToStaticMarkup(<ActionList items={items} onPick={pick} />);
    expect(html).toContain('role="separator"');
    expect(html).toMatch(/<button[^>]*text-danger[^>]*>.*Заблокировать/);
    expect(html).toContain('Пароль владельца сбрасывает администратор платформы');
    expect(html).toMatch(/<button type="button" role="menuitem" disabled=""/);
    const [open] = find(ActionList({ items, onPick: pick }), 'button');
    open!.props.onClick!();
    expect(pick).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
  });

  it('меню в точке нажатия и у кнопки — не ближе 8 px к краям окна', () => {
    const viewport = { w: 390, h: 844 };
    const size = { w: 220, h: 200 };
    expect(menuPosition({ x: 100, y: 100 }, size, viewport)).toEqual({ x: 100, y: 100 });
    expect(menuPosition({ x: 300, y: 800 }, size, viewport)).toEqual({ x: 162, y: 636 });
    const anchor = (r: Partial<DOMRect>) =>
      ({ getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, ...r }) }) as never;
    // Под кнопкой по левому краю; не помещается справа — по правому краю кнопки.
    expect(
      menuPosition(
        { anchor: anchor({ left: 20, right: 47, top: 50, bottom: 77 }) },
        size,
        viewport,
      ),
    ).toEqual({
      x: 20,
      y: 83,
    });
    expect(
      menuPosition(
        { anchor: anchor({ left: 340, right: 367, top: 50, bottom: 77 }) },
        size,
        viewport,
      ),
    ).toEqual({ x: 147, y: 83 });
    // Не помещается снизу — над кнопкой.
    expect(
      menuPosition(
        { anchor: anchor({ left: 20, right: 47, top: 760, bottom: 787 }) },
        size,
        viewport,
      ),
    ).toEqual({ x: 20, y: 554 });
  });
});

describe('поиск, фильтры и группировка (задача #15)', () => {
  const grouped = {
    items: [people(1)[0]!, { ...people(2)[1]!, balance: 125050 }],
    total: 2,
    page: 1,
    totals: {},
    groups: [
      {
        key: 'Бухгалтер',
        label: 'Бухгалтер',
        count: 2,
        aggs: { balance: 125150 },
        sub: [
          { key: 'true', label: 'Активен', count: 1, aggs: { balance: 100 } },
          { key: 'false', label: 'Заблокирован', count: 1, aggs: { balance: 125050 } },
        ],
      },
    ],
    rowGroups: [
      ['Бухгалтер', 'true'],
      ['Бухгалтер', 'false'],
    ],
  };
  const withBalance = { shown: ['name', 'role', 'active', 'balance'] };

  it('группы двух уровней: строки групп с числом записей и итогами, внизу «Групп · записей»', () => {
    const html = grid({ settings: { ...withBalance, group: ['role', 'active'] }, data: grouped });
    expect(html).toContain('data-group="›Бухгалтер" data-group-level="0"');
    expect(html).toContain('data-group="›Бухгалтер›true" data-group-level="1"');
    expect(html).toContain('data-group="›Бухгалтер›false" data-group-level="1"');
    // Название группы — на столбцы до первого числового, итог — под «Балансом».
    expect(html).toMatch(/<td colSpan="3"[^>]*><button type="button" aria-expanded="true"/);
    expect(html).toContain('title="Сумма: Баланс"');
    expect(html).toContain('1 251,50');
    expect(html).toContain('1 250,50');
    // Вложенная группа — с отступом.
    expect(html).toContain('padding-left:22px');
    expect(html.match(/data-id="/g)).toHaveLength(2);
    expect(html).toContain('Групп: 1 · записей: 2');
    // Одна кнопка над списком: группы раскрыты — «Свернуть все»; ссылок внизу списка нет (прототип v83).
    expect(html).toMatch(
      /<button type="button" title="Свернуть все группы" data-grid-fold="collapse"[^>]*>.*?Свернуть все<\/button>/,
    );
    expect(html).not.toContain('Развернуть все');
    expect(html.indexOf('data-grid-fold')).toBeLessThan(html.indexOf('data-grid-chips'));
    expect(html).not.toContain('data-grid-page');
    expect(html).toContain('<b class="font-[650]">Группировка:</b> Роль → Статус');
    expect(html).toContain('Группировка (2)');
  });

  it('«Свернуть все»: на телефоне — значок у чипа «Группировка»; без групп кнопки нет', () => {
    const fold = { shut: false, onToggle: () => {} };
    const chips = renderToStaticMarkup(
      <GridChips
        group={['Роль', 'Статус']}
        onUngroup={() => {}}
        fold={<GridFoldButton fold={fold} phone labels={LABELS} />}
        search={null}
        filters={[]}
        onRemove={() => {}}
        onResetAll={() => {}}
        labels={LABELS}
      />,
    );
    expect(chips).toMatch(
      /Роль → Статус.*?<button type="button" title="Свернуть все группы" aria-label="Свернуть все группы" data-grid-fold="collapse"[^>]*><svg[^>]*>.*?<\/svg><\/button><button[^>]*data-grid-reset/,
    );
    expect(grid({ settings: withBalance })).not.toContain('data-grid-fold');
    // Группировка выбрана, а список ещё грузится — групп нет, кнопки тоже.
    expect(
      grid({ settings: { ...withBalance, group: ['role'] }, data: undefined, loading: true }),
    ).not.toContain('data-grid-fold');
  });

  it('кнопка групп: все свёрнуты — «Развернуть все» со своим значком и подсказкой', () => {
    const toggle = vi.fn();
    const html = renderToStaticMarkup(
      <GridFoldButton fold={{ shut: true, onToggle: toggle }} phone={false} labels={LABELS} />,
    );
    expect(html).toContain('title="Развернуть все группы" data-grid-fold="expand"');
    expect(html).toContain('Развернуть все</button>');
    expect(html).not.toContain('aria-label');
    const button = GridFoldButton({
      fold: { shut: false, onToggle: toggle },
      phone: true,
      labels: LABELS,
    });
    (button.props as { onClick: () => void }).onClick();
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('«Не считать» у числового столбца — в строке группы пусто', () => {
    const html = grid({
      settings: { ...withBalance, group: ['role'], agg: { balance: 'none' } },
      data: { ...grouped, groups: [{ ...grouped.groups[0]!, sub: undefined }] },
    });
    expect(html).not.toContain('title="Сумма: Баланс"');
    expect(html).not.toContain('1 251,50');
  });

  it('карточки: группы — заголовками с числом записей и итогами', () => {
    const html = grid({
      settings: {
        ...withBalance,
        view: 'cards',
        group: ['role', 'active'],
        agg: { balance: 'max' },
      },
      data: grouped,
    });
    expect(html).toContain('data-grid-groups');
    expect(html).toMatch(/<div data-group="›Бухгалтер" data-group-level="0"/);
    expect(html).toContain('Баланс (максимум):');
    expect(html.match(/data-grid-cards/g)).toHaveLength(2);
  });

  it('фильтры: кнопка у заголовка, у столбца с фильтром — нажата; чипы и «Сбросить всё»', () => {
    const html = grid({
      settings: withBalance,
      filters: {
        name: { type: 'text', q: 'ива' },
        balance: { type: 'num', from: 10000 },
        gone: { type: 'text', q: 'x' },
      },
      onFiltersChange: () => {},
      search: 'Сотр',
    });
    expect(html).toMatch(
      /data-filter-button="name" aria-label="Фильтр: ФИО" title="Фильтр"[^>]*aria-pressed="true"/,
    );
    expect(html).toMatch(/data-filter-button="role"[^>]*aria-pressed="false"/);
    expect(html).toContain('<b class="font-[650]">ФИО:</b> «ива»');
    expect(html).toContain('<b class="font-[650]">Баланс:</b> от 100');
    expect(html).toContain('<b class="font-[650]">Поиск:</b> «Сотр»');
    expect(html).not.toContain('data-chip="gone"');
    expect(html).toContain('Сбросить всё');
  });

  it('без `onFiltersChange` кнопок фильтра нет; без поиска, фильтров и групп нет и чипов', () => {
    const html = grid();
    expect(html).not.toContain('data-filter-button');
    expect(html).not.toContain('data-grid-chips');
  });

  it('пусто под поиском или фильтром — «Ничего не найдено», без них — пустое состояние экрана', () => {
    const none = { items: [], total: 0, page: 1, totals: {} };
    const found = grid({ data: none, search: 'нет такого' });
    expect(found).toContain('Ничего не найдено');
    // Прототип v139: пояснения под «Ничего не найдено» нет.
    expect(found).not.toContain('не подходит ни одна запись');
    expect(found).toContain('Сбросить фильтры');
    expect(found).not.toContain('пусто');
    const filtered = grid({
      data: none,
      filters: { name: { type: 'text', q: 'я' } },
      onFiltersChange: () => {},
    });
    expect(filtered).toContain('Ничего не найдено');
    expect(grid({ data: none })).toContain('<p>пусто</p>');
  });

  it('чипы: крестик убирает свой фильтр, группировку или поиск; «Сбросить всё» — своей кнопкой', () => {
    const remove = vi.fn();
    const ungroup = vi.fn();
    const clear = vi.fn();
    const reset = vi.fn();
    const buttons = find(
      GridChips({
        group: ['Роль'],
        onUngroup: ungroup,
        search: 'ив',
        onClearSearch: clear,
        filters: [{ key: 'active', label: 'Статус', text: 'Активен' }],
        onRemove: remove,
        onResetAll: reset,
        labels: LABELS,
      }),
      'button',
    );
    expect(buttons.map((b) => b.props['aria-label'] ?? 'reset')).toEqual([
      'Убрать группировку',
      'Очистить поиск',
      'Убрать фильтр',
      'reset',
    ]);
    buttons.forEach((b) => b.props.onClick!());
    expect(ungroup).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith('active');
    expect(reset).toHaveBeenCalledOnce();
  });

  it('меню столбца по типу: текст — «Содержит…», число — «От» и «До», дата — «С даты» и «По дату»', () => {
    const panel = (key: string, filter?: Parameters<typeof FilterPanel<Person>>[0]['filter']) =>
      renderToStaticMarkup(
        <FilterPanel
          column={COLUMNS.find((c) => c.key === key)!}
          filter={filter}
          grouped={key === 'role'}
          onApply={() => {}}
          onToggleGroup={() => {}}
          labels={LABELS}
        />,
      );
    const text = panel('name', { type: 'text', q: 'ив' });
    expect(text).toContain('placeholder="Содержит…"');
    expect(text).toContain('value="ив"');
    expect(text).toContain('Группировать по этому столбцу');
    expect(text).toContain('Очистить');
    expect(text).toContain('Применить');
    const num = panel('balance', { type: 'num', from: 125050 });
    expect(num).toContain('placeholder="От"');
    expect(num).toContain('placeholder="До"');
    expect(num).toContain('value="1 250,50"');
    expect(num).toContain('Границы включительно');
    const date = panel('at', { type: 'date', to: '2026-03-31' });
    expect(date).toContain('С даты');
    expect(date).toContain('type="date"');
    expect(date).toContain('value="2026-03-31"');
    // Справочник: значения грузятся с сервера; столбец уже в группировке — «Убрать группировку…».
    const enumPanel = panel('role');
    expect(enumPanel).toContain('Убрать группировку по этому столбцу');
  });

  it('окно «Группировка»: два уровня из всех столбцов, итоги у видимых числовых столбцов', () => {
    const html = renderToStaticMarkup(
      <GroupPanel
        columns={COLUMNS}
        keys={COLUMNS.map((c) => c.key)}
        visible={['name', 'role', 'balance']}
        settings={{ group: ['role'], agg: { balance: 'avg' } }}
        onApply={() => {}}
        labels={LABELS}
      />,
    );
    expect(html).toContain('Уровень 1');
    expect(html).toContain('Уровень 2 (внутри первого)');
    expect(html).toContain('<option value="">— нет —</option>');
    expect(html).toContain('<option value="role" selected="">Роль</option>');
    expect(html).toContain('Итоги в строке группы');
    expect(html).toContain('<option value="avg" selected="">Среднее</option>');
    expect(html).toContain('<option value="none">Не считать</option>');
    expect(html).toContain('Убрать');
  });

  it('панель: «Группировка (N)» и «В Excel» — только когда выгрузка разрешена; на телефоне они под «⋯»', () => {
    const toolbar = (over: Partial<Parameters<typeof GridToolbar<Person>>[0]>) =>
      renderToStaticMarkup(
        <GridToolbar
          columns={COLUMNS}
          defaultVisible={DEFAULT_VISIBLE}
          settings={{}}
          onSettingsChange={() => {}}
          onResetView={() => {}}
          view="table"
          phone={false}
          total={3}
          group={[]}
          onGroupChange={() => {}}
          labels={LABELS}
          {...over}
        />,
      );
    const desk = toolbar({ onExport: () => {} });
    expect(desk).toContain('title="Группировать список по столбцам (до двух уровней)"');
    expect(desk).toContain('>Группировка<');
    expect(desk).toMatch(
      /title="Скачать файл Excel со всеми отфильтрованными записями"[^>]*>.*В Excel/,
    );
    expect(toolbar({})).not.toContain('data-grid-export');
    const phone = toolbar({ phone: true, group: ['role', 'active'], onExport: () => {} });
    expect(phone).not.toContain('data-grid-group-button');
    expect(phone).not.toContain('data-grid-export');
    expect(phone).toContain('data-grid-phone="more"');
  });
});

describe('длинный список — строки виртуально (аудит 06.12.2026, Н-12)', () => {
  const people = (n: number): Person[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `p${i}`,
      name: `Сотрудник ${i}`,
      login: `u${i}`,
      role: 'Бухгалтер',
      active: true,
      balance: i,
      by: 'Система',
      at: '2026-12-07',
    }));
  const table = (rows: Person[]) =>
    renderToStaticMarkup(
      <GridTable
        columns={COLUMNS.slice(0, 2)}
        allKeys={COLUMNS.map((c) => c.key)}
        rows={rows}
        rowKey={(p) => p.id}
        settings={{}}
        onSettingsChange={() => {}}
        sort={null}
        onSort={() => {}}
        totals={{}}
        total={rows.length}
        hasActions={false}
        clickable={false}
        events={rowEvents({ timer: undefined, start: null, pressed: false }, {})}
        label="Сотрудники"
        labels={LABELS}
      />,
    );

  it('до порога — все строки, без пустого места', () => {
    const html = table(people(299));
    expect(html.match(/data-id="/g)).toHaveLength(299);
    expect(html).not.toContain('data-grid-spacer');
  });

  it('5 000 строк — в странице только начало списка, ниже — пустое место высотой остальных строк', () => {
    const html = table(people(5000));
    const shown = html.match(/data-id="/g)?.length ?? 0;
    expect(shown).toBeGreaterThan(20);
    expect(shown).toBeLessThan(200);
    expect(html).toContain('data-id="p0"');
    expect(html).not.toContain('data-id="p4999"');
    expect(html).toContain(`height:${(5000 - shown) * 41}px`);
  });
});
