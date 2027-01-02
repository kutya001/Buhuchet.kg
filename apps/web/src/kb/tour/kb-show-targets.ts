import type { UiTextKey } from '@buhuchet/domain';
import type { Translate } from '../../l10n/translate';

/*
 * Что подсвечивает облачко «Показать как» на экране продукта (ТЗ: «какой элемент подсвечивает облачко
 * и что открыть перед показом, задаёт разработчик»; docs/decisions.md п. Г-5). Сценарии в refDB.json
 * (`kbShows`, `kbUi.els`) называют элементы обозначениями прототипа (`#og-save`, `#mbody .box`) —
 * здесь они переводятся в элементы продукта. Облачко, чей элемент не переведён, в показе пропускается,
 * как элемент, которого нет на экране: так показы экранов, которых ещё нет, скрыты сами.
 *
 * Задача экрана, слитая позже, добавляет строки своих элементов в `KB_SHOW_TARGETS` (по порядку модулей
 * ТЗ, одна строка на обозначение прототипа) и, если нужно, атрибут `data-…` на свой элемент. Общие
 * элементы оболочки, списков, окон и меню переводятся сами (`SHARED_TARGETS`, `PATTERNS`).
 */

/** Строка списка: таблица на ПК и карточка на телефоне. */
const ROW = 'main [data-grid] [data-id]';
/** «Ещё действия» в нижней строке открытой карточки. */
const CARD_MORE = '[data-window-foot] [aria-haspopup="menu"]';

/** Общие элементы прототипа — у всех экранов одинаковые. */
const SHARED_TARGETS: Readonly<Record<string, string>> = {
  // ПК: вкладки в верхней панели, телефон — строкой под ней (доработки 29.11.2026, п. 2).
  '#tabs': '[data-top-tabs] [role=tablist] || [data-tabrow]',
  '#stat-btn': '[data-stats-toggle]',
  '#add-btn': '[data-add-button="button"]',
  '#fab': '[data-add-button="fab"]',
  '#add-btn,#fab': '[data-add-button="button"] || [data-add-button="fab"]',
  // ПК: поле раскрыто — оно, иначе лупа (доработки 29.11.2026, п. 2).
  '.search': '[role=search] || [data-search-open]',
  '#q-open': '[data-search-open]',
  '#tb-title': '[data-page-title]',
  '#theme': '[data-theme-toggle]',
  // Дата и время в верхней панели; на телефоне дата — вверху «Меню» (прототип v215 `#burger`).
  '#clock': '[data-clock]',
  '#burger': '[data-menu-button]',
  '.pop': '[data-popover]',
  '#mbody [data-rp]': 'main [data-report-past]',
  '#mbody [data-a=cols]': 'main [data-grid-columns-button]',
  '#mbody [data-a=grp]': 'main [data-grid-group-button]',
  '#mbody [data-a=xls]': 'main [data-grid-export]',
  '#mbody [data-a=opts]': 'main [data-grid-options-button]',
  // Телефон: «⋯» у списка — столбцы, группировка, «В Excel», выбор (прототип v183 `data-a=mmore`).
  '#mbody [data-a=mmore]': 'main [data-grid-phone="more"]',
  // Телефон: «Ещё N» под плашками статистики (прототип v183 `.pl-more`).
  '#mbody .pl-more': 'main [data-plates-more]',
  '#mbody th.selc': 'main [data-grid-scroll] thead th:has(input[type=checkbox])',
  // Телефон: галочка карточки видна после «Выбрать несколько».
  '#mbody .gcard [data-sel]': 'main [data-grid-cards] input[type=checkbox]',
  '#mbody tbody tr[data-id] || #mbody .gcard': ROW,
  '#mbody tbody tr[data-id]:not(.muted) || #mbody .gcard:not(.muted) || #mbody tbody tr[data-id] || #mbody .gcard':
    ROW,
  '#mbody [data-menu]': 'main [data-row-menu]',
  // Кнопка «Ещё действия» карточки записи: сотрудник, контрагент, отчёт.
  '#ec-more': CARD_MORE,
  '#cp-more': CARD_MORE,
  '#rc-more': CARD_MORE,
};

/**
 * Элементы экранов по модулям ТЗ. Значение — CSS-селектор продукта (первый видимый элемент; `||` —
 * «или», как в прототипе).
 */
export const KB_SHOW_TARGETS: Readonly<Record<string, string>> = {
  // Моя организация: «Основное», учётная политика, «Настройки».
  '#mbody .box': 'main [data-box]',
  // Прототип v176: поля — после «Изменить»; показ нажимает её сам (v183, `pre` у облачков полей) и
  // после показа возвращает профиль к просмотру (`CLICK_UNDO`).
  '#og-edit': 'main [data-org-edit]',
  '#og-save': 'main form [type=submit] || main [data-org-edit]',
  '#og-accs': 'main [data-box]:has([data-org-account-add])',
  '#og-addacc': '[data-org-account-add]',
  '#pol-quiz': '[data-quiz-open]',
  '#mbody [data-feat-row]': 'main [data-feat-row]',
  '#pol-tconf': '[data-task-confirm]',
  // «Сохранить настройки» — кнопка без формы (прототип `#st-save`), поэтому свой атрибут.
  '#st-save': 'main [data-org-settings-save]',
  // «Хранилище файлов» в «Настройках» (задача 2.29; прототип modules/org.js, `#org-storage`).
  '#org-storage': 'main [data-org-storage]',
  // Справочники: «Справочники платформы» — плитки.
  '#mbody .gscroll || #mbody .gcards': 'main [data-dict-tile]',
  // Справочники: «Производственный календарь» (урок v217).
  '#mbody .pcal-bar': 'main [data-pcal-bar]',
  '#mbody .pcal-ms': 'main [data-pcal-year]',
  '#mbody .pcal-leg': 'main [data-pcal-legend]',
  '#mbody .pcal-stat': 'main [data-pcal-stat]',
  '#mbody .pcal-rng': 'main [data-pcal-between]',
  // Контрагенты: «сменить» ответственного и блок «Страница клиента» в карточке. Блок свёрнут (прототип
  // v137 `details.cp-pgd`): облачко блока встаёт у него самого — он виден и свёрнутым; облачко кнопок у
  // свёрнутого блока — у его строки-заголовка, по которой блок раскрывается.
  '#cp-resp': '[data-cp-resp]',
  // «Вернуть аванс» на вкладке «Обслуживание» (версия 223, П8).
  '#cp-feeback || .mb .box': '[data-cp-feeback] || [role=dialog] [role=tabpanel]',
  // Плашка «В архиве с долгом» есть, только когда архивные должны; без неё — «В архиве» (П1).
  '#mbody .plate[data-plate="arcd"] || #mbody .plate[data-plate="arc"]':
    '[data-plate="arcd"] || [data-plate="arc"]',
  '#cp-page': '[data-cp-page-fold]',
  '#cp-page .acts':
    '[data-cp-page] > div:has([data-cp-page-action]) || [data-cp-page-fold] > summary',
  // Уроки v217: место учёта в «Основном» карточки, вкладка «Обращения с сайта» и окно обращения (кнопки —
  // нижняя строка окна), вкладка «Обслуживание» — ставка, меню месяца, «Месяцы без обслуживания».
  '[data-pl-add]': '[data-cp-place-add]',
  '#sapg': 'main [data-appeals] [data-grid]',
  '.sap-card': '[data-ap-card]',
  '.mf': '[data-window-foot]',
  '#cp-tariff': '[data-fee-tab] [data-fee-tariff]',
  '[data-fmm]': '[data-fee-tab] [data-fee-month-menu]',
  '#cp-offlist': '[data-fee-tab] [data-fee-off-list]',
  // «Принять оплату за обслуживание» на вкладке «Обслуживание».
  '#cp-feepay': '[data-fee-tab] [data-fee-accept]',
  // Подключение ИИ (уроки v221): «Настройки» владельца, окно «Мой ИИ» из «Моего профиля», раздел «ИИ» Админки.
  '#me-open': '[data-side-foot="user"]',
  '#st-ai': '[data-ai-org-switch]',
  '#ai-roles': '[data-ai-roles]',
  '[data-pg=ai_r]': '[data-ai-group="read"]',
  '[data-pg=ai_a]': '[data-ai-group="acts"]',
  '#ai-fast': '[data-ai-org-fast]',
  '#ai-lim': '[data-ai-limit]',
  '#org-ai .ai-cns': '[data-ai-org] [data-ai-cns]',
  '#tabs .tab[href="#org.ailog"]': 'a[href="/app/org/ailog"]',
  '#pf-ai': '[data-profile-ai]',
  '#pf-aigo': '[data-profile-ai-open]',
  '.ai-url': '[data-ai-address]',
  '.ai-steps': '[data-ai-steps]',
  '#ai-ask': '[data-ai-asks]',
  '#ai-mode': '[data-ai-mode]',
  '#ai-myacc': '[data-ai-my-acc]',
  '#ai-myact': '[data-ai-my-acts]',
  '#aimlg': '[data-ai-my-log]',
  '#ai-gate': '[data-ai-gate]',
  '#aicg': '[data-ai-adm-connections]',
  '#ailg': '[data-ai-adm-log]',
  '#aa-my': '[data-ai-adm-my]',
  '#aa-acc': '[data-ai-adm-acc]',
  '#aa-mode': '[data-ai-adm-mode]',
  // Отчеты для сдачи: «Принять» в строке списка — быстрая кнопка ячейки (прототип v183 `data-recv`,
  // v195 `repQA`). «Сдать», «Подтвердить» и «Оплатить» карточки отчёта (прототип v195 `#rl-sub`,
  // `#rl-conf`, `#rl-pay`): «Сдать» и «Подтвердить» — в строке под заголовком, «Оплатить» — в плитке
  // «Оплачено»; без суммы при «Сдаче после оплаты» первым шагом стоит «Указать сумму» в плитке.
  '#mbody [data-recv]': 'main [data-report-receive]',
  '#rl-sub':
    '[data-report-card] [data-report-button="submit"] || [data-report-card] [data-report-button="amount"]',
  '#rl-conf': '[data-report-card] [data-report-button="confirm"]',
  '#rl-pay': '[data-report-card] [data-report-button="pay"]',
  // Отчеты для сдачи (уроки v185): «По месяцам» — обзор, месяц и итог; «Подробнее о виде» в окне отчёта.
  '#mbody .rm-ov': 'main [data-months-overview]',
  '#mbody .rm-head': 'main [data-months-head]',
  '#mbody .rm-total': 'main [data-months-total]',
  '#rc-type': '[data-report-type]',
  // Календарь вкладки «Отчётов» и «Задач» (уроки v185): тот же календарь, что на «Главной».
  '#mbody .calw': 'main [data-calendar]',
  '#mbody [data-cvm]': 'main [data-cal-view]',
  // Задачи: легенда «на день / на месяц».
  '#mbody .kd-legend': '[data-task-legend]',
  // «Изменить повтор» и «Остановить повтор» в окне задачи серии (урок v185).
  '#ts-edit': '[data-series-edit]',
  '#ts-stop': '[data-series-stop]',
  // Проекты контрагентов: «Записать оплату» в карточке проекта — в блоке «Оплаты» или, на вкладке
  // «Главное» (карточка открывается на ней, прототип v136), главной кнопкой внизу.
  '#pj-pay2': '[data-window-foot] [data-pj-main="pay"] || [data-pj-pay]',
  '#pj-pay': '[data-pj-pay] || [data-window-foot] [data-pj-main="pay"]',
  // Показатели контрагентов: месяц и период, таблица ввода (на телефоне — плитки), настройка.
  '#mbody .kpi-bar': 'main [role=group]:has([data-kpi-month-pick]) || main [data-kpi-period]',
  '#mbody .kt || #mbody .gcards': 'main [data-kpi-table] || main :has(> [data-kpi-tile])',
  '#mbody .kpi-bar .seg': 'main [data-kpi-setup-view] [data-segments]',
  '#mbody .kset': 'main [data-kpi-setup-list]',
  '#mbody [data-ksv="list"]': 'main [data-kpi-setup-view] [data-segments] button:nth-child(1)',
  '#mbody [data-ksv="who"]': 'main [data-kpi-setup-view] [data-segments] button:nth-child(2)',
  // Вкладка «Показатели» карточки контрагента: «Какие показатели вести», таблица (на телефоне — карточки
  // показателей), «Ввести в таблице», график.
  '.kw-card': '[data-kpi-card-who]',
  '.kc-mx || .kcard-i': '[data-kpi-card-table] || [data-kpi-card-row]',
  '#kc-grid': '[data-kpi-card-grid]',
  '#kc-ch': '[data-kpi-card-chart]',
  // Файловый менеджер: панель папок и «+ Папка» (урок v217).
  '#mbody .fd-side': 'main [data-fold-panel]',
  '#mbody [data-fdadd]': 'main [data-fold-add]',
  // Главная (уроки v185): календарь — вид, «Все / Задачи / Отчёты», фильтры, «Сбросить»; «Ждут моих действий».
  '#home-cal': 'main [data-calendar="home"]',
  '#home-cal .cal-grp': 'main [data-calendar="home"] [data-segments]',
  '#home-cal [data-cvm]': 'main [data-calendar="home"] [data-cal-view]',
  '#home-cal [data-cf]': 'main [data-calendar="home"] [data-cal-filters]',
  '#home-cal [data-creset]': 'main [data-calendar="home"] [data-cal-reset]',
  '#mbody .home-act': 'main [data-home-wait]',
  // База знаний: «Мой уровень» и «Уроки».
  '#mbody .kb-hero': 'main [data-box]:has([data-kb-level-head])',
  '#mbody .kb-rules': 'main [data-kb-rules]',
  '#mbody [data-ck-go]': 'main [data-ck-go]',
  '#mbody [data-ck-how]': 'main [data-ck-how]',
  '#mbody [data-ck-scr]': 'main [data-ck-scr]',
  // Витрина данных (доработки 20.11.2026, этап 3, П3): «Вывод», каталог «Шаблонов», «API Токены».
  '#dm-t': 'main [data-dm-out-tpl]',
  '#mbody .dm-pars': 'main [data-dm-pars]',
  '#dm-go': 'main [data-dm-out-show]',
  '#mbody .dm-meta': 'main [data-dm-out-meta]',
  '#dm-g .gscroll': 'main [data-dm-out-result] [data-grid-scroll]',
  '#dm-st': 'main [data-dm-out-result] [data-ex-stat]',
  '#mbody .gt thead .th-f': 'main [data-dm-out-result] thead [data-filter-button]',
  '#dm-ask': 'main [data-dm-ask-open]',
  '#mbody .dm-card': 'main [data-dm-tpl-card]',
  '#mbody [data-dm-show]': 'main [data-dm-show]',
  '#mbody [data-dm-tok]': 'main [data-dm-tok]',
  '#mbody .note.red': 'main [data-dm-api-off]',
  // «Таблица / Дашборд» и результат «Вывода», вкладка «Ссылки» (уроки v217).
  '#mbody .dd-sw': 'main [data-dd-sw]',
  '[data-ddsw=table]': 'main [data-dd-sw] button:nth-child(1)',
  '[data-ddsw=dash]': 'main [data-dd-sw] button:nth-child(2)',
  '#dm-res': 'main [data-dm-res]',
  '#mbody .note':
    'main [data-dl-note] || main [data-dl-off] || main [data-dl-demo] || main [data-dl-adm]',
  '#dl-g': 'main [data-dm-links] [data-grid]',
  // «Учёт» (доработки 01.01.2027, прототип v229): обозначения показов sh-ma….
  '#pol-ma': 'main [data-ma-policy] [data-ma-pol="set"]',
  '#pol-max': 'main [data-ma-policy] [data-ma-pol="example"]',
  '#mbody .ma-p4 [data-plate="mm-all"]': 'main [data-ma-main] [data-plate="money"]',
  '#mbody .ma-p4 [data-plate="mm-must"]': 'main [data-ma-main] [data-plate="must"]',
  '#mbody [data-maw]': 'main [data-ma-acc]',
  '#mm-f': 'main [data-main-bars]',
  '#mm-p': 'main [data-main-plan-bars]',
  '#mbody .ma-sm': 'main [data-nearest]',
  '#mm-st': 'main [data-close-step]',
  '#mo-pl .plate': 'main [data-plates] [data-plate]',
  '#mbody [data-mok2="in"]': 'main [data-ma-sub] [data-segment="in"]',
  '#ma-led': 'main [data-ma-ops]',
  '#mbody .ma-next': 'main [data-pay-step]',
  '#mbody .ma-sh': 'main [data-pay-who]',
  '#mbody .ma-cs': 'main [data-cal-sum]',
  '#mbody [data-mplp]': 'main [data-plan-pay]',
  '#md-pl .plate': 'main [data-mgmt-debt] [data-plate]',
  '#mbody .ma-top .seg': 'main [data-mgmt-debt] [data-segments]',
  '#md-sup': 'main [data-debt-suppliers]',
  '#md-g': 'main [data-mgmt-debt] [data-grid]',
  '#mbody [data-pery]': 'main [data-rep-year]',
  '#mr-how': 'main [data-rep-how]',
  '#mc-g': 'main [data-grid]',
  '#mbody [data-mcv="y"]': 'main [data-mgmt-cal] [data-segment="y"]',
  '#mbody [data-mcv="m"]': 'main [data-mgmt-cal] [data-segment="m"]',
  '#mbody [data-mcv="pf"]': 'main [data-mgmt-cal] [data-segment="pf"]',
  '#mbody [data-mcv="rec"]': 'main [data-mgmt-cal] [data-segment="rec"]',
  '#mbody [data-mpv="over"]': 'main [data-pay-sub] [data-segment="over"]',
  '#mbody [data-mpv="docs"]': 'main [data-pay-sub] [data-segment="docs"]',
  '#mbody [data-mpv="pays"]': 'main [data-pay-sub] [data-segment="pays"]',
  '#mbody [data-mpv="time"]': 'main [data-pay-sub] [data-segment="time"]',
  '#mbody [data-mpv="reps"]': 'main [data-pay-sub] [data-segment="reps"]',
  '#mbody [data-mpv="ppl"]': 'main [data-pay-sub] [data-segment="ppl"]',
  '#mbody [data-mdk="sup"]': 'main [data-ma-dict] [data-segment="sup"]',
  '#mbody [data-mdk="cats"]': 'main [data-ma-dict] [data-segment="cats"]',
  '#mbody [data-mdk="accs"]': 'main [data-ma-dict] [data-segment="accs"]',
  '#mbody [data-mar2="prof"]': 'main [data-mgmt-rep] [data-segment="prof"]',
  '#mbody [data-mar2="cash"]': 'main [data-mgmt-rep] [data-segment="cash"]',
  '#mbody [data-mar2="state"]': 'main [data-mgmt-rep] [data-segment="state"]',
  '#mbody [data-mar2="bal"]': 'main [data-mgmt-rep] [data-segment="bal"]',
  '#mbody [data-mar2="plan"]': 'main [data-mgmt-rep] [data-segment="plan"]',
};

/**
 * Что показ открыл нажатием и должен закрыть, когда уходит с контекста или заканчивается (прототип
 * v183 tBase, tourEnd: «Изменить» профиля → «Отмена»). Ключ — обозначение прототипа в `pre`.
 */
export const CLICK_UNDO: Readonly<Record<string, string>> = {
  '#og-edit': 'main [data-org-cancel]',
};

/** Обозначения прототипа, которые переводятся по образцу. */
const PATTERNS: readonly [RegExp, (m: RegExpMatchArray) => string][] = [
  // Плашка статистики: код плашки один в прототипе и продукте.
  [/^#mbody \.plate\[data-plate="([\w-]+)"\]$/, (m) => `[data-plate="${m[1]}"]`],
  [/^#mbody \[data-plate="([\w-]+)"\]$/, (m) => `[data-plate="${m[1]}"]`],
];

/** Селектор продукта для обозначения прототипа; null — элемента в продукте нет (облачко пропускается). */
export function productTarget(proto: string | null | undefined): string | null {
  if (!proto) return null;
  const own = KB_SHOW_TARGETS[proto] ?? SHARED_TARGETS[proto];
  if (own) return own;
  for (const [re, make] of PATTERNS) {
    const m = proto.match(re);
    if (m) return make(m);
  }
  return null;
}

/** Где искать элемент облачка: верхнее окно, открытое меню или рабочая область. */
export type TourRoot = 'window' | 'popover' | 'main';

/** Корень прототипа (`in`) → продукт; неизвестный — null (облачко пропускается). */
export function productRoot(proto: string | undefined): TourRoot | null | undefined {
  if (!proto) return undefined;
  if (proto === '.modal' || proto.startsWith('.modal ')) return 'window';
  if (proto === '.pop') return 'popover';
  if (proto === '#mbody') return 'main';
  return null;
}

/**
 * Куда подняться от найденного текста (`up` сценария): пункт меню прототипа `.mi` — пункт меню продукта,
 * строка «название — значение» карточки `.kv > div` — строка `KeyValues`. Неизвестное — null (облачко
 * пропускается).
 */
const UP_TARGETS: Readonly<Record<string, string>> = {
  '.mi': '[role=menuitem]',
  '.kv > div': 'dl > div',
  '.check-row': '[data-check-row]',
  '.ai-acc-h': '[data-ai-acc-head]',
  '.ai-lim': '[data-ai-limit-box]',
};

export function productUp(proto: string): string | null {
  return UP_TARGETS[proto] ?? null;
}

/**
 * Пояснения полей `kbUi.fields` записаны по кодам полей прототипа (`ne-fio`, `og-name`): здесь — какая
 * форма продукта какой форме прототипа соответствует. Форма на странице — по экрану, окно формы — по
 * ключу словаря его заголовка (название записи в кавычках не сравнивается). Задача экрана с формой
 * добавляет свою строку; у формы без строки пояснение берётся, только если поле с таким названием в
 * справочнике одно. Несколько форм прототипа на одном экране — коды через «|» (на «Настройках» — поля
 * вкладки `st-…` и блока «Telegram-уведомления» `tgn-…`, прототип v111).
 */
const KB_FIELD_SCREENS: Readonly<Record<string, string>> = {
  'org.main': 'og',
  'org.settings': 'st|tgn',
  // «Вывод» витрины: шаблон и «Глазами организации» — `dm-…`, параметры шаблона — `dmp-…`.
  'dm.out': 'dm|dmp',
};

const KB_FIELD_WINDOWS: Readonly<Partial<Record<UiTextKey, string>>> = {
  // Моя организация
  'money.org.dialog.new': 'oa',
  // Контрагенты
  'cp.form.title_new': 'nc',
  // Задачи
  'task.form.new': 'tk',
  'task.form.edit': 'tk',
  // Показатели контрагентов
  'kpi.indicator.new': 'ki',
  'kpi.indicator.title': 'ki',
  // Сотрудники и роли
  'staff.new.title': 'ne',
  'roles.new.title': 'nr',
  // Мой профиль
  'profile.title': 'pf',
  // Витрина данных
  'dm.tok.new.title': 'dk',
  'dm.ask.title': 'dq',
  'dm.ed.new': 'de',
};

/**
 * Окна, у которых в заголовке — название записи (открытый шаблон «Витрины данных» в Админке, ставка):
 * форма — по метке внутри окна. Проверяется раньше заголовка.
 */
const KB_FIELD_MARKS: Readonly<Record<string, string>> = {
  '[data-dm-editor]': 'de',
  // «Новая ставка обслуживания»; из строки списка в заголовке — название контрагента.
  '[data-fee-tariff-dialog]': 'tf',
};

/** Заголовок окна формы без названия записи в кавычках: «Показатель «Выручка»» → «Показатель «…»». */
export function formTitle(title: string): string {
  return title.replace(/«[^»]*»/gu, '«…»');
}

/** Форма прототипа для полей: экран формы на странице, метка в окне или заголовок окна. */
export function fieldForm(
  where: { screen: string | null } | { title: string; has?: (selector: string) => boolean },
  t: Translate,
): string | undefined {
  if ('screen' in where) {
    return where.screen && Object.hasOwn(KB_FIELD_SCREENS, where.screen)
      ? KB_FIELD_SCREENS[where.screen]
      : undefined;
  }
  const { has } = where;
  const marked = has && Object.entries(KB_FIELD_MARKS).find(([sel]) => has(sel));
  if (marked) return marked[1];
  const title = formTitle(where.title);
  for (const [key, prefix] of Object.entries(KB_FIELD_WINDOWS)) {
    if (formTitle(t(key as UiTextKey)) === title) return prefix;
  }
  return undefined;
}

type FieldTexts = Readonly<Record<string, { n?: string | undefined; x?: string | undefined }>>;

/** Пояснение поля по названию: своя запись по названию, иначе по коду поля формы прототипа. */
export function fieldText(
  fields: FieldTexts | undefined,
  label: string,
  prefix: string | undefined,
): string | undefined {
  if (!fields) return undefined;
  const own = Object.hasOwn(fields, label) ? fields[label]?.x : undefined;
  if (own) return own;
  const same = Object.entries(fields).filter(([, v]) => v.n === label && v.x);
  if (prefix) {
    const forms = prefix.split('|');
    return same.find(([k]) => forms.some((f) => k.startsWith(`${f}-`)))?.[1].x;
  }
  return same.length === 1 ? same[0]![1].x : undefined;
}
