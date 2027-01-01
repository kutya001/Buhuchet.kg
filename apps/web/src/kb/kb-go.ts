import type { MenuModuleId } from '@buhuchet/domain';

/**
 * Куда ведёт «Перейти» у шага урока (прототип modules/kb-lessons.js, `G(mod, tab, hl, mhl, after)`):
 * модуль и вкладка, что подсветить и что сразу открыть. Шаг виден, только когда он есть в
 * `KB_STEP_RULES` (`@buhuchet/domain`); задача модуля, слитая позже, добавляет сюда свой шаг вместе с
 * ним (docs/decisions.md п. Г-2).
 */
export interface KbTarget {
  /** Модуль и вкладка; null — остаться на текущем экране (Telegram, поиск). */
  module: MenuModuleId | null;
  tab?: string;
  /** Что подсветить на ПК и, если другое, на телефоне (первый видимый элемент). */
  flash: string;
  phoneFlash?: string;
  /**
   * Сразу открыть: «+ Добавить» модуля этим способом (`variant` — вариант формы: «Разовый» у нового
   * контрагента, прототип `addCpDlg('oneoff')`) или «Мой профиль».
   */
  open?: { add: string; variant?: string } | 'profile';
  /** На телефоне сначала открыть панель «Меню»: элемент шага там, а не в верхней панели. */
  phoneOpen?: 'menu';
  /**
   * Что «Показать как» подсвечивает на телефоне, когда элемент шага там в окне, которое открывает
   * «Перейти» (прототип `mhl`: у темы — кнопка «Меню», `#burger`). Нет — то же, что `phoneFlash`.
   */
  phoneShow?: string;
  /** Нажать подсвеченную кнопку (у блока на экране своё «+ Добавить», не в меню модуля). */
  press?: boolean;
}

/** Строки списка: таблица на ПК и карточки на телефоне. */
const LIST = '[data-grid-scroll], [data-grid-cards]';
/** Ряд вкладок: на ПК — в верхней панели, на телефоне — строкой под ней (доработки 29.11.2026, п. 2). */
const TABS = '[data-top-tabs] [role=tablist], [data-tabrow]';
/** Поиск: на ПК поле раскрыто — оно, иначе лупа (доработки 29.11.2026, п. 2). */
const SEARCH = '[role=search], [data-search-open]';

/**
 * Вариант «+ Добавить» → «Токен» от «Перейти» шага «Выпустить API-токен»: при выключенном «Внешнем
 * доступе по API» вкладка подсвечивает красную плашку вместо уведомления (прототип kb-lessons `dmtok`).
 */
export const KB_TOKEN_VARIANT = 'kb';

export const KB_GO: Readonly<Record<string, KbTarget>> = {
  profile: { module: 'org', tab: 'main', flash: 'main section' },
  accs: { module: 'org', tab: 'main', flash: '[data-org-account-add]', press: true },
  policy: { module: 'org', tab: 'policy', flash: 'main section' },
  remind: { module: 'org', tab: 'policy', flash: '[data-remind-days]' },
  settings: { module: 'org', tab: 'settings', flash: '[data-org-settings-save]' },
  // «Хранилище файлов» (задача 2.29).
  storage: { module: 'org', tab: 'settings', flash: '[data-org-storage]' },
  aion: { module: 'org', tab: 'settings', flash: '[data-ai-org]' },
  tg: { module: null, flash: '[data-profile-telegram]', open: 'profile' },
  ai: { module: null, flash: '[data-profile-ai-open]', open: 'profile' },
  // «Тема оформления» (задача 2.31): кнопка темы в верхней панели; на телефоне — вверху панели «Меню»
  // (доработки 23.12.2026, П2; прототип v215 `#sh-theme`).
  theme: {
    module: null,
    flash: '[data-theme-toggle]',
    phoneFlash: '[data-sheet-theme]',
    phoneOpen: 'menu',
    phoneShow: '[data-menu-button]',
  },
  types: { module: 'dicts', tab: 'types', flash: LIST },
  typecfg: { module: 'dicts', tab: 'types', flash: LIST },
  pdicts: { module: 'dicts', tab: 'platform', flash: 'main' },
  // Уроки v217: производственный календарь.
  pcal: { module: 'dicts', tab: 'cal', flash: '[data-pcal-year], main' },
  roles: { module: 'staff', tab: 'roles', flash: 'main' },
  emps: { module: 'staff', tab: 'list', flash: LIST, open: { add: 'employee' } },
  empcard: { module: 'staff', tab: 'list', flash: LIST },
  handover: { module: 'staff', tab: 'list', flash: LIST },
  deputy: { module: 'staff', tab: 'list', flash: LIST },
  // Контрагенты (задачи 2.09–2.11): форма открывается сама; шаги карточки — строки списка, как в прототипе.
  cp1: { module: 'cps', tab: 'all', flash: LIST, open: { add: 'contractor' } },
  import: { module: 'cps', tab: 'all', flash: LIST, open: { add: 'import' } },
  resp: { module: 'cps', tab: 'all', flash: LIST },
  oneoff: {
    module: 'cps',
    tab: 'all',
    flash: LIST,
    open: { add: 'contractor', variant: 'oneoff' },
  },
  pause: { module: 'cps', tab: 'all', flash: 'main' },
  tokind: { module: 'cps', tab: 'all', flash: LIST },
  pausepast: { module: 'cps', tab: 'all', flash: LIST },
  archive: { module: 'cps', tab: 'all', flash: 'main' },
  arcdebt: { module: 'cps', tab: 'all', flash: '[data-plate="arcd"], [data-plate="arc"]' },
  regplan: { module: 'cps', tab: 'all', flash: LIST },
  rereg: { module: 'cps', tab: 'all', flash: LIST },
  cppage: { module: 'cps', tab: 'all', flash: LIST },
  // Деньги в карточке контрагента (Н-105 аудита 06.12): тариф, отметки «Основного» — строки списка «Все»,
  // баланс — «Мои контрагенты» (прототип `G('cps', 'mine', …)`).
  tariff: { module: 'cps', tab: 'all', flash: LIST },
  flags: { module: 'cps', tab: 'all', flash: LIST },
  balance: { module: 'cps', tab: 'mine', flash: LIST },
  // Уроки v217: массовые изменения, места учёта (строка карточки) и обращения с сайта.
  cpbulk: { module: 'cps', tab: 'all', flash: LIST },
  places: { module: 'cps', tab: 'all', flash: LIST },
  appeals: { module: 'cps', tab: 'appeals', flash: 'main' },
  // «Отчеты для сдачи» (задача 2.13). «Назначить отчёты» (2.15): «Кто что сдаёт» и сразу окно
  // массового назначения.
  assign: {
    module: 'reports',
    tab: 'matrix',
    flash: '[data-add-button="button"]',
    phoneFlash: '[data-add-button="fab"]',
    open: { add: 'mass' },
  },
  matrix: { module: 'reports', tab: 'matrix', flash: '[data-matrix], main' },
  rtabs: { module: 'reports', tab: 'week', flash: TABS },
  // Уроки v185: обзор «Какие отчёты в каком месяце» и календарь отчётов.
  rmon: { module: 'reports', tab: 'months', flash: '[data-months-overview], main' },
  rcal: { module: 'reports', tab: 'calendar', flash: '[data-calendar]' },
  // Сдача и подтверждение (задача 2.14): «В этом месяце» и «Ожидают подтверждения»; массовая отметка,
  // «Создать уточнённый» (меню сданного), «Не требуется» и шкала — список «Все».
  submit: { module: 'reports', tab: 'week', flash: LIST },
  accept: { module: 'reports', tab: 'waiting', flash: LIST },
  bulk: { module: 'reports', tab: 'all', flash: LIST },
  ver: { module: 'reports', tab: 'all', flash: LIST },
  na: { module: 'reports', tab: 'all', flash: LIST },
  scale: { module: 'reports', tab: 'all', flash: LIST },
  // «Подробнее о виде» — в окне отчёта: строки списка (v185).
  rtype: { module: 'reports', tab: 'all', flash: LIST },
  // «Деньги на налоги» (Н-105 аудита 06.12, прототип v196): «Принять» в строке отчёта; поступление на
  // несколько отчётов — сразу окно «Поступление»; оплата в бюджет — список «Все»; разовая услуга — окно.
  in: { module: 'reports', tab: 'week', flash: `[data-report-receive], ${LIST}` },
  split: { module: 'fin', tab: 'journal', flash: LIST, open: { add: 'income' } },
  pay: { module: 'reports', tab: 'all', flash: LIST },
  bonus: { module: 'fin', tab: 'wo', flash: 'main' },
  journal: { module: 'fin', tab: 'journal', flash: 'main' },
  opmove: { module: 'fin', tab: 'journal', flash: LIST },
  svc: { module: 'fin', tab: 'proj', flash: LIST, open: { add: 'service' } },
  // «Плата за обслуживание»: должники, оплата из строки должника, пауза — вкладка карточки.
  debtors: { module: 'cps', tab: 'debtors', flash: 'main' },
  feepay: { module: 'cps', tab: 'debtors', flash: LIST },
  feepause: { module: 'cps', tab: 'all', flash: LIST },
  feeback: { module: 'cps', tab: 'all', flash: LIST },
  feemon: { module: 'cps', tab: 'all', flash: LIST },
  // Задачи (задача 2.23).
  mtask: { module: 'tasks', tab: 'byme', flash: LIST, open: { add: 'task' } },
  // «Поставить задачу с повтором» (доработки 28.11.2026): окно новой задачи, строка «Повтор».
  trep: { module: 'tasks', tab: 'byme', flash: LIST, open: { add: 'task' } },
  // «Изменить или остановить повтор» и «Календарь задач» (v185).
  tser: { module: 'tasks', tab: 'series', flash: `${LIST}, main` },
  daymonth: { module: 'tasks', tab: 'mine', flash: '[data-task-legend]' },
  tcal: { module: 'tasks', tab: 'cal', flash: '[data-calendar]' },
  tdone: { module: 'tasks', tab: 'mine', flash: LIST },
  tconf: { module: 'tasks', tab: 'mine', flash: '[data-plate="pend"], main' },
  // «Проекты контрагентов» (2.26): «Создать проект» сразу открывает окно; работы — в карточке проекта.
  proj: {
    module: 'projects',
    tab: 'all',
    flash: '[data-add-button="button"]',
    phoneFlash: '[data-add-button="fab"]',
    open: { add: 'project' },
  },
  works: { module: 'projects', tab: 'all', flash: LIST },
  tranche: { module: 'projects', tab: 'all', flash: LIST },
  pstat: { module: 'projects', tab: 'all', flash: LIST },
  // «Показатели контрагентов» (2.27, 2.28): «Кому вести» — нажать переключатель вида.
  kset: { module: 'kpi', tab: 'setup', flash: '[data-kpi-setup-list]' },
  kwho: {
    module: 'kpi',
    tab: 'setup',
    flash: '[data-kpi-setup-view] button:last-child',
    press: true,
  },
  kval: { module: 'kpi', tab: 'month', flash: '[data-kpi-table], [data-kpi-tile]' },
  // «Ввод из Excel» (2.28): сразу открыть окно шаблона и загрузки.
  kxls: { module: 'kpi', tab: 'month', flash: '[data-kpi-import]', open: { add: 'excel' } },
  kper: { module: 'kpi', tab: 'period', flash: LIST },
  kchk: { module: 'kpi', tab: 'period', flash: LIST },
  // Вкладка «Показатели» карточки контрагента (2.11): строки списка контрагентов.
  kcard: { module: 'cps', tab: 'all', flash: LIST },
  // «Файловый менеджер» (2.29): «Загрузить файл» сразу открывает окно загрузки.
  upload: { module: 'files', flash: LIST, open: { add: 'upload' } },
  ffind: { module: 'files', flash: LIST },
  // Уроки v217: папки и файлы от контрагентов.
  fold: { module: 'files', flash: '[data-fold-panel], main' },
  fsent: { module: 'files', tab: 'sent', flash: 'main' },
  // «Витрина данных» (доработки 20.11.2026, этап 3, П3; прототип v157 kb-lessons): «Показать отчёт» —
  // кнопка «Показать», «Как читать отчёт» — результат, «Каталог шаблонов» — карточки; «Выпустить
  // API-токен» — сразу «Новый API-токен», при выключенном API — красная плашка вкладки.
  dmshow: { module: 'dm', tab: 'out', flash: '[data-dm-out-show]' },
  dmxl: { module: 'dm', tab: 'out', flash: '[data-dm-res]' },
  dmdash: { module: 'dm', tab: 'out', flash: '[data-dm-res]' },
  dmcat: { module: 'dm', tab: 'tpl', flash: '[data-dm-cards]' },
  dmtok: {
    module: 'dm',
    tab: 'tok',
    flash: '[data-add-button="button"]',
    phoneFlash: '[data-add-button="fab"]',
    open: { add: 'tok', variant: KB_TOKEN_VARIANT },
  },
  dmlnk: { module: 'dm', tab: 'lnk', flash: 'main' },
  // «Главная» (2.34): плашки «Сводки» (на телефоне скрыты — тогда экран) и экран «Аналитики».
  today: { module: 'home', tab: 'today', flash: '[data-plates], main' },
  // Календарь и «Ждут моих действий» на «Главной» (v185).
  hcal: { module: 'home', tab: 'today', flash: '[data-calendar]' },
  hact: { module: 'home', tab: 'today', flash: '[data-home-wait]' },
  anl: { module: 'home', tab: 'analytics', flash: 'main' },
  search: { module: null, flash: SEARCH, phoneFlash: '[data-search-open]' },
  // На списке контрагентов (2.10), как в прототипе.
  cols: { module: 'cps', tab: 'all', flash: 'main [data-grid-columns-button]' },
  grp: { module: 'cps', tab: 'all', flash: 'main [data-grid-group-button]' },
  xls: { module: 'cps', tab: 'all', flash: 'main [data-grid-export]' },
  stats: { module: 'reports', tab: 'week', flash: '[data-stats-toggle]' },
  swipe: { module: 'reports', tab: 'week', flash: TABS },
  // «Сообщить об ошибке или опечатке» (пакет 28.11, этап 3): своего места у шага в прототипе нет —
  // подсвечивается экран (`kbBind`: `#mbody`).
  rqbug: { module: null, flash: 'main' },
  // Админка.
  'a-dicts': { module: 'pdicts', tab: 'regimes', flash: 'main' },
  'a-types': { module: 'pdicts', tab: 'types', flash: LIST },
  // «Выгрузить» и «Загрузить» над списком (задача 2.37).
  'a-xls': { module: 'pdicts', tab: 'types', flash: '[data-io-bar]' },
  'a-cal': { module: 'pdicts', tab: 'calendar', flash: 'main' },
  'a-tpl': { module: 'pdicts', tab: 'templates', flash: 'main' },
  'a-l10n': { module: 'l10n', flash: 'main' },
  'a-org': { module: 'orgs', flash: LIST, open: { add: 'org' } },
  // «Шаблоны витрины» Админки (доработки 20.11.2026, этап 3, П3).
  'a-dm': { module: 'dm', tab: 'tpl', flash: 'main' },
  'a-ai': { module: 'ai', tab: 'conn', flash: 'main' },
  // «Управленческий учёт» (доработки 01.01.2027, прототип v229): блок учётной политики и вкладки модуля.
  mapol: { module: 'org', tab: 'policy', flash: '[data-ma-policy]' },
  mamoney: { module: 'ma', tab: 'main', flash: 'main' },
  maops: { module: 'ma', tab: 'ops', flash: 'main' },
  mapay: { module: 'ma', tab: 'pay', flash: 'main' },
  maexp: { module: 'ma', tab: 'cal', flash: 'main' },
  madebt: { module: 'ma', tab: 'debt', flash: 'main' },
  madict: { module: 'ma', tab: 'dict', flash: 'main' },
  marep: { module: 'ma', tab: 'rep', flash: 'main' },
  maclose: { module: 'ma', tab: 'close', flash: 'main' },
};

/** Сколько ждать, пока нужный элемент появится на экране после перехода, мс. */
const FLASH_WAIT_MS = 2500;
/** Сколько ждать самое большее, пока экран показывает заглушку загрузки, мс. */
const FLASH_BUSY_MS = 10_000;
/** Сколько держится подсветка (две вспышки по 1,3 с), мс. */
const FLASH_MS = 2800;

/**
 * Экран или открытое окно ещё грузится: на нём заглушка `aria-busy` (кнопка «в работе» не в счёт).
 * Этим же признаком показ «Показать как» ждёт экран (tour/tour-dom.ts, `settle`).
 */
export const SCREEN_BUSY =
  'main [aria-busy="true"]:not(button), [data-window] [aria-busy="true"]:not(button)';

/**
 * Ждать ли элемент дальше: первые 2,5 секунды — всегда (переход на экран), потом — только пока экран
 * открывается или показывает заглушку загрузки (`busy`), не дольше 10 секунд и пока пользователь не
 * ушёл на другой адрес (`moved`). Без этого «Перейти» на медленной связи молча ничего не подсвечивало
 * и не открывало: кнопка блока появляется после ответа сервера (docs/typical-mistakes.md № 81).
 */
export function flashWaits(elapsed: number, busy: boolean, moved = false): boolean {
  if (elapsed < FLASH_WAIT_MS) return true;
  return busy && !moved && elapsed < FLASH_BUSY_MS;
}

/** Открыт ли экран `path` (сам адрес или глубже него: вкладка, карточка). */
export function onScreen(pathname: string, path: string): boolean {
  const trim = (x: string) => (x.length > 1 ? x.replace(/\/$/, '') : x);
  const at = trim(pathname);
  const want = trim(path);
  return at === want || at.startsWith(`${want}/`);
}

/**
 * Подсветить место шага (прототип ckFlash): первый видимый элемент по селектору прокручивается в
 * середину экрана и дважды вспыхивает рамкой. Экран после перехода может ещё грузиться — элемент
 * ищется 2,5 секунды и дольше, пока экран открывается или показывает заглушку загрузки (`flashWaits`).
 *
 * `path` — адрес экрана шага («Перейти» на другой экран): элемент ищут только на этом экране — пока
 * открыт другой, ждут (до 10 секунд), на нём ничего не подсвечивается и не нажимается (у шага с `press`
 * `onFlash` нажимает кнопку). Без `path` продлённое ожидание идёт, только пока адрес не сменился.
 * `onFlash` — элемент найден и подсвечен. Возвращает отмену: поиск прекращается, начатая подсветка
 * гаснет.
 */
export function flashTarget(
  selector: string,
  onFlash?: (el: HTMLElement) => void,
  path?: string | null,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lit: HTMLElement | null = null;
  const started = Date.now();
  // Без `path`: экран, на котором ожидание продлено из-за загрузки.
  let lateOn: string | null = null;
  const find = () => {
    const elapsed = Date.now() - started;
    const here = !path || onScreen(window.location.pathname, path);
    const el = here
      ? [...document.querySelectorAll<HTMLElement>(selector)].find(
          (x) => x.getClientRects().length > 0,
        )
      : undefined;
    if (!el) {
      if (!path && elapsed >= FLASH_WAIT_MS) lateOn ??= window.location.pathname;
      const moved = lateOn !== null && lateOn !== window.location.pathname;
      const busy = !here || !!document.querySelector(SCREEN_BUSY);
      if (flashWaits(elapsed, busy, moved)) timer = setTimeout(find, 150);
      return;
    }
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
    el.removeAttribute('data-ck-flash');
    void el.offsetWidth;
    el.setAttribute('data-ck-flash', '');
    lit = el;
    onFlash?.(el);
    timer = setTimeout(() => {
      el.removeAttribute('data-ck-flash');
      lit = null;
    }, FLASH_MS);
  };
  timer = setTimeout(find, 380);
  return () => {
    clearTimeout(timer);
    lit?.removeAttribute('data-ck-flash');
    lit = null;
  };
}
