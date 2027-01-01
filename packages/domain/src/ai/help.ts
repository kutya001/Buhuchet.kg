import type { BusinessModuleId } from '../org/modules';
import { MENU_MODULES } from '../org/modules';
import type { Feature, PermissionId } from '../roles/permissions';

/*
 * Карта экранов для вопросов о самой платформе (доработки 25.12.2026, П10; прототип v221 `AI_PLACES`,
 * `aiMap`, `aiHelp`): где что находится, какое право нужно и какая статья об этом. Окна и настройки — списком
 * ниже, модули и вкладки — те же, что в меню: `HELP_TABS` сверяет с оболочкой тест `apps/web`
 * (`shell/help-map.test.ts`), а каждую ссылку открывает `e2e/ai-admin.spec.ts`. Тексты — `ai.map.<id>.p` и `.x`.
 */

/** Что открыть поверх экрана: «Мой профиль», «Мой ИИ» в нём и его журнал, «Мои запросы». */
export type HelpWindow = 'profile' | 'ai' | 'ai_log' | 'requests';

export interface HelpPlace {
  id: string;
  /** Слова, по которым место находят. */
  words: string;
  module: BusinessModuleId;
  tab: string;
  article: string;
  open?: HelpWindow;
  permission?: PermissionId;
  feature?: Feature;
  /** Экран только владельца организации. */
  owner?: true;
}

export const HELP_PLACES: readonly HelpPlace[] = [
  {
    id: 'debtors',
    words: 'долг должен должники задолженность обслуживание оплата клиент кто',
    module: 'cps',
    tab: 'debtors',
    article: 'a10',
    permission: 'fee',
    feature: 'fee',
  },
  {
    id: 'cp_page',
    words: 'страница контрагента ссылка код включить клиент',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'cpPage',
    feature: 'cppage',
  },
  {
    id: 'cp_telegram',
    words: 'telegram телеграм клиент контрагент подключить',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'cpPage',
    feature: 'cppage',
  },
  {
    id: 'my_telegram',
    words: 'telegram телеграм бот привязать свой напоминания мой',
    module: 'home',
    tab: 'today',
    article: 'a4',
    open: 'profile',
  },
  {
    id: 'password',
    words: 'пароль сменить поменять мой',
    module: 'home',
    tab: 'today',
    article: 'a4',
    open: 'profile',
  },
  {
    id: 'theme',
    words: 'тема тёмная темная светлая оформление',
    module: 'home',
    tab: 'today',
    article: 'a4',
  },
  {
    id: 'my_ai',
    words: 'ии искусственный интеллект claude клод chatgpt чат гпт подключить адрес',
    module: 'home',
    tab: 'today',
    article: 'a_ai',
    open: 'ai',
    permission: 'aiOwn',
  },
  {
    id: 'ai_undo',
    words: 'отменить изменение ии журнал вернуть ошибка claude',
    module: 'home',
    tab: 'today',
    article: 'a_ai',
    open: 'ai_log',
    permission: 'aiOwn',
  },
  {
    id: 'org_ai',
    words:
      'подключение ии выключить включить запретить предел изменений делать сразу одобрять в чате окно владелец claude',
    module: 'org',
    tab: 'settings',
    article: 'a_ai',
    owner: true,
  },
  {
    id: 'org_ai_acts',
    words: 'доступы ии что ии может читать менять действия разрешить настроить роль claude',
    module: 'staff',
    tab: 'roles',
    article: 'a_ai',
    owner: true,
  },
  {
    id: 'cp_kind',
    words: 'постоянный разовый контрагент перевести сделать разовым постоянным вид',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'createCp',
  },
  {
    id: 'new_cp',
    words: 'новый контрагент добавить клиент завести создать',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'createCp',
  },
  {
    id: 'import',
    words: 'загрузить контрагентов excel список импорт',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'cpImport',
  },
  {
    id: 'tariff',
    words: 'тариф стоимость обслуживания изменить цена договор',
    module: 'cps',
    tab: 'all',
    article: 'a10',
    permission: 'tariff',
    feature: 'fee',
  },
  {
    id: 'assign',
    words: 'назначить отчёт отчет контрагенту подбор какие отчёты сдаёт',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'assign',
  },
  {
    id: 'submitted',
    words: 'отметить сданным сдать отчёт отчет сдан квитанция',
    module: 'reports',
    tab: 'week',
    article: 'a8',
    permission: 'changeStatus',
  },
  {
    id: 'sum',
    words: 'сумма к уплате указать внести налог отчёт',
    module: 'reports',
    tab: 'week',
    article: 'a8',
    permission: 'changeSum',
  },
  {
    id: 'money_in',
    words: 'поступление деньги принять клиент перевёл перевел налоги',
    module: 'reports',
    tab: 'week',
    article: 'a9',
    permission: 'money',
    feature: 'taxpay',
  },
  {
    id: 'roles',
    words: 'права роль сотрудник доступ дать настроить',
    module: 'staff',
    tab: 'roles',
    article: 'a3',
    permission: 'staff',
  },
  {
    id: 'new_staff',
    words: 'новый сотрудник добавить логин',
    module: 'staff',
    tab: 'list',
    article: 'a15',
    permission: 'staff',
  },
  {
    id: 'requisites',
    words: 'реквизиты организации счёт счет банк бик',
    module: 'org',
    tab: 'main',
    article: 'a17',
  },
  {
    id: 'calendar',
    words: 'праздник выходной рабочий день календарь производственный',
    module: 'dicts',
    tab: 'cal',
    article: 'a16',
    permission: 'dicts',
  },
  {
    id: 'api_token',
    words: 'api токен excel power bi подключить внешняя программа',
    module: 'dm',
    tab: 'tok',
    article: 'a_dm',
    permission: 'dmTokens',
  },
  {
    id: 'archive',
    words: 'архив контрагент убрать закрыть восстановить',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'cpArchive',
  },
  {
    id: 'pause',
    words: 'приостановить контрагент пауза обслуживание',
    module: 'cps',
    tab: 'all',
    article: 'a7',
    permission: 'cpPause',
  },
  {
    id: 'subscription',
    words: 'подписка оплатить продлить тариф платформы чек',
    module: 'org',
    tab: 'sub',
    article: 'a17',
    owner: true,
  },
  {
    id: 'my_requests',
    words: 'вопрос администратору написать поддержка ошибка сообщить запрос',
    module: 'home',
    tab: 'today',
    article: 'a_rq',
    open: 'requests',
  },
  {
    id: 'learn',
    words: 'урок обучение научиться видео инструкция статья',
    module: 'kb',
    tab: 'level',
    article: 'a_kb',
  },
];

/** Кому видна вкладка: подходит любой из вариантов; пусто — всем, кто видит модуль. */
export interface HelpTabRule {
  permission?: PermissionId;
  feature?: Feature;
  /** «Сдача отчётов требует подтверждения» учётной политики. */
  reportConfirm?: true;
  owner?: true;
}
export interface HelpTab {
  id: string;
  /** Ключ словаря с названием, если он не `tab.<модуль>.<вкладка>`. */
  label?: string;
  when?: readonly HelpTabRule[];
}

const FEE: HelpTabRule = { feature: 'fee', permission: 'fee' };
const TAX: HelpTabRule = { feature: 'taxpay', permission: 'money' };

/** Вкладки модулей организации — как в меню (`apps/web/src/shell/modules.ts`). */
export const HELP_TABS: Readonly<Record<BusinessModuleId, readonly HelpTab[]>> = {
  home: [
    { id: 'today' },
    { id: 'analytics', when: [FEE] },
    { id: 'act', when: [{ permission: 'staffStats' }] },
  ],
  cps: [
    { id: 'all' },
    { id: 'mine' },
    { id: 'debtors', when: [FEE] },
    {
      id: 'appeals',
      when: [
        { feature: 'site', permission: 'siteAppeals' },
        { feature: 'cppage', permission: 'siteAppeals' },
      ],
    },
  ],
  reports: [
    { id: 'week' },
    { id: 'months' },
    { id: 'overdue' },
    { id: 'waiting', when: [{ reportConfirm: true }] },
    { id: 'all' },
    { id: 'matrix' },
    { id: 'calendar', when: [{ feature: 'calendar' }] },
  ],
  fin: [
    { id: 'all' },
    { id: 'tax', when: [TAX] },
    { id: 'fee', when: [FEE] },
    { id: 'proj', when: [FEE, { permission: 'projects' }] },
    { id: 'wo', when: [TAX] },
    { id: 'journal', when: [TAX] },
  ],
  projects: [{ id: 'active' }, { id: 'all' }, { id: 'mine' }],
  kpi: [
    { id: 'month' },
    { id: 'grid' },
    { id: 'period' },
    { id: 'missing' },
    { id: 'setup', when: [{ permission: 'indSetup' }] },
  ],
  tasks: [
    { id: 'mine' },
    { id: 'byme', when: [{ permission: 'tasksCreate' }] },
    { id: 'all', when: [{ permission: 'tasksAll' }] },
    { id: 'overdue' },
    { id: 'series', when: [{ permission: 'tasksCreate' }] },
    { id: 'cal' },
  ],
  files: [
    { id: 'all', label: 'files.tab.all', when: [{ feature: 'cppage' }] },
    { id: 'sent', label: 'files.tab.sent', when: [{ feature: 'cppage' }] },
  ],
  dm: [
    { id: 'out' },
    { id: 'tpl' },
    { id: 'tok', when: [{ permission: 'dmTokens' }] },
    { id: 'lnk', when: [{ permission: 'dmLinks' }] },
  ],
  ma: [
    { id: 'main', when: [{ permission: 'maView' }] },
    { id: 'ops', when: [{ permission: 'maView' }] },
    { id: 'pay', when: [{ permission: 'payView' }] },
    { id: 'cal', when: [{ permission: 'maView' }] },
    { id: 'debt', when: [{ permission: 'maView' }] },
    { id: 'rep', when: [{ permission: 'maView' }] },
    { id: 'close', when: [{ permission: 'maView' }] },
    { id: 'dict', when: [{ permission: 'maView' }] },
  ],
  staff: [
    { id: 'list' },
    { id: 'roles', when: [{ permission: 'staff' }] },
    { id: 'bonus', when: [{ permission: 'staff' }, { permission: 'bonus' }] },
  ],
  dicts: [{ id: 'types' }, { id: 'cal' }, { id: 'platform' }],
  org: [
    { id: 'main' },
    { id: 'policy' },
    { id: 'settings' },
    { id: 'site', when: [{ feature: 'site', permission: 'siteEdit' }] },
    { id: 'ailog', when: [{ owner: true }] },
    { id: 'sub', when: [{ owner: true }] },
  ],
  kb: [
    { id: 'level' },
    { id: 'lessons' },
    { id: 'arts' },
    { id: 'video' },
    { id: 'news' },
    { id: 'team', when: [{ permission: 'kbLevels' }] },
    { id: 'vviews', when: [{ permission: 'kbLevels' }] },
  ],
};

/** Модуль → статья о нём (справочник `kbArticles`). */
const MODULE_ARTICLES: Readonly<Record<BusinessModuleId, string>> = {
  home: 'a6',
  cps: 'a7',
  reports: 'a8',
  fin: 'a11',
  projects: 'a12',
  kpi: 'a_kpi',
  tasks: 'a13',
  files: 'a14',
  dm: 'a_dm',
  ma: 'a_ma',
  staff: 'a15',
  dicts: 'a16',
  org: 'a17',
  kb: 'a_kb',
};

export interface HelpAccess {
  isOwner: boolean;
  reportConfirm: boolean;
  can: (permission: PermissionId) => boolean;
  feature: (feature: Feature) => boolean;
}

/** Почему экран закрыт; null — открыт. */
export type HelpStop =
  { why: 'owner' } | { why: 'right'; permission: PermissionId } | { why: 'feature' };

function ruleStop(rule: HelpTabRule, a: HelpAccess): HelpStop | null {
  if (rule.feature && !a.feature(rule.feature)) return { why: 'feature' };
  if (rule.reportConfirm && !a.reportConfirm) return { why: 'feature' };
  if (rule.owner && !a.isOwner) return { why: 'owner' };
  if (rule.permission && !a.can(rule.permission))
    return { why: 'right', permission: rule.permission };
  return null;
}

/** Вкладка меню для вошедшего: открыта хотя бы одним вариантом; иначе — чего не хватает. */
export function helpTabStop(tab: HelpTab, a: HelpAccess): HelpStop | null {
  if (!tab.when) return null;
  const stops = tab.when.map((r) => ruleStop(r, a));
  // Не хватает права важнее выключенной функции: право сотрудник может попросить.
  return stops.includes(null) ? null : (stops.find((s) => s?.why !== 'feature') ?? stops[0]!);
}

export interface HelpSpot {
  /** Место из списка — его код; модуль и вкладка меню — пусто. */
  place: HelpPlace | null;
  module: BusinessModuleId;
  tab: HelpTab | null;
  article: string;
  /** Адрес на сайте. */
  path: string;
  stop: HelpStop | null;
}

/** Адрес экрана: окно поверх него открывает параметр. */
export function helpPath(module: string, tab: string | null, open?: HelpWindow): string {
  const at = `/app/${module}${tab ? `/${tab}` : ''}`;
  if (open === 'requests') return `${at}?requests=1`;
  return open ? `${at}?profile=${open === 'profile' ? '1' : open}` : at;
}

/** Вся карта для вошедшего: сначала окна и настройки, затем модули и вкладки меню. */
export function helpMap(a: HelpAccess): HelpSpot[] {
  const moduleStop = (id: BusinessModuleId): HelpStop | null => {
    const m = MENU_MODULES.find((x) => x.id === id)!;
    return ruleStop(
      {
        ...(m.feature && { feature: m.feature }),
        ...(m.permission && { permission: m.permission }),
      },
      a,
    );
  };
  const places = HELP_PLACES.map((p) => ({
    place: p,
    module: p.module,
    tab: null,
    article: p.article,
    path: helpPath(p.module, p.tab, p.open),
    stop: ruleStop(p, a) ?? moduleStop(p.module),
  }));
  const menu = MENU_MODULES.flatMap(({ id }) => {
    const stop = moduleStop(id);
    const tabs = HELP_TABS[id];
    const spot = (tab: HelpTab | null, own: HelpStop | null): HelpSpot => ({
      place: null,
      module: id,
      tab,
      article: MODULE_ARTICLES[id],
      path: helpPath(id, tab?.id ?? null),
      stop: stop ?? own,
    });
    return [spot(null, null), ...tabs.map((t) => spot(t, helpTabStop(t, a)))];
  });
  return [...places, ...menu];
}

const STOP_WORDS = new Set(
  'где как что это мне мой мои моя для или при чтобы можно нужно надо есть кто когда почему куда какая какой сделать посмотреть найти открыть находится'.split(
    ' ',
  ),
);

/** Основы слов запроса: без служебных слов, первые пять букв (прототип `aiStem`). */
export const helpStems = (text: string): string[] =>
  text
    .toLowerCase()
    .replaceAll('ё', 'е')
    .split(/[^a-zа-я0-9]+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
    .map((w) => w.slice(0, 5));

/**
 * Насколько текст отвечает на вопрос (прототип `aiHelp`): доля найденных слов вопроса и ещё немного за
 * каждое; меньше половины слов — 0.
 */
export function helpScore(question: ReadonlySet<string>, text: string): number {
  if (!question.size) return 0;
  const words = new Set(helpStems(text));
  const n = [...question].filter((w) => words.has(w)).length;
  return n / question.size >= 0.5 ? n / question.size + n * 0.1 : 0;
}
