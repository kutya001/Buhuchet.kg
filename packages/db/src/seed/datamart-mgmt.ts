import type {
  Dash,
  DashFilter,
  DashItem,
  DashValue,
  DM_COLUMN_TYPES,
  DmParamType,
} from '@buhuchet/domain';

/*
 * Одиннадцать готовых шаблонов «Учёта» с дашбордами (план «Учёта», п. 2.16). Строки считает модуль
 * (`mgmtDmRows` в `../mgmt/reports/datamart.ts`), а запрос — пустой образец столбцов: роль «Витрины»
 * таблиц фирмы и зарплаты не читает, и кто просит без прав сотрудника, получает ни одной строки.
 * Год и месяц — отдельные параметры; месяц пуст — весь год.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#У4-3

type ColumnType = (typeof DM_COLUMN_TYPES)[number];

interface Column {
  k: string;
  label: string;
  type: ColumnType;
  total: boolean;
}
interface Param {
  k: string;
  label: string;
  type: DmParamType;
  req: boolean;
  def: string | null;
}

const text = (k: string, label: string): Column => ({ k, label, type: 'text', total: false });
const col = (k: string, label: string, type: ColumnType): Column => ({
  k,
  label,
  type,
  total: false,
});
/** Деньги с итогом внизу таблицы; `rest` — остаток: его складывать нельзя. */
const money = (k: string, label: string): Column => ({ k, label, type: 'money', total: true });
const rest = (k: string, label: string): Column => ({ k, label, type: 'money', total: false });

const YEAR: Param = { k: 'year', label: 'Год', type: 'year', req: true, def: 'year' };
const MONTH: Param = { k: 'month', label: 'Месяц', type: 'list:mon', req: false, def: null };
/** «Сейчас» — месяц сегодняшнего дня: календарь и план расходов смотрят по месяцам. */
const THIS_MONTH: Param = { ...MONTH, def: 'mon' };

/* ───────────── Дашборды ───────────── */

/** Элемент и, если у него показывают только часть строк, — его фильтр. */
interface Placed {
  item: Omit<DashItem, 'id'>;
  only?: Omit<DashFilter, 'lv' | 'it'>;
  top?: number;
}
type Place = readonly [x: number, y: number, w: number, h: number];

const at = ([x, y, w, h]: Place) => ({ x, y, w, h });
const sum = (f: string, n?: string): DashValue => ({ f, a: 'sum', ...(n ? { n } : {}) });
const card = (place: Place, f: string, ttl: string): Placed => ({
  item: { k: 'card', ...at(place), v: [sum(f)], ttl },
});
/** Строки, где столбец заполнен: у дат — с 2000 года, у текста — с первого видимого знака. */
const filled = (f: string, time = false): Omit<DashFilter, 'lv' | 'it'> => ({
  f,
  op: 'ge',
  v: time ? '2000' : '!',
  hidden: true,
});
const above = (f: string): Omit<DashFilter, 'lv' | 'it'> => ({ f, op: 'gt', v: 0, hidden: true });
const chart = (
  k: 'col' | 'bar' | 'line' | 'donut' | 'area',
  place: Place,
  ax: string,
  v: DashValue[],
  ttl: string,
  more: Partial<DashItem> & Pick<Placed, 'only' | 'top'> = {},
): Placed => {
  const { only, top, ...item } = more;
  return { item: { k, ...at(place), ax, v, ttl, ...item }, only, top };
};
const table = (
  place: Place,
  rows: string[],
  v: string[],
  ttl: string,
  more: Pick<Placed, 'only'> & Pick<DashItem, 'tsort'> = {},
): Placed => {
  const { only, ...item } = more;
  return { item: { k: 'table', ...at(place), rows, v: v.map((f) => sum(f)), ttl, ...item }, only };
};

function dash(name: string, items: readonly Placed[]): Dash {
  const flt: DashFilter[] = [];
  const list = items.map(({ item, only, top }, i): DashItem => {
    const id = `m${i + 1}`;
    if (only) flt.push({ id: `f${flt.length + 1}`, lv: 'i', it: id, ...only });
    if (top)
      flt.push({ id: `f${flt.length + 1}`, lv: 'i', it: id, f: null, op: 'top', v: String(top) });
    return { id, ...item };
  });
  return { pages: [{ id: 'p1', n: name, items: list }], flt };
}

/* ───────────── Шаблоны ───────────── */

interface MgmtTemplate {
  code: string;
  name: string;
  desc: string;
  perm: 'maView' | 'payView';
  params: Param[];
  cols: Column[];
  dash: Dash;
}

const MONTHS_AXIS = { lv: 'm', sort: 'n' } as const;

const LIST: readonly MgmtTemplate[] = [
  {
    code: 'ma-main',
    name: 'Учёт: главное',
    desc: 'Сколько денег у фирмы, сколько ждать от клиентов и сколько заплатить в этом месяце, деньги клиентов на налоги; пришло и ушло по месяцам года; остатки по счетам на сегодня.',
    perm: 'maView',
    params: [YEAR],
    cols: [
      money('money', 'Денег у фирмы'),
      money('wait', 'Ждём от клиентов'),
      money('must', 'Заплатить в этом месяце'),
      money('clients', 'Деньги клиентов на налоги'),
      col('month', 'Месяц', 'month'),
      money('in', 'Пришло'),
      money('out', 'Ушло'),
      text('account', 'Счёт'),
      money('balance', 'Остаток'),
    ],
    dash: dash('Главное', [
      card([0, 0, 3, 3], 'money', 'Денег у фирмы'),
      card([3, 0, 3, 3], 'wait', 'Ждём от клиентов'),
      card([6, 0, 3, 3], 'must', 'Заплатить в этом месяце'),
      card([9, 0, 3, 3], 'clients', 'Деньги клиентов на налоги'),
      chart('col', [0, 3, 7, 8], 'month', [sum('in'), sum('out')], 'Пришло и ушло по месяцам', {
        ...MONTHS_AXIS,
        only: filled('month', true),
      }),
      chart('bar', [7, 3, 5, 8], 'account', [sum('balance')], 'Остатки по счетам', {
        only: filled('account'),
      }),
    ]),
  },
  {
    code: 'ma-operations',
    name: 'Операции фирмы',
    desc: 'Пришло, ушло и разница за год или месяц: по месяцам, по статьям и списком. Перевод между своими счетами в суммы не входит.',
    perm: 'maView',
    params: [YEAR, MONTH],
    cols: [
      col('date', 'Дата', 'date'),
      text('kind', 'Вид'),
      text('item', 'Статья'),
      text('title', 'За что'),
      text('who', 'Кто'),
      text('account', 'Счёт'),
      money('in', 'Пришло'),
      money('out', 'Ушло'),
      money('net', 'Разница'),
    ],
    dash: dash('Операции', [
      card([0, 0, 4, 3], 'in', 'Пришло'),
      card([4, 0, 4, 3], 'out', 'Ушло'),
      card([8, 0, 4, 3], 'net', 'Разница'),
      chart('col', [0, 3, 7, 8], 'date', [sum('in'), sum('out')], 'По месяцам', MONTHS_AXIS),
      chart('bar', [7, 3, 5, 8], 'item', [sum('out')], 'Расходы по статьям', {
        only: above('out'),
      }),
      table(
        [0, 11, 12, 9],
        ['date', 'item', 'title', 'who', 'account'],
        ['in', 'out'],
        'Операции',
        {
          tsort: 'd0',
        },
      ),
    ]),
  },
  {
    code: 'ma-payroll',
    name: 'Зарплата: итоги',
    desc: 'Начислено, удержано, выплачено, взносы фирмы и сколько зарплата стоит фирме — по месяцам, одной суммой, без фамилий. Начисления — по утверждённым документам.',
    perm: 'maView',
    params: [YEAR, MONTH],
    cols: [
      col('month', 'Месяц', 'month'),
      money('gross', 'Начислено'),
      money('held', 'Удержано'),
      money('paid', 'Выплачено'),
      money('firm', 'Взносы фирмы'),
      money('cost', 'Стоит фирме'),
    ],
    dash: dash('Зарплата', [
      card([0, 0, 4, 3], 'gross', 'Начислено'),
      card([4, 0, 4, 3], 'held', 'Удержано'),
      card([8, 0, 4, 3], 'paid', 'Выплачено'),
      card([0, 3, 6, 3], 'firm', 'Взносы фирмы'),
      card([6, 3, 6, 3], 'cost', 'Стоит фирме'),
      chart('col', [0, 6, 12, 8], 'month', [sum('gross'), sum('paid'), sum('cost')], 'По месяцам', {
        ...MONTHS_AXIS,
      }),
      table(
        [0, 14, 12, 7],
        ['month'],
        ['gross', 'held', 'paid', 'firm', 'cost'],
        'Таблица по месяцам',
      ),
    ]),
  },
  {
    code: 'ma-payroll-people',
    name: 'Зарплата по сотрудникам',
    desc: 'По каждому сотруднику: сальдо на начало, начислено, удержано, аванс, зарплата и сальдо на конец. Виден только с правом «Видеть зарплату всех».',
    perm: 'payView',
    params: [YEAR, MONTH],
    cols: [
      text('name', 'Сотрудник'),
      money('before', 'Сальдо на начало'),
      money('gross', 'Начислено'),
      money('held', 'Удержано'),
      money('advance', 'Аванс'),
      money('salary', 'Зарплата'),
      money('after', 'Сальдо на конец'),
    ],
    dash: dash('Сотрудники', [
      card([0, 0, 3, 3], 'before', 'Сальдо на начало'),
      card([3, 0, 3, 3], 'gross', 'Начислено'),
      card([6, 0, 3, 3], 'held', 'Удержано'),
      card([9, 0, 3, 3], 'after', 'Сальдо на конец'),
      chart('bar', [0, 3, 12, 8], 'name', [sum('gross')], 'Начислено по сотрудникам'),
      table(
        [0, 11, 12, 9],
        ['name'],
        ['before', 'gross', 'held', 'advance', 'salary', 'after'],
        'По сотрудникам',
      ),
    ]),
  },
  {
    code: 'ma-payments',
    name: 'Платежи по датам',
    desc: 'Что должно прийти и что надо заплатить по дням, что просрочено и сколько денег останется на конец каждого дня. Строки — те же, что в «Платёжном календаре».',
    perm: 'maView',
    params: [YEAR, THIS_MONTH],
    cols: [
      col('date', 'Дата', 'date'),
      text('title', 'Кто и за что'),
      text('kind', 'Вид'),
      money('in', 'Должно прийти'),
      money('in_left', 'Осталось получить'),
      money('in_late', 'Просрочено: должны нам'),
      money('out', 'К оплате'),
      money('out_left', 'Осталось заплатить'),
      money('out_late', 'Просрочено: должны мы'),
      rest('balance', 'Остаток на конец дня'),
    ],
    dash: dash('Платежи', [
      card([0, 0, 3, 3], 'out', 'К оплате'),
      card([3, 0, 3, 3], 'out_left', 'Осталось заплатить'),
      card([6, 0, 3, 3], 'out_late', 'Просрочено'),
      card([9, 0, 3, 3], 'in_left', 'Осталось получить'),
      chart(
        'col',
        [0, 3, 12, 7],
        'date',
        [sum('in'), sum('out')],
        'Поступления и платежи по дням',
        {
          lv: 'd',
          sort: 'n',
          only: filled('title'),
        },
      ),
      chart('line', [0, 10, 12, 7], 'date', [sum('balance')], 'Остаток на конец каждого дня', {
        lv: 'd',
        sort: 'n',
      }),
      table(
        [0, 17, 12, 9],
        ['date', 'title', 'kind'],
        ['in', 'out', 'in_left', 'out_left'],
        'Платежи',
        {
          only: filled('title'),
        },
      ),
    ]),
  },
  {
    code: 'ma-debts',
    name: 'Кто кому должен',
    desc: 'Сколько должны фирме и сколько должна фирма на сегодня, что просрочено, самые большие долги и список. Зарплата без права «Видеть зарплату всех» — одной строкой.',
    perm: 'maView',
    params: [],
    cols: [
      text('who', 'Кто'),
      text('kind', 'За что'),
      text('note', 'Подробно'),
      col('due', 'Срок', 'date'),
      col('days', 'Дней просрочки', 'num'),
      money('in', 'Должны нам'),
      money('in_late', 'Просрочено нам'),
      money('out', 'Должны мы'),
      money('out_late', 'Просрочено нами'),
    ],
    dash: dash('Долги', [
      card([0, 0, 3, 3], 'in', 'Должны нам'),
      card([3, 0, 3, 3], 'in_late', 'Просрочено: должны нам'),
      card([6, 0, 3, 3], 'out', 'Должны мы'),
      card([9, 0, 3, 3], 'out_late', 'Просрочено: должны мы'),
      chart('bar', [0, 3, 6, 8], 'who', [sum('in')], 'Самые большие долги нам', {
        only: above('in'),
        top: 10,
      }),
      chart('bar', [6, 3, 6, 8], 'who', [sum('out')], 'Самые большие наши долги', {
        only: above('out'),
        top: 10,
      }),
      table([0, 11, 12, 9], ['who', 'kind', 'note', 'due'], ['in', 'out', 'days'], 'Список'),
    ]),
  },
  {
    code: 'ma-profit',
    name: 'Прибыль',
    desc: 'Доходы, расходы и прибыль фирмы за год или месяц и расходы по статьям. Пока зарплата месяца не утверждена, в расходы она не входит.',
    perm: 'maView',
    params: [YEAR, MONTH],
    cols: [
      col('month', 'Месяц', 'month'),
      text('income_item', 'Доход'),
      text('item', 'Статья расхода'),
      money('in', 'Доходы'),
      money('out', 'Расходы'),
      money('net', 'Прибыль'),
    ],
    dash: dash('Прибыль', [
      card([0, 0, 4, 3], 'in', 'Доходы'),
      card([4, 0, 4, 3], 'out', 'Расходы'),
      card([8, 0, 4, 3], 'net', 'Прибыль'),
      chart('col', [0, 3, 7, 8], 'month', [sum('in'), sum('out'), sum('net')], 'По месяцам', {
        ...MONTHS_AXIS,
      }),
      chart('bar', [7, 3, 5, 8], 'item', [sum('out')], 'Расходы по статьям', {
        only: filled('item'),
      }),
      table([0, 11, 12, 7], ['month'], ['in', 'out', 'net'], 'Таблица по месяцам'),
    ]),
  },
  {
    code: 'ma-cash',
    name: 'Движение денег',
    desc: 'Сколько было, пришло, ушло и стало за год или месяц: по месяцам и по счетам. Переводы между своими счетами — отдельно; оплаты без счёта не входят.',
    perm: 'maView',
    params: [YEAR, MONTH],
    cols: [
      col('month', 'Месяц', 'month'),
      text('account', 'Счёт'),
      money('start', 'Было'),
      money('in', 'Пришло'),
      money('out', 'Ушло'),
      money('moved', 'Переводы между счетами'),
      money('end', 'Стало'),
      rest('balance', 'Остаток на конец месяца'),
    ],
    dash: dash('Деньги', [
      card([0, 0, 3, 3], 'start', 'Было'),
      card([3, 0, 3, 3], 'in', 'Пришло'),
      card([6, 0, 3, 3], 'out', 'Ушло'),
      card([9, 0, 3, 3], 'end', 'Стало'),
      chart('col', [0, 3, 7, 8], 'month', [sum('in'), sum('out')], 'Пришло и ушло по месяцам', {
        ...MONTHS_AXIS,
        only: filled('month', true),
      }),
      chart('line', [7, 3, 5, 8], 'month', [sum('balance')], 'Остаток на конец месяца', {
        ...MONTHS_AXIS,
        only: filled('month', true),
      }),
      table([0, 11, 12, 7], ['account'], ['start', 'in', 'out', 'moved', 'end'], 'По счетам'),
    ]),
  },
  {
    code: 'ma-state',
    name: 'Что есть и что должны',
    desc: 'Деньги фирмы, долги нам, наши долги и что останется, если всё получить и раздать, — на сегодня.',
    perm: 'maView',
    params: [],
    cols: [
      text('item', 'Строка'),
      money('has', 'Есть у фирмы'),
      money('owe', 'Фирма должна'),
      money('net', 'Собственные деньги'),
    ],
    dash: dash('Что есть', [
      card([0, 0, 4, 3], 'has', 'Есть у фирмы'),
      card([4, 0, 4, 3], 'owe', 'Фирма должна'),
      card([8, 0, 4, 3], 'net', 'Собственные деньги'),
      chart('bar', [0, 3, 6, 8], 'item', [sum('has')], 'Что есть', { only: filled('item') }),
      chart('bar', [6, 3, 6, 8], 'item', [sum('owe')], 'Что должны', { only: above('owe') }),
      table([0, 11, 12, 7], ['item'], ['has', 'owe'], 'Подробно'),
    ]),
  },
  {
    code: 'ma-contractors',
    name: 'Прибыль по контрагентам',
    desc: 'Доход от каждого контрагента; с правом «Видеть зарплату всех» — ещё стоимость работы и прибыль, самые выгодные и убыточные.',
    perm: 'maView',
    params: [YEAR, MONTH],
    cols: [
      text('name', 'Контрагент'),
      text('responsible', 'Ответственный'),
      money('income', 'Доход'),
      money('work', 'Стоимость работы'),
      money('net', 'Прибыль'),
      col('percent', 'Прибыль, %', 'num'),
    ],
    dash: dash('Контрагенты', [
      card([0, 0, 4, 3], 'income', 'Доход'),
      card([4, 0, 4, 3], 'work', 'Стоимость работы'),
      card([8, 0, 4, 3], 'net', 'Прибыль'),
      chart('bar', [0, 3, 4, 8], 'name', [sum('income')], 'Больше всего дохода', { top: 10 }),
      chart('bar', [4, 3, 4, 8], 'name', [sum('net')], 'Самые выгодные', {
        only: above('net'),
        top: 10,
      }),
      chart('bar', [8, 3, 4, 8], 'name', [sum('net')], 'Убыточные', {
        sort: 'va',
        only: { f: 'net', op: 'lt', v: 0, hidden: true },
      }),
      table([0, 11, 12, 9], ['name', 'responsible'], ['income', 'work', 'net'], 'По контрагентам'),
    ]),
  },
  {
    code: 'ma-budget',
    name: 'План расходов',
    desc: 'План, потрачено и осталось по статьям за месяц или год и где перерасход. Потрачено — те же расходы, что в «Прибыли».',
    perm: 'maView',
    params: [YEAR, THIS_MONTH],
    cols: [
      text('item', 'Статья'),
      money('plan', 'План'),
      money('fact', 'Потратили'),
      money('left', 'Осталось'),
      money('over', 'Перерасход'),
    ],
    dash: dash('План расходов', [
      card([0, 0, 3, 3], 'plan', 'План'),
      card([3, 0, 3, 3], 'fact', 'Потратили'),
      card([6, 0, 3, 3], 'left', 'Осталось'),
      card([9, 0, 3, 3], 'over', 'Перерасход'),
      chart('bar', [0, 3, 7, 9], 'item', [sum('plan'), sum('fact')], 'План и факт по статьям'),
      chart('bar', [7, 3, 5, 9], 'item', [sum('over')], 'Где перерасход', { only: above('over') }),
      table([0, 12, 12, 8], ['item'], ['plan', 'fact', 'left', 'over'], 'По статьям'),
    ]),
  },
];

/** Записи в форме `refDB.dmTemplates` — для `DM_PRODUCT_TEMPLATES`. */
export const DM_MGMT_TEMPLATES = LIST.map(({ dash: _dash, ...t }) => ({
  id: `product-${t.code}`,
  ...t,
  kind: 'org' as const,
  mod: 'ma' as const,
  cpCol: null,
  access: 'all' as const,
  state: 'Опубликован' as const,
  src: 'system' as const,
}));

export const DM_MGMT_DASHBOARDS = LIST.map((t) => ({ code: t.code, dash: t.dash }));

const SQL_TYPE: Readonly<Record<ColumnType, string>> = {
  text: 'text',
  num: 'numeric',
  money: 'bigint',
  date: 'date',
  datetime: 'timestamptz',
  month: 'date',
  bool: 'boolean',
  cp: 'uuid',
};

/**
 * Образец столбцов без строк. Год упомянут, чтобы проверка шаблона видела параметр; «Месяц года» — нет:
 * сайт прошлого выпуска такого вида не знает и между наполнением и выкладкой пометил бы шаблон «Сломан».
 */
export const DM_MGMT_SQL: Readonly<Record<string, string>> = Object.fromEntries(
  LIST.map((t) => [
    t.code,
    [
      '-- Строки считает модуль «Учёт» по правам сотрудника; этот запрос — только образец столбцов.',
      `SELECT ${t.cols.map((c) => `NULL::${SQL_TYPE[c.type]} AS "${c.k}"`).join(',\n       ')}`,
      `WHERE false${t.params
        .filter((p) => p.type !== 'list:mon')
        .map((p) => ` AND :${p.k} IS NOT NULL`)
        .join('')}`,
    ].join('\n'),
  ]),
);
