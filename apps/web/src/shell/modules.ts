import {
  ADMIN_VALUE_DICTS,
  type Feature,
  type MenuModuleId,
  type PermissionId,
  type RoleSaveEditor,
  type UiTextKey,
} from '@buhuchet/domain';
import type { MeResponse } from '@buhuchet/shared';
import { linkedRecordId } from '../record-link';
import type { IconName } from '@buhuchet/ui';

/**
 * Реестр модулей оболочки (прототип core/registry.js, BIZ и ADM; вкладки и «+ Добавить» — функции
 * `*Tabs` и `*Add` модулей): значок, тексты словаря, вкладки и способы добавления с условиями по
 * функциям учётной политики и правам. Какие модули видны, решает сервер (`/api/auth/me` → modules);
 * вкладки и кнопки здесь только показываются или прячутся — данные всё равно проверяет API.
 * Счётчики вкладок и модулей добавят экраны модулей.
 */

/** Что можно вошедшему: права, функции учётной политики, режим Админки. */
export interface ShellAccess {
  admin: boolean;
  /** «Сдача отчётов требует подтверждения» включена в учётной политике. */
  reportConfirm: boolean;
  /** «Сдача отчёта только после оплаты» действует (задача 2.19). */
  payFirst: boolean;
  /**
   * «Статус «В работе» у отчётов» и «Частичная оплата налога» учётной политики (доработки 05.12.2026,
   * П3): шкалы сдачи и оплаты из трёх шагов, «Взять в работу» и столбец «В работе» на «Доске».
   */
  inWork?: boolean;
  partPay?: boolean;
  can: (permission: PermissionId) => boolean;
  feature: (feature: Feature) => boolean;
  /** Владелец организации: вкладка «Подписка» (доработки 20.11.2026, блок 5, пункт 1). */
  owner?: boolean;
  /** Подписка организации из «кто я»; у администратора платформы — null. */
  subscription?: MeResponse['subscription'];
}

export function shellAccess(me: MeResponse): ShellAccess {
  const permissions = new Set<string>(me.permissions);
  return {
    admin: me.user.isPlatformAdmin,
    reportConfirm: me.reportConfirm,
    payFirst: me.payFirst,
    inWork: me.inWork,
    partPay: me.partPay,
    can: (p) => permissions.has(p),
    feature: (f) => me.features[f] === true,
    owner: !me.user.isPlatformAdmin && me.employee?.isOwner === true,
    subscription: me.subscription ?? null,
  };
}

/**
 * «Подписку» видит и оплачивает только владелец (прототип v154 `subMine`): не администратор платформы
 * и не демо-организация (у демо подписки нет).
 */
export const subOwner = (a: ShellAccess): boolean =>
  !!a.owner && !a.admin && !!a.subscription && a.subscription.status !== 'demo';

/**
 * Доступ закрыт по подписке (доработки 20.11.2026, блок 4, пункты 4–5; прототип `subLock`,
 * `subLockMods`): владелец видит только «Моя организация» → «Подписка», остальные сотрудники — экран
 * «Доступ закрыт». Данные всё равно проверяет API.
 */
export function subLock(me: MeResponse): 'owner' | 'staff' | null {
  const closed = me.subscription?.closed ?? me.subClosed ?? false;
  if (me.user.isPlatformAdmin || !me.employee || !closed) return null;
  return me.employee.isOwner ? 'owner' : 'staff';
}

/** «Кто я» для меню: у владельца при закрытом доступе — только «Моя организация». */
export function lockedMe(me: MeResponse): MeResponse {
  return subLock(me) === 'owner' ? { ...me, modules: ['org'] } : me;
}

const subOpen = (a: ShellAccess): boolean => !(subOwner(a) && a.subscription?.closed === true);

/**
 * Вошедший сотрудник для правил ролей на экране (`roleFormLock`, `roleScopeLock`): своя роль, его
 * действующие права и область — как их отдал сервер (`/api/auth/me`). У администратора — null.
 */
export function roleEditorOf(me: MeResponse): RoleSaveEditor | null {
  if (!me.employee) return null;
  return {
    isOwner: me.employee.isOwner,
    roleId: me.employee.roleId,
    subject: {
      employeeId: me.employee.id,
      actingFor: me.employee.actingFor?.map((x) => x.id),
      isOwner: me.employee.isOwner,
      permissions: new Set(me.permissions),
      scopes: me.scopes,
    },
  };
}

/** Можно ли работать на страницах за входом: вошёл, сменил временный пароль, есть модули. */
export function canEnter(me: MeResponse | null): me is MeResponse {
  return !!me && !me.user.mustChangePassword && me.modules.length > 0;
}

type When = (access: ShellAccess) => boolean;

interface TabDef {
  id: string;
  icon: IconName;
  label: UiTextKey;
  /** Группа вкладки (прототип `group` у вкладок «Справочников платформы»): черта между группами. */
  group?: UiTextKey;
  when?: When;
  /** Куда вести, когда вкладка скрыта (прототип renderReports: «Ожидают» без подтверждения → «Все»). */
  fallback?: string;
  /**
   * Разделы вкладки переключателем над списком (прототип v170 `KBA_SEG`: «Шаги / Показы», «Список /
   * Просмотры»); первый — по умолчанию. Выбранный раздел — `useTabSub` (`tab-sub.ts`).
   */
  subs?: readonly string[];
}

export interface AddDef {
  id: string;
  icon: IconName;
  label: UiTextKey;
  sub?: UiTextKey;
  /** Метка «Бета» у пункта. */
  beta?: boolean;
  /** На ПК — отдельной кнопкой рядом с «+ Добавить» (в прототипе `btn: true`). */
  separate?: boolean;
  /** Только на этих вкладках модуля (прототип: `*Add` по `S.tab`); без них — на всех. */
  tabs?: readonly string[];
  /** Черта перед пунктом меню (прототип `{sep: true}`). */
  sep?: boolean;
  when?: When;
}

interface ModuleDef {
  icon: IconName;
  title: UiTextKey;
  short: UiTextKey;
  desc: UiTextKey;
  /** Описание у организации, когда модуль есть и в Админке, а делает у организации другое. */
  orgDesc?: UiTextKey;
  tabs?: readonly TabDef[];
  add?: readonly AddDef[];
  /**
   * Прежние вкладки, которые стали вкладкой или её разделом (прототип v170 `alias`): старый адрес ведёт
   * туда; способы «+ Добавить» и «Статистика» раздела — по прежнему имени вкладки (`tabPart`).
   */
  alias?: Readonly<Record<string, { tab: string; sub?: string }>>;
}

/** «Финансовые операции»: учёт оплаты налогов с правом «Учёт денег и оплата налогов» (taxVis). */
const taxVis: When = (a) => a.feature('taxpay') && a.can('money');
/** Плата за обслуживание с правом её видеть (`feat('fee') && can('fee')` прототипа). */
const feeVis: When = (a) => a.feature('fee') && a.can('fee');

/** Вкладки «Справочников платформы» с «Выгрузить в Excel» и «Загрузить из Excel». */
const IO_TABS: readonly string[] = [...ADMIN_VALUE_DICTS, 'bik', 'calendar', 'acts', 'smz'];
const KBADM_IO_TABS: readonly string[] = ['steps', 'shows', 'cppage', 'arts', 'news'];

/** Группы вкладок «Справочников платформы» (ТЗ «Группы справочников»). */
const G = {
  taxes: 'tab.pdicts.group.taxes',
  regimes: 'tab.pdicts.group.regimes',
  classes: 'tab.pdicts.group.classes',
  organs: 'tab.pdicts.group.organs',
  system: 'tab.pdicts.group.system',
  service: 'tab.pdicts.group.service',
} as const satisfies Record<string, UiTextKey>;

export const MODULES: Record<MenuModuleId, ModuleDef> = {
  home: {
    icon: 'home',
    title: 'nav.home',
    short: 'nav.short.home',
    desc: 'nav.desc.home',
    tabs: [
      { id: 'today', icon: 'home', label: 'tab.home.today' },
      { id: 'analytics', icon: 'chart', label: 'tab.home.analytics', when: feeVis },
      { id: 'act', icon: 'users', label: 'tab.home.act', when: (a) => a.can('staffStats') },
    ],
  },
  cps: {
    icon: 'building',
    title: 'nav.counterparties',
    short: 'nav.short.cps',
    desc: 'nav.desc.cps',
    tabs: [
      { id: 'all', icon: 'list', label: 'tab.cps.all' },
      { id: 'mine', icon: 'user', label: 'tab.cps.mine' },
      { id: 'debtors', icon: 'coins', label: 'tab.cps.debtors', when: feeVis },
      // «Обращения с сайта» (доработки 20.12.2026, сайт П8; прототип v212 `sapTabOn`).
      {
        id: 'appeals',
        icon: 'msg',
        label: 'tab.cps.appeals',
        when: (a) => (a.feature('site') || a.feature('cppage')) && a.can('siteAppeals'),
      },
    ],
    add: [
      {
        id: 'contractor',
        icon: 'building',
        label: 'add.cps.contractor',
        when: (a) => a.can('createCp'),
      },
      { id: 'import', icon: 'paste', label: 'add.cps.import', when: (a) => a.can('cpImport') },
      {
        id: 'regdocs',
        icon: 'upload',
        label: 'add.cps.regdocs',
        sub: 'add.cps.regdocs.sub',
        beta: true,
        when: (a) => a.can('createCp'),
      },
    ],
  },
  reports: {
    icon: 'file',
    title: 'nav.reports',
    short: 'nav.short.reports',
    desc: 'nav.desc.reports',
    tabs: [
      // Порядок вкладок — доработки 29.11.2026, «Отчеты для сдачи», п. 1 (прототип v176): «По месяцам» второй.
      { id: 'week', icon: 'calendar', label: 'tab.reports.week' },
      // «По месяцам» (прототип v90): что сдать и оплатить за месяц по всем контрагентам.
      { id: 'months', icon: 'layers', label: 'tab.reports.months' },
      { id: 'overdue', icon: 'alert', label: 'tab.reports.overdue' },
      // Только при включённой «Сдача отчётов требует подтверждения» (repConfOn прототипа).
      {
        id: 'waiting',
        icon: 'hourglass',
        label: 'tab.reports.waiting',
        when: (a) => a.reportConfirm,
        fallback: 'all',
      },
      { id: 'all', icon: 'list', label: 'tab.reports.all' },
      { id: 'matrix', icon: 'matrix', label: 'tab.reports.matrix' },
      {
        id: 'calendar',
        icon: 'calendar',
        label: 'tab.reports.calendar',
        when: (a) => a.feature('calendar'),
      },
    ],
    add: [
      { id: 'mass', icon: 'matrix', label: 'add.reports.mass', when: (a) => a.can('assign') },
      { id: 'adhoc', icon: 'file', label: 'add.reports.adhoc', when: (a) => a.can('changeStatus') },
    ],
  },
  fin: {
    icon: 'coins',
    title: 'nav.finance',
    short: 'nav.short.fin',
    desc: 'nav.desc.fin',
    tabs: [
      { id: 'all', icon: 'list', label: 'tab.fin.all' },
      { id: 'tax', icon: 'send', label: 'tab.fin.tax', when: taxVis },
      { id: 'fee', icon: 'coins', label: 'tab.fin.fee', when: feeVis },
      {
        id: 'proj',
        icon: 'briefcase',
        label: 'tab.fin.proj',
        when: (a) => feeVis(a) || a.can('projects'),
      },
      { id: 'wo', icon: 'gift', label: 'tab.fin.wo', when: taxVis },
      { id: 'journal', icon: 'wallet', label: 'tab.fin.journal', when: taxVis },
    ],
    add: [
      { id: 'income', icon: 'wallet', label: 'add.fin.income', when: taxVis },
      { id: 'service', icon: 'coins', label: 'add.fin.service', when: (a) => a.can('projects') },
    ],
  },
  projects: {
    icon: 'briefcase',
    title: 'nav.projects',
    short: 'nav.short.projects',
    desc: 'nav.desc.projects',
    tabs: [
      { id: 'active', icon: 'briefcase', label: 'tab.projects.active' },
      { id: 'all', icon: 'list', label: 'tab.projects.all' },
      { id: 'mine', icon: 'user', label: 'tab.projects.mine' },
    ],
    add: [
      {
        id: 'project',
        icon: 'briefcase',
        label: 'add.projects.project',
        when: (a) => a.can('projects'),
      },
    ],
  },
  kpi: {
    icon: 'gauge',
    title: 'nav.indicators',
    short: 'nav.short.kpi',
    desc: 'nav.desc.kpi',
    tabs: [
      { id: 'month', icon: 'edit', label: 'tab.kpi.month' },
      { id: 'grid', icon: 'table', label: 'tab.kpi.grid' },
      { id: 'period', icon: 'chart', label: 'tab.kpi.period' },
      { id: 'missing', icon: 'alert', label: 'tab.kpi.missing' },
      { id: 'setup', icon: 'sliders', label: 'tab.kpi.setup', when: (a) => a.can('indSetup') },
    ],
    add: [
      {
        id: 'indicator',
        icon: 'gauge',
        label: 'add.kpi.indicator',
        when: (a) => a.can('indSetup'),
      },
      {
        id: 'excel',
        icon: 'upload',
        label: 'add.kpi.excel',
        sub: 'add.kpi.excel.sub',
        separate: true,
        when: (a) => a.can('kpiImport'),
      },
    ],
  },
  tasks: {
    icon: 'task',
    title: 'nav.tasks',
    short: 'nav.short.tasks',
    desc: 'nav.desc.tasks',
    tabs: [
      { id: 'mine', icon: 'user', label: 'tab.tasks.mine' },
      { id: 'byme', icon: 'send', label: 'tab.tasks.byme', when: (a) => a.can('tasksCreate') },
      { id: 'all', icon: 'list', label: 'tab.tasks.all', when: (a) => a.can('tasksAll') },
      { id: 'overdue', icon: 'alert', label: 'tab.tasks.overdue' },
      // «Повторы» (доработки 28.11.2026, блок 4, пункт 3; прототип `taskTabs`) — тем, кто ставит задачи.
      {
        id: 'series',
        icon: 'repeat',
        label: 'tab.tasks.series',
        when: (a) => a.can('tasksCreate'),
      },
      // «Календарь» (доработки 29.11.2026, блок 11; прототип `taskTabs`: `cal`) — всем, последней.
      { id: 'cal', icon: 'calendar', label: 'tab.tasks.cal' },
    ],
    add: [{ id: 'task', icon: 'task', label: 'add.tasks.task', when: (a) => a.can('tasksCreate') }],
  },
  files: {
    icon: 'folder',
    title: 'nav.files',
    short: 'nav.short.files',
    desc: 'nav.desc.files',
    // Прототип v112 `filesTabs`: вкладки — только при «Странице контрагента по ссылке».
    tabs: [
      { id: 'all', icon: 'folder', label: 'files.tab.all', when: (a) => a.feature('cppage') },
      { id: 'sent', icon: 'upload', label: 'files.tab.sent', when: (a) => a.feature('cppage') },
    ],
    add: [
      {
        id: 'upload',
        icon: 'upload',
        label: 'add.files.upload',
        when: (a) => a.can('filesUpload'),
      },
    ],
  },
  staff: {
    icon: 'users',
    title: 'nav.staff',
    short: 'nav.short.staff',
    desc: 'nav.desc.staff',
    tabs: [
      { id: 'list', icon: 'users', label: 'tab.staff.list' },
      { id: 'roles', icon: 'shield', label: 'tab.staff.roles', when: (a) => a.can('staff') },
      {
        id: 'bonus',
        icon: 'gift',
        label: 'tab.staff.bonus',
        // Прототип v84: «Бонусы» — с правом «Сотрудники и роли» или «Списывать остаток в бонус». Раздел
        // «Остатки контрагентов» внутри — только тому, кто видит деньги контрагентов (docs/deviations.md
        // п. В-29): его показывает ответ `GET /api/bonuses/summary`.
        when: (a) => a.can('staff') || a.can('bonus'),
      },
    ],
    add: [
      { id: 'employee', icon: 'user', label: 'add.staff.employee', when: (a) => a.can('staff') },
      { id: 'role', icon: 'shield', label: 'add.staff.role', when: (a) => a.can('staff') },
      // Доработки 20.12.2026, П6 (прототип v214 staffAdd, `pfAskOk`): только владелец организации.
      {
        id: 'photoAsk',
        icon: 'bell',
        label: 'add.staff.photo_ask',
        sub: 'add.staff.photo_ask.sub',
        when: (a) => a.can('staff') && !!a.owner && !a.admin,
      },
    ],
  },
  dicts: {
    icon: 'book',
    title: 'nav.dicts',
    short: 'nav.short.dicts',
    desc: 'nav.desc.dicts',
    tabs: [
      { id: 'types', icon: 'file', label: 'tab.dicts.types' },
      // «Производственный календарь» (доработки 23.12.2026, П2; прототип v215 registry.js).
      { id: 'cal', icon: 'calendar', label: 'tab.dicts.cal' },
      { id: 'platform', icon: 'lock', label: 'tab.dicts.platform' },
    ],
    add: [
      {
        id: 'catalog',
        icon: 'plus',
        label: 'add.dicts.catalog',
        separate: true,
        tabs: ['types', 'platform'],
        when: (a) => a.can('dicts'),
      },
      // У календаря — пунктом меню, а не отдельной кнопкой (прототип v215 `btn:S.tab!=='cal'`).
      {
        id: 'catalog',
        icon: 'plus',
        label: 'add.dicts.catalog',
        tabs: ['cal'],
        when: (a) => a.can('dicts'),
      },
      { id: 'request', icon: 'send', label: 'add.dicts.request' },
      { id: 'mine', icon: 'list', label: 'add.dicts.mine' },
    ],
  },
  org: {
    icon: 'landmark',
    title: 'nav.org',
    short: 'nav.short.org',
    desc: 'nav.desc.org',
    // «Подписка» — только владельцу; при закрытом доступе у него только она (прототип v154 `orgTabs`).
    tabs: [
      { id: 'main', icon: 'landmark', label: 'tab.org.main', when: subOpen },
      { id: 'policy', icon: 'sliders', label: 'tab.org.policy', when: subOpen },
      { id: 'settings', icon: 'gauge', label: 'tab.org.settings', when: subOpen },
      // «Сайт» (доработки 20.12.2026, сайт П3–П6; прототип v212 `orgTabs`): функция «Сайт» и право «Управлять сайтом».
      {
        id: 'site',
        icon: 'globe',
        label: 'tab.org.site',
        when: (a) => subOpen(a) && a.feature('site') && a.can('siteEdit'),
      },
      // «Журнал ИИ» (доработки 25.12.2026, П7; прототип v221 `orgTabs`): только владельцу.
      {
        id: 'ailog',
        icon: 'history',
        label: 'tab.org.ailog',
        when: (a) => subOpen(a) && !!a.owner && !a.admin,
      },
      { id: 'sub', icon: 'wallet', label: 'tab.org.sub', when: subOwner },
    ],
  },
  kb: {
    icon: 'grad',
    title: 'kb.title',
    short: 'nav.short.kb',
    desc: 'nav.desc.kb',
    tabs: [
      { id: 'level', icon: 'grad', label: 'tab.kb.level' },
      { id: 'lessons', icon: 'list', label: 'tab.kb.lessons' },
      { id: 'arts', icon: 'book', label: 'tab.kb.arts' },
      // Видео платформы (решение заказчика 08.11.2026, прототип v79 kbTabs).
      { id: 'video', icon: 'film', label: 'tab.kb.video' },
      { id: 'news', icon: 'bell', label: 'tab.kb.news' },
      { id: 'team', icon: 'users', label: 'tab.kb.team', when: (a) => a.can('kbLevels') },
      { id: 'vviews', icon: 'eye', label: 'tab.kb.vviews', when: (a) => a.can('kbLevels') },
    ],
  },
  accounts: {
    icon: 'user',
    title: 'nav.accounts',
    short: 'nav.short.accounts',
    desc: 'nav.desc.accounts',
  },
  orgs: {
    icon: 'building',
    title: 'nav.organizations',
    short: 'nav.short.orgs',
    desc: 'nav.desc.orgs',
    // «Заявки» — заявки с лендинга, счётчик новых (прототип core/registry.js, задача #165).
    tabs: [
      { id: 'list', icon: 'building', label: 'tab.orgs.list' },
      { id: 'act', icon: 'chart', label: 'tab.orgs.act' },
      { id: 'leads', icon: 'send', label: 'tab.orgs.leads' },
      // «Сайты организаций» (сайт П7): снять с публикации, разрешить, жалобы, шаблоны.
      { id: 'sites', icon: 'globe', label: 'tab.orgs.sites' },
      // «Подписки» — чеков на проверке (доработки 20.11.2026, блок 6; прототип `count: subWaitN()`).
      { id: 'subs', icon: 'wallet', label: 'tab.orgs.subs' },
    ],
    add: [{ id: 'org', icon: 'building', label: 'add.orgs.org' }],
  },
  // «Запросы» (доработки 28.11.2026: запросы пользователей, блок 6; прототип v169 `reqAdmTabs`):
  // запросы пользователей организаций, счётчики — у «Новые» и «В работе»; добавлять нечего.
  reqs: {
    icon: 'msg',
    title: 'nav.reqs',
    short: 'nav.short.reqs',
    desc: 'nav.desc.reqs',
    tabs: [
      { id: 'new', icon: 'circle', label: 'tab.reqs.new' },
      { id: 'work', icon: 'clock', label: 'tab.reqs.work' },
      { id: 'wait', icon: 'msg', label: 'tab.reqs.wait' },
      { id: 'closed', icon: 'check', label: 'tab.reqs.closed' },
      { id: 'all', icon: 'list', label: 'tab.reqs.all' },
    ],
  },
  // «Файлы» (доработки 20.11.2026, пакет 2, блок 3; прототип v154): хранилище платформы, добавлять нечего.
  afiles: {
    icon: 'folder',
    title: 'nav.afiles',
    short: 'nav.short.afiles',
    desc: 'nav.desc.afiles',
    tabs: [
      { id: 'store', icon: 'db', label: 'tab.afiles.store' },
      { id: 'all', icon: 'folder', label: 'tab.afiles.all' },
      { id: 'check', icon: 'alert', label: 'tab.afiles.check' },
    ],
  },
  // «Витрина данных» (доработки 20.11.2026: Витрина данных; прототип v155 dmTabs, dmAdd): «Вывод»,
  // «Шаблоны» (у Админки — список шаблонов, у организации — каталог), «API Токены» (Админка или право
  // «Управлять API-токенами»), «Журнал запросов» (только Админка).
  dm: {
    icon: 'table',
    title: 'nav.dm',
    short: 'nav.short.dm',
    desc: 'nav.desc.dm',
    orgDesc: 'nav.desc.dm_org',
    tabs: [
      { id: 'out', icon: 'table', label: 'tab.dm.out' },
      { id: 'tpl', icon: 'layers', label: 'tab.dm.tpl' },
      { id: 'tok', icon: 'key', label: 'tab.dm.tok', when: (a) => a.admin || a.can('dmTokens') },
      // «Ссылки» на дашборды (доработки 11.12.2026: дашборды, блоки 5 и 6) — право «Выдавать ссылки на
      // дашборды»; у Админки — ссылки всех организаций (прототип `dmTabs`).
      { id: 'lnk', icon: 'link', label: 'tab.dm.lnk', when: (a) => a.admin || a.can('dmLinks') },
      { id: 'log', icon: 'history', label: 'tab.dm.log', when: (a) => a.admin },
      // Консоль запросов (доработки 27.11.2026: консоль запросов, этап 1, П4) — только Админка.
      { id: 'con', icon: 'code', label: 'tab.dm.con', when: (a) => a.admin },
    ],
    add: [
      { id: 'tpl', icon: 'layers', label: 'add.dm.tpl', when: (a) => a.admin },
      // В демо-организации «Токена» нет (прототип v155 `dmAdd`: `!dmDemo()`): о демо «кто я» говорит
      // владельцу статусом подписки; сотруднику с правом в демо (в стандартных ролях его нет) отвечает
      // отказом окно (docs/deviations.md п. И-16).
      {
        id: 'tok',
        icon: 'key',
        label: 'add.dm.tok',
        when: (a) => a.admin || (a.can('dmTokens') && a.subscription?.status !== 'demo'),
      },
      {
        id: 'lnk',
        icon: 'link',
        label: 'add.dm.lnk',
        when: (a) => !a.admin && a.can('dmLinks') && a.subscription?.status !== 'demo',
      },
      { id: 'ask', icon: 'send', label: 'add.dm.ask', when: (a) => !a.admin },
    ],
  },
  // «Управленческий учёт» (доработки 01.01.2027; прототип v229 `maTabs`, `maAdd`): «Зарплата» — право «Видеть
  // зарплату всех», остальные вкладки — «Видеть деньги и отчёты фирмы»; у каждой вкладки своё «+ Добавить».
  ma: {
    icon: 'scale',
    title: 'nav.mgmt',
    short: 'nav.short.ma',
    desc: 'nav.desc.ma',
    tabs: [
      { id: 'main', icon: 'home', label: 'tab.ma.main', when: (a) => a.can('maView') },
      {
        id: 'ops',
        icon: 'list',
        label: 'tab.ma.ops',
        when: (a) => a.can('maView'),
        subs: ['all', 'in', 'out', 'tr'],
      },
      {
        id: 'pay',
        icon: 'users',
        label: 'tab.ma.pay',
        when: (a) => a.can('payView'),
        subs: ['over', 'docs', 'pays', 'time', 'reps', 'ppl'],
      },
      { id: 'cal', icon: 'calendar', label: 'tab.ma.cal', when: (a) => a.can('maView') },
      { id: 'debt', icon: 'scale', label: 'tab.ma.debt', when: (a) => a.can('maView') },
      { id: 'rep', icon: 'chart', label: 'tab.ma.rep', when: (a) => a.can('maView') },
      { id: 'close', icon: 'lock', label: 'tab.ma.close', when: (a) => a.can('maView') },
      {
        id: 'dict',
        icon: 'book',
        label: 'tab.ma.dict',
        when: (a) => a.can('maView'),
        subs: ['sup', 'cats', 'accs'],
      },
    ],
    add: [
      {
        id: 'income',
        icon: 'dn',
        label: 'add.ma.income',
        sub: 'add.ma.income.sub',
        tabs: ['ops', 'ops-in'],
        when: (a) => a.can('maEdit') || a.can('payRun'),
      },
      {
        id: 'expense',
        icon: 'up',
        label: 'add.ma.expense',
        sub: 'add.ma.expense.sub',
        tabs: ['ops', 'ops-out'],
        when: (a) => a.can('maEdit') || a.can('payRun'),
      },
      {
        id: 'transfer',
        icon: 'repeat',
        label: 'add.ma.transfer',
        tabs: ['ops', 'ops-tr'],
        when: (a) => a.can('maEdit'),
      },
      {
        id: 'doc',
        icon: 'file',
        label: 'add.ma.doc',
        tabs: ['pay', 'pay-docs'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'list',
        icon: 'wallet',
        label: 'add.ma.list',
        sub: 'add.ma.list.sub',
        tabs: ['pay', 'pay-pays'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'advance',
        icon: 'wallet',
        label: 'add.ma.advance',
        tabs: ['pay-pays'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'prem',
        icon: 'star',
        label: 'add.ma.prem',
        tabs: ['pay', 'pay-docs'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'absence',
        icon: 'calendar',
        label: 'add.ma.absence',
        tabs: ['pay', 'pay-docs', 'pay-time'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'corr',
        icon: 'edit',
        label: 'add.ma.corr',
        sub: 'add.ma.corr.sub',
        tabs: ['pay-docs'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'employee',
        icon: 'user',
        label: 'add.ma.employee',
        sub: 'add.ma.employee.sub',
        tabs: ['pay-ppl'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'worker',
        icon: 'users',
        label: 'add.ma.worker',
        sub: 'add.ma.worker.sub',
        tabs: ['pay-ppl'],
        when: (a) => a.can('payRun'),
      },
      {
        id: 'plan',
        icon: 'calendar',
        label: 'add.ma.plan',
        sub: 'add.ma.plan.sub',
        tabs: ['cal'],
        when: (a) => a.can('maEdit'),
      },
      {
        id: 'bill',
        icon: 'briefcase',
        label: 'add.ma.bill',
        sub: 'add.ma.bill.sub',
        tabs: ['cal', 'debt'],
        when: (a) => a.can('maEdit'),
      },
      {
        id: 'loan',
        icon: 'landmark',
        label: 'add.ma.loan',
        tabs: ['debt'],
        when: (a) => a.can('maEdit'),
      },
      {
        id: 'closing',
        icon: 'lock',
        label: 'add.ma.closing',
        tabs: ['close'],
        when: (a) => a.can('maClose'),
      },
      {
        id: 'supplier',
        icon: 'briefcase',
        label: 'add.ma.supplier',
        tabs: ['dict'],
        when: (a) => a.can('maEdit'),
      },
      {
        id: 'category',
        icon: 'list',
        label: 'add.ma.category',
        tabs: ['dict-cats'],
        when: (a) => a.can('maEdit'),
      },
    ],
    // Разделы вкладок и прежние адреса (прототип `MA_OLD`).
    alias: {
      'ops-in': { tab: 'ops', sub: 'in' },
      'ops-out': { tab: 'ops', sub: 'out' },
      'ops-tr': { tab: 'ops', sub: 'tr' },
      'pay-docs': { tab: 'pay', sub: 'docs' },
      'pay-pays': { tab: 'pay', sub: 'pays' },
      'pay-time': { tab: 'pay', sub: 'time' },
      'pay-reps': { tab: 'pay', sub: 'reps' },
      'pay-ppl': { tab: 'pay', sub: 'ppl' },
      'dict-cats': { tab: 'dict', sub: 'cats' },
      money: { tab: 'main' },
      exp: { tab: 'cal' },
    },
  },
  // Способы добавления содержимого «Базы знаний» зависят от вкладки — придут с его экраном (поток Д).
  pdicts: {
    icon: 'book',
    title: 'nav.platform_dicts',
    short: 'nav.short.pdicts',
    desc: 'nav.desc.pdicts',
    // Группы — как раздел `dictGroups` справочников платформы (прототип pdTabs).
    tabs: [
      { id: 'types', icon: 'file', label: 'tab.pdicts.types', group: G.taxes },
      { id: 'taxes', icon: 'coins', label: 'tab.pdicts.taxes', group: G.taxes },
      { id: 'acts', icon: 'book', label: 'tab.pdicts.acts', group: G.taxes },
      // «Среднемесячная зарплата» (доработки 04.12.2026, прототип v192 pdTabs).
      { id: 'smz', icon: 'coins', label: 'tab.pdicts.smz', group: G.taxes },
      { id: 'bases', icon: 'tag', label: 'tab.pdicts.bases', group: G.taxes },
      { id: 'regimes', icon: 'tag', label: 'tab.pdicts.regimes', group: G.regimes },
      { id: 'benefits', icon: 'star', label: 'tab.pdicts.benefits', group: G.regimes },
      { id: 'gked', icon: 'list', label: 'tab.pdicts.gked', group: G.classes },
      { id: 'forms', icon: 'building', label: 'tab.pdicts.forms', group: G.classes },
      { id: 'phones', icon: 'globe', label: 'tab.pdicts.phones', group: G.classes },
      { id: 'organs', icon: 'landmark', label: 'tab.pdicts.organs', group: G.organs },
      { id: 'ugns', icon: 'landmark', label: 'tab.pdicts.ugns', group: G.organs },
      { id: 'banks', icon: 'wallet', label: 'tab.pdicts.banks', group: G.organs },
      // «БИК банков» (доработки 19.12.2026, П5; прототип v107 pdTabs).
      { id: 'bik', icon: 'list', label: 'tab.pdicts.bik', group: G.organs },
      { id: 'calendar', icon: 'calendar', label: 'tab.pdicts.calendar', group: G.system },
      { id: 'statuses', icon: 'ok', label: 'tab.pdicts.statuses', group: G.system },
      { id: 'cats', icon: 'tag', label: 'tab.pdicts.cats', group: G.system },
      { id: 'reasons', icon: 'calendar', label: 'tab.pdicts.reasons', group: G.system },
      { id: 'roletpl', icon: 'users', label: 'tab.pdicts.roletpl', group: G.system },
      { id: 'perms', icon: 'shield', label: 'tab.pdicts.perms', group: G.system },
      { id: 'templates', icon: 'chat', label: 'tab.pdicts.templates', group: G.system },
      { id: 'loads', icon: 'history', label: 'tab.pdicts.loads', group: G.service },
      { id: 'requests', icon: 'send', label: 'tab.pdicts.requests', group: G.service },
    ],
    // Способы добавления — по вкладке (прототип pdAdd); вкладки других частей задачи добавят свои.
    add: [
      { id: 'type', icon: 'file', label: 'pdicts.add.type', tabs: ['types'] },
      { id: 'act', icon: 'plus', label: 'pdicts.law.act_add', tabs: ['acts'] },
      // Запись и ставка взноса ИП за себя (прототип v192 pdAdd `smz`).
      { id: 'smz_wage', icon: 'plus', label: 'pdicts.smz.add_wage', tabs: ['smz'] },
      { id: 'smz_rate', icon: 'plus', label: 'pdicts.smz.add_rate', tabs: ['smz'] },
      { id: 'base', icon: 'plus', label: 'pdicts.add.base', tabs: ['bases'] },
      { id: 'regime', icon: 'plus', label: 'pdicts.add.regime', tabs: ['regimes'] },
      { id: 'benefit', icon: 'plus', label: 'pdicts.add.benefit', tabs: ['benefits'] },
      { id: 'gked', icon: 'plus', label: 'pdicts.gked.add', tabs: ['gked'] },
      {
        id: 'value',
        icon: 'plus',
        label: 'pdicts.add.value',
        tabs: ['forms', 'organs', 'banks', 'cats', 'reasons'],
      },
      { id: 'phone', icon: 'globe', label: 'pdicts.add.phone', tabs: ['phones'] },
      { id: 'ugns', icon: 'landmark', label: 'pdicts.add.ugns', tabs: ['ugns'] },
      { id: 'bik', icon: 'plus', label: 'pdicts.add.bik', tabs: ['bik'] },
      // Прототип v215 pdAdd `calendar`: файл года, особый день, копирование.
      {
        id: 'calendar_file',
        icon: 'upload',
        label: 'pdicts.add.calendar_file',
        tabs: ['calendar'],
      },
      {
        id: 'calendar_day',
        icon: 'calendar',
        label: 'pdicts.add.calendar_day',
        tabs: ['calendar'],
      },
      {
        id: 'calendar_copy',
        icon: 'copy',
        label: 'pdicts.add.calendar_copy',
        tabs: ['calendar'],
      },
      // «Выгрузить» и «Загрузить» (задача 2.37, прототип pdAdd `io`) — у справочников значений и
      // календаря.
      {
        id: 'io_export',
        icon: 'download',
        label: 'pdicts.add.io_export',
        tabs: IO_TABS,
        sep: true,
      },
      { id: 'io_import', icon: 'upload', label: 'pdicts.add.io_import', tabs: IO_TABS },
      // Ссылки на закон одной таблицей (прототип v181 pdAdd `acts`).
      { id: 'law_export', icon: 'download', label: 'pdicts.law.add_export', tabs: ['acts'] },
      { id: 'law_import', icon: 'upload', label: 'pdicts.law.add_import', tabs: ['acts'] },
    ],
  },
  l10n: {
    icon: 'globe',
    title: 'nav.l10n',
    short: 'nav.short.l10n',
    desc: 'nav.desc.l10n',
  },
  kbadm: {
    icon: 'layers',
    title: 'nav.kb_content',
    short: 'nav.short.kbadm',
    desc: 'nav.desc.kbadm',
    // «Материалы» (доработки 29.11.2026, блок 6; прототип v170 kbAdmTabs): 6 вкладок в порядке «Базы
    // знаний» пользователя; «Показы» — разделом «Уроков», «Просмотры видео» — разделом «Видео».
    tabs: [
      {
        id: 'steps',
        icon: 'list',
        label: 'tab.kbadm.steps',
        group: 'tab.kbadm.group.learn',
        subs: ['steps', 'shows'],
      },
      { id: 'levels', icon: 'grad', label: 'tab.kbadm.levels', group: 'tab.kbadm.group.learn' },
      { id: 'arts', icon: 'book', label: 'tab.kbadm.arts', group: 'tab.kbadm.group.pub' },
      {
        id: 'video',
        icon: 'film',
        label: 'tab.kbadm.video',
        group: 'tab.kbadm.group.pub',
        subs: ['list', 'views'],
      },
      { id: 'news', icon: 'bell', label: 'tab.kbadm.news', group: 'tab.kbadm.group.pub' },
      // Подсказки и обучение на странице контрагента (доработки 15.11.2026, прототип v120).
      { id: 'cppage', icon: 'building', label: 'tab.kbadm.cppage', group: 'tab.kbadm.group.cps' },
    ],
    alias: { shows: { tab: 'steps', sub: 'shows' }, vviews: { tab: 'video', sub: 'views' } },
    // У каждой вкладки — своё (прототип kbAdmAdd), у «Уровней» — ничего; «Выгрузить» и «Загрузить» —
    // шаги, показы, статьи и новости (задача 2.39).
    add: [
      { id: 'step', icon: 'plus', label: 'add.kbadm.step', tabs: ['steps'] },
      { id: 'show', icon: 'play', label: 'add.kbadm.show', tabs: ['shows'] },
      // «Вопрос» и «Слово» — на всей вкладке, выбор переключает раздел.
      // ОТКЛОНЕНИЕ: docs/deviations.md#К-16
      { id: 'cph_faq', icon: 'help', label: 'add.kbadm.cph_faq', tabs: ['cppage'] },
      { id: 'cph_word', icon: 'book', label: 'add.kbadm.cph_word', tabs: ['cppage'] },
      { id: 'art', icon: 'book', label: 'add.kbadm.art', tabs: ['arts'] },
      { id: 'news', icon: 'bell', label: 'add.kbadm.news', tabs: ['news'] },
      { id: 'video', icon: 'film', label: 'add.kbadm.video', tabs: ['video'] },
      {
        id: 'io_export',
        icon: 'download',
        label: 'pdicts.add.io_export',
        tabs: KBADM_IO_TABS,
        sep: true,
      },
      { id: 'io_import', icon: 'upload', label: 'pdicts.add.io_import', tabs: KBADM_IO_TABS },
    ],
  },
  // «Документация платформы» (доработки 29.11.2026, блоки 1–5; прототип v170 tdTabs): только
  // просмотр, добавлять нечего; прежняя «Схема базы» — «Таблицы».
  tdocs: {
    icon: 'db',
    title: 'nav.tdocs',
    short: 'nav.short.tdocs',
    desc: 'nav.desc.tdocs',
    tabs: [
      { id: 'about', icon: 'info', label: 'tab.tdocs.about', group: 'tab.tdocs.group.platform' },
      { id: 'mods', icon: 'layers', label: 'tab.tdocs.mods', group: 'tab.tdocs.group.platform' },
      { id: 'tables', icon: 'table', label: 'tab.tdocs.tables', group: 'tab.tdocs.group.db' },
      { id: 'erd', icon: 'db', label: 'tab.tdocs.erd', group: 'tab.tdocs.group.db' },
      { id: 'enums', icon: 'list', label: 'tab.tdocs.enums', group: 'tab.tdocs.group.db' },
      { id: 'base', icon: 'book', label: 'tab.tdocs.base', group: 'tab.tdocs.group.db' },
      { id: 'api', icon: 'code', label: 'tab.tdocs.api', group: 'tab.tdocs.group.dev' },
    ],
    alias: { db: { tab: 'tables' } },
  },
  // «Запуски» (прототип v132): только просмотр, добавлять нечего.
  runs: {
    icon: 'clock',
    title: 'nav.runs',
    short: 'nav.short.runs',
    desc: 'nav.desc.runs',
    tabs: [
      { id: 'jobs', icon: 'list', label: 'tab.runs.jobs' },
      { id: 'runs', icon: 'history', label: 'tab.runs.runs' },
    ],
  },
  // «ИИ» (доработки 25.12.2026, П12; прототип v221): только просмотр и настройки, добавлять нечего.
  ai: {
    icon: 'spark',
    title: 'nav.ai',
    short: 'nav.short.ai',
    desc: 'nav.desc.ai',
    tabs: [
      { id: 'conn', icon: 'link', label: 'tab.ai.conn' },
      { id: 'log', icon: 'history', label: 'tab.ai.log' },
      { id: 'acc', icon: 'shield', label: 'tab.ai.acc' },
    ],
  },
  tg: {
    icon: 'tg',
    title: 'nav.telegram',
    short: 'nav.short.tg',
    desc: 'nav.desc.tg',
    tabs: [
      { id: 'log', icon: 'list', label: 'tab.tg.log' },
      { id: 'bot', icon: 'tg', label: 'tab.tg.bot' },
      { id: 'cast', icon: 'send', label: 'tab.tg.cast' },
    ],
    add: [{ id: 'cast', icon: 'send', label: 'add.tg.cast' }],
  },
};

/**
 * Четыре основных модуля нижней панели телефона (прототип core/session.js BNAV; ТЗ «Мобильная
 * навигация»): у организации и у администратора платформы свои.
 */
export const BOTTOM_NAV = {
  business: ['home', 'cps', 'reports', 'tasks'],
  admin: ['accounts', 'orgs', 'pdicts', 'tg'],
} as const satisfies Record<'business' | 'admin', readonly MenuModuleId[]>;

/**
 * Модули меню на телефоне: внизу — основные, на которые есть право (основной модуль без права просто
 * не показывается), в «Других модулях» — все остальные, в порядке меню.
 */
export function phoneModules(
  modules: readonly MenuModuleId[],
  admin: boolean,
): { bottom: MenuModuleId[]; other: MenuModuleId[] } {
  const main: readonly MenuModuleId[] = BOTTOM_NAV[admin ? 'admin' : 'business'];
  return {
    bottom: modules.filter((m) => main.includes(m)),
    other: modules.filter((m) => !main.includes(m)),
  };
}

/** Адрес страниц за входом: /app/<модуль>/<вкладка> (адреса `app` нет среди адресов организаций). */
export const APP_PATH = '/app';

export function isModuleId(id: string): id is MenuModuleId {
  return Object.hasOwn(MODULES, id);
}

/** Описание модуля под заголовком: у организации — своё, если оно есть (прототип: BIZ и ADM). */
export function moduleDesc(id: MenuModuleId, access: ShellAccess): UiTextKey {
  const def: ModuleDef = MODULES[id];
  return !access.admin && def.orgDesc ? def.orgDesc : def.desc;
}

/** Вкладки модуля, которые видит вошедший, по порядку. */
export function visibleTabs(id: MenuModuleId, access: ShellAccess): readonly TabDef[] {
  return (MODULES[id].tabs ?? []).filter((t) => !t.when || t.when(access));
}

/**
 * Способы добавления, на которые есть право, на вкладке `tabId`; пусто — кнопки «+ Добавить» нет.
 */
export function addActions(
  id: MenuModuleId,
  access: ShellAccess,
  tabId: string | null = null,
): readonly AddDef[] {
  return (MODULES[id].add ?? []).filter(
    (a) => (!a.when || a.when(access)) && (!a.tabs || (tabId !== null && a.tabs.includes(tabId))),
  );
}

/** Разделы вкладки (`TabDef.subs`); у вкладки без разделов — пусто. */
export function tabSubs(id: MenuModuleId, tabId: string | null): readonly string[] {
  return (MODULES[id].tabs ?? []).find((t) => t.id === tabId)?.subs ?? [];
}

/**
 * Часть экрана для «+ Добавить» и «Статистики»: раздел вкладки, который был отдельной вкладкой
 * (`alias`), — её прежнее имя («Уроки» → «Показы» — `shows`); иначе — сама вкладка.
 */
export function tabPart(id: MenuModuleId, tabId: string | null, sub: string | null): string | null {
  const subs = tabSubs(id, tabId);
  if (!subs.length || !sub || sub === subs[0] || !subs.includes(sub)) return tabId;
  const hit = Object.entries(MODULES[id].alias ?? {}).find(
    ([, a]) => a.tab === tabId && a.sub === sub,
  );
  return hit ? hit[0] : tabId;
}

export function tabHref(moduleId: MenuModuleId, tabId: string): string {
  return `${APP_PATH}/${moduleId}/${tabId}`;
}

/** Адрес модуля — сразу на первой видимой вкладке. */
export function moduleHref(id: MenuModuleId, access: ShellAccess): string {
  const first = visibleTabs(id, access)[0];
  return first ? tabHref(id, first.id) : `${APP_PATH}/${id}`;
}

/** Модуль и вкладка из адреса страницы: /app/reports/week → reports, week. */
export function parseAppPath(pathname: string): { moduleId: string | null; tabId: string | null } {
  const [, base, moduleId, tabId] = pathname.split('/');
  if (`/${base}` !== APP_PATH) return { moduleId: null, tabId: null };
  return { moduleId: moduleId || null, tabId: tabId || null };
}

/**
 * Куда вести по адресу: модуль, которого нет в меню вошедшего, — на первый модуль меню; вкладка,
 * которой нет или которая не видна, — на её `fallback` или первую видимую (как route() прототипа).
 */
export function resolveAppRoute(
  me: MeResponse,
  moduleId: string | undefined,
  tabPath: readonly string[] | undefined,
): { moduleId: MenuModuleId; tabId: string | null } | { redirect: string } {
  const access = shellAccess(me);
  const allowed = me.modules.find((m) => m === moduleId);
  if (!allowed) {
    const first = me.modules[0];
    return { redirect: first ? moduleHref(first, access) : '/login' };
  }
  const tabs = visibleTabs(allowed, access);
  const tabId = tabPath?.[0];
  if (tabs.length === 0) {
    return tabPath && tabPath.length > 0
      ? { redirect: `${APP_PATH}/${allowed}` }
      : { moduleId: allowed, tabId: null };
  }
  if (tabPath?.length === 1 && tabs.some((t) => t.id === tabId)) {
    return { moduleId: allowed, tabId: tabId! };
  }
  const alias = tabPath?.length === 1 ? MODULES[allowed].alias?.[tabId!] : undefined;
  if (alias && tabs.some((t) => t.id === alias.tab)) {
    const sub = alias.sub ? `?sub=${encodeURIComponent(alias.sub)}` : '';
    return { redirect: `${tabHref(allowed, alias.tab)}${sub}` };
  }
  const fallback = (MODULES[allowed].tabs ?? []).find((t) => t.id === tabId)?.fallback;
  const to = tabs.find((t) => t.id === fallback) ?? tabs[0]!;
  return { redirect: tabHref(allowed, to.id) };
}

/**
 * Куда перевести адрес программы до показа (первая загрузка страницы): `/app` — первый модуль меню,
 * модуль не из меню или неизвестная вкладка — доступные, как у страницы модуля. Макет программы
 * решает это сам: экраны он рисует только после словаря (`ProgramTexts`, аудит 06.12.2026, Н-60), и
 * переход страницы модуля сработал бы уже в браузере — без ответа 307 и с потерей `#…` адреса. Переходы
 * внутри программы по-прежнему проверяет страница модуля.
 */
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Ссылка из ответа ИИ ведёт на любую страницу программы: номер предложения (`?ai=`) переход не теряет. */
function withAiParam(href: string | null, path: string | null): string | null {
  const ai = linkedRecordId(
    new URLSearchParams((path ?? '').split('#')[0]!.split('?')[1] ?? '').get('ai'),
  );
  return href && ai ? `${href}?ai=${ai}` : href;
}

export const appPathRedirect = (me: MeResponse, path: string | null): string | null =>
  withAiParam(pathRedirect(me, path), path);

function pathRedirect(me: MeResponse, path: string | null): string | null {
  const pathname = (path ?? '').split(/[?#]/)[0]!;
  if (pathname === '/app' || pathname === '/app/') {
    const first = me.modules[0];
    return first ? moduleHref(first, shellAccess(me)) : null;
  }
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'app' || parts.length < 2) return null;
  const route = resolveAppRoute(me, decodePart(parts[1]!), parts.slice(2).map(decodePart));
  return 'redirect' in route ? route.redirect : null;
}
