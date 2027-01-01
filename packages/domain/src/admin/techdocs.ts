import type { ListColumnType, ListSort } from '../common/list';
import type { UiTextKey } from '../l10n/texts';
import { ADMIN_MENU_MODULES, MENU_MODULES } from '../org/modules';
import type { PermissionId } from '../roles/permissions';

/*
 * Админка → «Документация платформы» (ТЗ «Доработки 29.11.2026: документация и материалы», блоки 1–5;
 * прототип v170–v171 admin/techdocs-db.js): описание платформы и модулей, таблицы базы и их связи,
 * списки значений полей, устройство базы и методы API. Только просмотр, только администратору
 * платформы. Код модуля остаётся `tdocs`.
 */

/** Вкладки модуля по порядку (прототип `TD_TABS`): три группы — платформа, база данных, разработчикам. */
export const TDOC_TABS = ['about', 'mods', 'tables', 'erd', 'enums', 'base', 'api'] as const;
export type TdocTab = (typeof TDOC_TABS)[number];

export function isTdocTab(value: string): value is TdocTab {
  return (TDOC_TABS as readonly string[]).includes(value);
}

/** Имя таблицы или списка значений в сообщении страницы схемы (прототип `TD_NAME`). */
export const TDOC_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
/** Имя функции базы в сообщении страницы схемы: `app.org_ids` и подобные. */
export const TDOC_FN_NAME = /^[\w.]{1,80}$/;

/** Ключ функции: имя без скобок и без схемы `app.` (прототип `tdFnKey`) — так её называют методы API. */
export const tdocFnKey = (name: string): string => name.replace(/\(.*$/s, '').replace(/^app\./, '');

/** Первая фраза описания (прототип `tdFirst`): не короче 20 знаков, до точки, «!» или «?». */
export function tdocFirstSentence(text: string | null | undefined): string {
  const x = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^(.{20,}?[.!?])(\s|$)/.exec(x);
  return m ? m[1]! : x;
}

/* ───────────── Списки ───────────── */

/** Списки модуля с общим механизмом (поиск, фильтры, группы, «В Excel»). */
export const TDOC_LISTS = ['tables', 'fields', 'enums', 'fns', 'mods'] as const;
export type TdocList = (typeof TDOC_LISTS)[number];

export function isTdocList(value: string): value is TdocList {
  return (TDOC_LISTS as readonly string[]).includes(value);
}

/** Столбец списка (прототип `cols` у `grid(...)`). */
export interface TdocColumn {
  key: string;
  type: ListColumnType;
  label: UiTextKey;
  /** Скрыт по умолчанию. */
  hidden?: boolean;
  /** Значение — код, на экране — подпись (`<key>_t` строки): фильтр по коду, поиск и группа — по подписи. */
  coded?: boolean;
  /** Сортировка и порядок групп — по числу из значения с этим ключом (прототип `sortVal`). */
  sortBy?: string;
  /** Без итога в группах (прототип `agg: ''`). */
  noAgg?: boolean;
  /** Поиск по этому столбцу идёт ещё и по тексту строки `_q` (прототип `searchText`). */
  search?: boolean;
}

const col = (
  key: string,
  type: ListColumnType,
  label: UiTextKey,
  more: Omit<TdocColumn, 'key' | 'type' | 'label'> = {},
): TdocColumn => ({ key, type, label, ...more });

/** Столбцы — как в прототипе (`adm-td-tables`, `adm-td-fields`, `adm-td-enums`, `adm-td-fns`, `adm-td-mods`). */
export const TDOC_COLUMNS: Readonly<Record<TdocList, readonly TdocColumn[]>> = {
  tables: [
    col('grp', 'enum', 'tdocs.tables.col.grp', { hidden: true, sortBy: 'grp_o' }),
    col('ru', 'text', 'tdocs.tables.col.ru', { search: true }),
    col('name', 'text', 'tdocs.tables.col.name'),
    col('n', 'int', 'tdocs.tables.col.n'),
    col('purp', 'text', 'tdocs.tables.col.purp'),
    col('st', 'enum', 'tdocs.tables.col.st', { coded: true }),
    col('own', 'enum', 'tdocs.tables.col.own', { coded: true }),
    col('out', 'text', 'tdocs.tables.col.out'),
    col('inn', 'int', 'tdocs.tables.col.inn', { noAgg: true }),
    col('api', 'int', 'tdocs.tables.col.api', { noAgg: true }),
    col('mig', 'text', 'tdocs.tables.col.mig'),
    col('desc', 'text', 'tdocs.tables.col.desc', { hidden: true }),
    col('rls', 'text', 'tdocs.tables.col.rls', { hidden: true }),
    col('issue', 'text', 'tdocs.tables.col.issue', { hidden: true }),
  ],
  fields: [
    col('grp', 'enum', 'tdocs.tables.col.grp', { hidden: true, sortBy: 'grp_o' }),
    col('tbl', 'enum', 'tdocs.fields.col.tbl', { sortBy: 'tbl_o' }),
    col('ru', 'text', 'tdocs.fields.col.ru', { search: true }),
    col('name', 'text', 'tdocs.tables.col.name'),
    col('type', 'enum', 'tdocs.fields.col.type'),
    col('key', 'enum', 'tdocs.fields.col.key'),
    col('req', 'enum', 'tdocs.fields.col.req'),
    col('fk', 'text', 'tdocs.fields.col.fk'),
    col('def', 'text', 'tdocs.fields.col.def', { hidden: true }),
    col('desc', 'text', 'tdocs.tables.col.desc'),
    col('st', 'enum', 'tdocs.tables.col.st', { hidden: true, coded: true }),
  ],
  enums: [
    col('ru', 'text', 'tdocs.enums.col.ru', { search: true }),
    col('name', 'text', 'tdocs.tables.col.name'),
    col('n', 'int', 'tdocs.enums.col.n', { noAgg: true }),
    col('v', 'text', 'tdocs.enums.col.v'),
    col('use', 'text', 'tdocs.enums.col.use'),
    col('desc', 'text', 'tdocs.tables.col.desc', { hidden: true }),
  ],
  fns: [
    col('name', 'text', 'tdocs.fns.col.name', { search: true }),
    col('ru', 'text', 'tdocs.fns.col.ru'),
    col('def', 'enum', 'tdocs.fns.col.def', { coded: true }),
    col('desc', 'text', 'tdocs.fns.col.desc'),
    col('mig', 'text', 'tdocs.tables.col.mig', { hidden: true }),
  ],
  mods: [
    col('mode', 'enum', 'tdocs.mods.col.mode', { hidden: true, coded: true, sortBy: 'mode_o' }),
    col('t', 'text', 'tdocs.mods.col.t', { search: true }),
    col('d', 'text', 'tdocs.mods.col.d'),
    col('tabs', 'int', 'tdocs.mods.col.tabs', { noAgg: true }),
    col('perm', 'enum', 'tdocs.mods.col.perm'),
    col('feat', 'enum', 'tdocs.mods.col.feat', { hidden: true }),
    col('tb', 'int', 'tdocs.mods.col.tb', { noAgg: true }),
    col('api', 'int', 'tdocs.tables.col.api', { noAgg: true }),
    col('art', 'text', 'tdocs.mods.col.art'),
    col('artu', 'datetime', 'tdocs.mods.col.artu'),
    col('less', 'int', 'tdocs.mods.col.less', { hidden: true, noAgg: true }),
    col('vid', 'int', 'tdocs.mods.col.vid', { hidden: true, noAgg: true }),
    col('tz', 'text', 'tdocs.mods.col.tz', { hidden: true }),
    col('code', 'text', 'tdocs.mods.col.code', { hidden: true }),
  ],
};

/** Сортировка по умолчанию; null — по порядку строк (прототип `ordered`). */
export const TDOC_SORT: Readonly<Record<TdocList, ListSort | null>> = {
  tables: { key: 'ru', dir: 'asc' },
  fields: null,
  enums: { key: 'ru', dir: 'asc' },
  fns: { key: 'name', dir: 'asc' },
  mods: null,
};

/** Группировка по умолчанию (прототип `defGroup`). */
export const TDOC_GROUP: Readonly<Record<TdocList, readonly string[]>> = {
  tables: ['grp'],
  fields: ['tbl'],
  enums: [],
  fns: [],
  mods: ['mode'],
};

/** Ключ вида списка (`GRID_KEYS`). */
export const TDOC_GRID: Readonly<Record<TdocList, `tdocs.${TdocList}`>> = {
  tables: 'tdocs.tables',
  fields: 'tdocs.fields',
  enums: 'tdocs.enums',
  fns: 'tdocs.fns',
  mods: 'tdocs.mods',
};

/* ───────────── «Модули» ───────────── */

/** Где модуль: программа организации или Админка платформы. */
export type TdocModuleMode = 'biz' | 'adm';

/** Модуль списка «Модули»: заголовок, описание и вкладки — те же, что в меню (сверяет тест сайта). */
export interface TdocModule {
  mode: TdocModuleMode;
  id: string;
  title: UiTextKey;
  desc: UiTextKey;
  /**
   * Вкладок, которые видит пользователь этого режима со всеми правами (прототип `modTabs`): по меню
   * продукта — сверяет тест сайта `shell/modules.test.ts`.
   */
  tabs: number;
  permission: PermissionId | null;
  feature: string | null;
}

const BIZ_INFO: Readonly<
  Record<(typeof MENU_MODULES)[number]['id'], [UiTextKey, UiTextKey, number]>
> = {
  home: ['nav.home', 'nav.desc.home', 3],
  // «Все», «Мои», «Должники», «Обращения с сайта» (доработки 20.12.2026, сайт П8).
  cps: ['nav.counterparties', 'nav.desc.cps', 4],
  reports: ['nav.reports', 'nav.desc.reports', 7],
  fin: ['nav.finance', 'nav.desc.fin', 6],
  projects: ['nav.projects', 'nav.desc.projects', 3],
  kpi: ['nav.indicators', 'nav.desc.kpi', 5],
  tasks: ['nav.tasks', 'nav.desc.tasks', 6],
  files: ['nav.files', 'nav.desc.files', 2],
  // «Вывод», «Шаблоны», «API Токены», «Ссылки» (доработки 11.12.2026, этап 1; прототип v207 `dmTabs`).
  dm: ['nav.dm', 'nav.desc.dm_org', 4],
  ma: ['nav.mgmt', 'nav.desc.ma', 8],
  staff: ['nav.staff', 'nav.desc.staff', 3],
  dicts: ['nav.dicts', 'nav.desc.dicts', 3],
  // «Основное», «Учётная политика», «Настройки», «Сайт» (доработки 20.12.2026, сайт П3).
  org: ['nav.org', 'nav.desc.org', 4],
  kb: ['kb.title', 'nav.desc.kb', 7],
};

const ADM_INFO: Readonly<
  Record<(typeof ADMIN_MENU_MODULES)[number], [UiTextKey, UiTextKey, number]>
> = {
  accounts: ['nav.accounts', 'nav.desc.accounts', 0],
  // «Организации», «Активность», «Заявки», «Сайты организаций» (сайт П7), «Подписки».
  orgs: ['nav.organizations', 'nav.desc.orgs', 5],
  reqs: ['nav.reqs', 'nav.desc.reqs', 5],
  afiles: ['nav.afiles', 'nav.desc.afiles', 3],
  // «Вывод», «Шаблоны», «API Токены», «Ссылки» (дашборды, этап 2), «Журнал запросов», «Консоль».
  dm: ['nav.dm', 'nav.desc.dm', 6],
  pdicts: ['nav.platform_dicts', 'nav.desc.pdicts', 23],
  l10n: ['nav.l10n', 'nav.desc.l10n', 0],
  kb: ['kb.title', 'nav.desc.kb', 5],
  kbadm: ['nav.kb_content', 'nav.desc.kbadm', 6],
  tdocs: ['nav.tdocs', 'nav.desc.tdocs', 7],
  runs: ['nav.runs', 'nav.desc.runs', 2],
  ai: ['nav.ai', 'nav.desc.ai', 3],
  tg: ['nav.telegram', 'nav.desc.tg', 3],
};

/** Модули по порядку: организации, затем Админки (прототип `[...BIZ, ...ADM]`). */
export const TDOC_MODULES: readonly TdocModule[] = [
  ...MENU_MODULES.map((m) => {
    const [title, desc, tabs] = BIZ_INFO[m.id];
    return {
      mode: 'biz' as const,
      id: m.id,
      title,
      desc,
      tabs,
      permission: m.permission,
      feature: m.feature,
    };
  }),
  ...ADMIN_MENU_MODULES.map((id) => {
    const [title, desc, tabs] = ADM_INFO[id];
    return { mode: 'adm' as const, id, title, desc, tabs, permission: null, feature: null };
  }),
];

/** Ключ модуля в списке: `biz.cps`, `adm.tdocs`. */
export const tdocModuleKey = (m: Pick<TdocModule, 'mode' | 'id'>): string => `${m.mode}.${m.id}`;

export function tdocModuleOf(key: string): TdocModule | null {
  return TDOC_MODULES.find((m) => tdocModuleKey(m) === key) ?? null;
}

/** Метод API для правила модуля: раздел и адрес без `/api`. */
export interface TdocMethodRef {
  sec: string;
  p: string;
}

const isAdminPath = (p: string) => /^\/admin\//.test(p);
const kbPath = (x: TdocMethodRef) => /^\/(kb|news|landing)\//.test(x.p);
const inSec =
  (...secs: string[]) =>
  (x: TdocMethodRef) =>
    secs.includes(x.sec);

/** Методы API модуля — по разделу API и началу адреса (прототип `TD_MOD_API`). */
const MODULE_API: Readonly<
  Record<TdocModuleMode, Readonly<Record<string, (x: TdocMethodRef) => boolean>>>
> = {
  biz: {
    home: inSec('home'),
    cps: (x) =>
      (['contractors', 'contractor-page', 'fees'].includes(x.sec) && !isAdminPath(x.p)) ||
      /^\/site-appeals\b/.test(x.p),
    reports: inSec('reports', 'money'),
    fin: inSec('finance'),
    projects: inSec('projects'),
    kpi: inSec('kpi'),
    tasks: inSec('tasks'),
    files: inSec('files'),
    dm: (x) => x.sec === 'datamart' && !isAdminPath(x.p),
    ma: inSec('mgmt'),
    staff: inSec('staff', 'roles'),
    dicts: (x) => x.sec === 'dicts' || (x.sec === 'platform-dicts' && !isAdminPath(x.p)),
    // Сайт организации (доработки 20.12.2026) — вкладка «Сайт»; обращения с него — у контрагентов.
    org: (x) =>
      ['org', 'onboarding'].includes(x.sec) ||
      (x.sec === 'site' && !isAdminPath(x.p) && !/^\/site-appeals\b/.test(x.p)),
    kb: kbPath,
  },
  adm: {
    accounts: (x) => /^\/admin\/users\b/.test(x.p),
    orgs: (x) =>
      /^\/admin\/(organizations|leads|org-activity|subscription|sites?\b|site-)/.test(x.p) ||
      /^\/leads\//.test(x.p),
    reqs: (x) => /^\/admin\/requests\b/.test(x.p),
    afiles: (x) => /^\/admin\/files\b/.test(x.p),
    dm: (x) => /^\/admin\/dm\b/.test(x.p),
    pdicts: (x) =>
      /^\/admin\/(platform-|tax-ref|dict-requests|law-acts|law-links|avg-wages|ip-self-rates|bik\b)/.test(
        x.p,
      ),
    l10n: (x) => /^\/admin\/ui-/.test(x.p) || /^\/l10n\//.test(x.p),
    kb: kbPath,
    kbadm: (x) => /^\/admin\/(kb|news|videos|video-views)\b/.test(x.p),
    tdocs: (x) => /^\/admin\/tech-docs\b/.test(x.p),
    runs: (x) => /^\/admin\/runs\b/.test(x.p),
    tg: (x) => /^\/admin\/telegram\b/.test(x.p),
  },
};

/** Относится ли метод к модулю (прототип `TD_MOD_API[mode][id]`). */
export function tdocModuleMethod(m: Pick<TdocModule, 'mode' | 'id'>, x: TdocMethodRef): boolean {
  const rule = MODULE_API[m.mode][m.id];
  return rule ? rule(x) : false;
}

const TZ_BIZ = 'Функционал Бизнес → ';
const TZ_ADM = 'Админка → ';
const TZ: Readonly<Record<TdocModuleMode, Readonly<Record<string, string>>>> = {
  biz: {
    home: 'Модуль «Главная»',
    cps: 'Модуль «Контрагенты»',
    reports: 'Модуль «Отчеты для сдачи»',
    fin: 'Модуль «Финансовые операции по контрагентам»',
    projects: 'Модуль «Проекты контрагентов»',
    kpi: 'Модуль «Показатели контрагентов»',
    tasks: 'Модуль «Задачи»',
    files: 'Модуль «Файловый менеджер»',
    dm: 'Модуль «Витрина данных»',
    ma: 'Доработки 01.01.2027: управленческий учёт и зарплата',
    staff: 'Модуль «Сотрудники»',
    dicts: 'Модуль «Справочники»',
    org: 'Модуль «Моя организация»',
    kb: 'Модуль «База знаний»',
  },
  adm: {
    accounts: 'Модуль учётных записей',
    orgs: 'Модуль организаций',
    afiles: 'Модуль «Файлы»',
    dm: 'Модуль «Витрина данных»',
    pdicts: 'Модуль «Справочники платформы»',
    l10n: 'Модуль «Локализация»',
    kbadm: 'Модуль «База знаний (содержимое)»; Доработки 29.11.2026, блок 6',
    tdocs: 'Модуль «Техническая документация»; Доработки 29.11.2026, блоки 1–5',
    runs: 'Модуль «Запуски»',
    tg: 'Модуль Телеграмм',
  },
};

/**
 * Раздел ТЗ модуля (прототип `tdTzOf`): «модуль → раздел ТЗ» — единственное, что ведётся вручную
 * (ТЗ, блок 5, пункт 4). Это названия разделов ТЗ, а не тексты интерфейса, поэтому не в словаре.
 */
export function tdocModuleTz(m: Pick<TdocModule, 'mode' | 'id'>): string {
  if (m.mode === 'adm' && m.id === 'reqs') {
    return 'Доработки 28.11.2026: запросы пользователей администратору';
  }
  if (m.mode === 'adm' && m.id === 'kb') return TZ_BIZ + TZ.biz.kb!;
  const tz = TZ[m.mode][m.id];
  return tz ? (m.mode === 'adm' ? TZ_ADM : TZ_BIZ) + tz : '';
}

/** Статья модуля в «Базе знаний» (прототип `tdMods`): включённая, о модуле, для всех или его режима. */
export function tdocModuleArticle<
  A extends { mod?: string | null; aud?: string; active?: boolean },
>(m: Pick<TdocModule, 'mode' | 'id'>, articles: readonly A[]): A | null {
  return (
    articles.find(
      (a) =>
        a.mod === m.id && a.active !== false && (a.aud === 'all' || (a.aud ?? 'all') === m.mode),
    ) ?? null
  );
}

/** Видео модуля (прототип `tdMods`): не удалённое, о модуле, для всех, его режима или без аудитории. */
export function tdocModuleVideo(
  m: Pick<TdocModule, 'mode' | 'id'>,
  v: { module: string | null; audience?: string | null; deleted?: boolean },
): boolean {
  return (
    !v.deleted &&
    v.module === m.id &&
    (!v.audience || v.audience === 'all' || v.audience === m.mode)
  );
}
