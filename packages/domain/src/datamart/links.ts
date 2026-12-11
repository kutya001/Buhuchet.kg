import { addDays, bishkekDate, diffDays, type IsoDate } from '../common/dates';

/*
 * Ссылки на дашборды с кодом (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блоки
 * 5, 6 и 8; прототип v207 `modules/vitrina-links.js`). Адрес — 22 случайных знака [A-Za-z0-9] (больше
 * 128 бит), код — 2 цифры и 2 латинские буквы в любом порядке, большие и маленькие буквы различаются.
 * Адрес и код хранятся зашифрованными (их показывают снова) и хешами (по ним ищет и проверяет база).
 * Случайные числа и «сейчас» — параметрами.
 */

/** Сроки ссылки, дней; продления нет (блок 5, пункт 2; прототип `DL_TERMS`). */
export const DM_LINK_TERMS = [7, 30, 90, 180] as const;
export type DmLinkTerm = (typeof DM_LINK_TERMS)[number];
export const DM_LINK_DEFAULT_TERM: DmLinkTerm = 30;
/** Действующих ссылок на организацию — не больше 20, отдельно от токенов (прототип `DL_MAX`). */
export const DM_LINKS_LIVE_MAX = 20;
/** Название ссылки — обязательно, до 80 знаков. */
export const DM_LINK_NAME_MAX = 80;
/** «Как вас зовут» на странице по ссылке — обязательно, до 60 знаков. */
export const DM_LINK_VISITOR_MAX = 60;
/** 5 неверных кодов подряд — ввод по ссылке закрыт на 15 минут (блок 8, пункт 2). */
export const DM_LINK_TRIES = 5;
export const DM_LINK_LOCK_MINUTES = 15;
/** 10 неверных кодов за сутки — ссылка закрыта до «Сменить код» (блок 8, пункт 3). */
export const DM_LINK_DAY_MAX = 10;
/** С одного адреса IP 3 неверных кода за час по всем ссылкам — адрес ждёт час (блок 8, пункт 4). */
export const DM_LINK_IP_MAX = 3;
export const DM_LINK_IP_WINDOW_MINUTES = 60;
export const DM_LINK_IP_LOCK_MINUTES = 60;
/** Верный код браузер помнит сутки (блок 5, пункт 5). */
export const DM_LINK_REMEMBER_DAYS = 1;
/** Запомненных браузеров у ссылки — не больше (по рекомендации, как у страницы контрагента). */
export const DM_LINK_GRANTS_MAX = 50;
/** Открытий ссылки — не больше 30 в минуту (блок 8, пункт 5). */
export const DM_LINK_PER_MINUTE = 30;
/** Журнал открытий хранится год (блок 6, пункт 5). */
export const DM_LINK_LOG_KEEP_DAYS = 365;
/** Напоминание о конце срока — за 7 дней; ссылке на 7 дней не приходит (блок 5, пункт 12). */
export const DM_LINK_SOON_DAYS = 7;
/** Длина адреса ссылки. */
export const DM_LINK_SLUG_CHARS = 22;

export const DM_LINK_SLUG_RE = /^[A-Za-z0-9]{22}$/;
/** Ровно 4 знака: 2 цифры и 2 латинские буквы в любом порядке (прототип `DL_CODE_RE`). */
export const DM_LINK_CODE_RE =
  /^(?=(?:[^0-9]*[0-9]){2}[^0-9]*$)(?=(?:[^A-Za-z]*[A-Za-z]){2}[^A-Za-z]*$)[0-9A-Za-z]{4}$/;

const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE62 = DIGITS + LETTERS;

/** Случайное целое от 0 до n−1 без смещения (даёт адаптер: `crypto.randomInt`). */
export type RandomInt = (n: number) => number;

/**
 * Код ссылки (прототип `dlCode`): две цифры и две буквы, порядок знаков перемешан (Фишер — Йетс).
 * Вариантов — 1 622 400.
 */
export function dmLinkCode(randomInt: RandomInt): string {
  const s = [
    DIGITS[randomInt(10)]!,
    DIGITS[randomInt(10)]!,
    LETTERS[randomInt(52)]!,
    LETTERS[randomInt(52)]!,
  ];
  for (let i = 3; i > 0; i--) {
    const j = randomInt(i + 1);
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  return s.join('');
}

/** Адрес ссылки: 22 знака [A-Za-z0-9], около 131 бита. */
export function dmLinkSlug(randomInt: RandomInt): string {
  let out = '';
  for (let i = 0; i < DM_LINK_SLUG_CHARS; i++) out += BASE62[randomInt(62)]!;
  return out;
}

/** «Действует до» — день по Бишкеку: сегодня + срок (прототип `till = addDays(TODAY, term)`). */
export function dmLinkTill(now: Date, term: number): IsoDate {
  return addDays(bishkekDate(now), term);
}

export const DM_LINK_STATES = ['active', 'expired', 'revoked', 'closed'] as const;
export type DmLinkState = (typeof DM_LINK_STATES)[number];

export interface DmLinkFacts {
  till: IsoDate;
  revokedAt: Date | null;
  closedAt: Date | null;
}

/**
 * Состояние ссылки (прототип `dlSt`): «Отозвана» → «Истекла» (день «Действует до» по Бишкеку прошёл) →
 * «Закрыта» (неверные коды) → «Действует».
 */
export function dmLinkState(l: DmLinkFacts, now: Date): DmLinkState {
  if (l.revokedAt) return 'revoked';
  if (bishkekDate(now) > l.till) return 'expired';
  if (l.closedAt) return 'closed';
  return 'active';
}

/** Сколько дней осталось для напоминания «истекает» (1–7); ссылке на 7 дней и меньше — null. */
export function dmLinkSoonDays(l: { term: number; till: IsoDate }, now: Date): number | null {
  if (l.term <= DM_LINK_SOON_DAYS) return null;
  const days = diffDays(l.till, bishkekDate(now));
  return days >= 1 && days <= DM_LINK_SOON_DAYS ? days : null;
}

/**
 * Почему окно «+ Ссылка» не открывается (блок 5, пункт 2; прототип `dlNewDlg`), по порядку прототипа:
 * демо-организация, «Дашборды по ссылке» выключены, нет права, нет подходящего шаблона, предел 20.
 */
export const DM_LINK_REFUSALS = [
  'dm_link_demo',
  'dm_link_off',
  'dm_link_no_right',
  'dm_link_no_template',
  'dm_link_limit',
] as const;
export type DmLinkRefusal = (typeof DM_LINK_REFUSALS)[number];

export function dmLinkIssueRefusal(o: {
  demo: boolean;
  dashLinks: boolean;
  canLinks: boolean;
  templates: number;
  liveCount: number;
}): DmLinkRefusal | null {
  if (o.demo) return 'dm_link_demo';
  if (!o.dashLinks) return 'dm_link_off';
  if (!o.canLinks) return 'dm_link_no_right';
  if (o.templates === 0) return 'dm_link_no_template';
  return o.liveCount >= DM_LINKS_LIVE_MAX ? 'dm_link_limit' : null;
}

export type DmLinkNameProblem = 'required' | 'too_long';

export function dmLinkNameProblem(name: string): DmLinkNameProblem | null {
  const s = name.trim();
  if (!s) return 'required';
  if (s.length > DM_LINK_NAME_MAX) return 'too_long';
  return null;
}

/**
 * Текст из браузера для журнала открытий (имя, город): невидимые знаки и знаки направления письма убираются,
 * управляющие (перевод строки, табуляция, NUL) становятся пробелом, пробелы схлопываются (прототип
 * `replace(/\s+/g,' ')`) — в журнале не подделать строку и не сломать запись базы.
 */
export function dmLinkCleanText(text: string): string {
  return text
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Имя посетителя (очищенное `dmLinkCleanText`): пустое и длиннее 60 знаков — нельзя. */
export function dmLinkVisitorName(name: string): string | null {
  const s = dmLinkCleanText(name);
  return s && s.length <= DM_LINK_VISITOR_MAX ? s : null;
}

/** Итоги записи журнала открытий (блок 6, пункт 1): код хранится, подпись — из словаря. */
export const DM_LINK_LOG_RESULTS = ['open', 'wrong', 'closed', 'gone', 'param', 'refresh'] as const;
export type DmLinkLogResult = (typeof DM_LINK_LOG_RESULTS)[number];

/**
 * Итог ввода кода (функция базы `app.dm_link_try_code`): верный — `ok`; неверный — `wrong` и сколько
 * осталось попыток с адреса; ввод закрыт — `locked` до времени; адрес ждёт — `ip_locked`; ссылка закрыта
 * неверными кодами — `closed`; отозвана или истекла — `gone` (после верного кода, блок 5, пункт 5).
 */
export const DM_LINK_TRY_OUTCOMES = [
  'ok',
  'wrong',
  'locked',
  'ip_locked',
  'closed',
  'gone',
] as const;
export type DmLinkTryOutcome = (typeof DM_LINK_TRY_OUTCOMES)[number];

/**
 * Что показать на странице по ссылке до дашборда (функция базы `app.dm_link_state` и проверка в контексте
 * организации): ввод кода — `code` (и для неизвестной, отозванной, истёкшей, закрытой ссылки — снаружи
 * одинаково, блок 8, пункт 8), `ip_locked` — «Слишком много неверных кодов», `locked` — «Ввод кода временно
 * закрыт», `closed` — «Ссылка закрыта», `paused` — «Ссылка временно не работает» (переключатель выключен,
 * доступ закрыт по подписке, организация заблокирована, шаблон отключён, сломан или закрыт организации,
 * дашборда нет), `open` — дашборд.
 */
export const DM_LINK_PAGE_STATES = [
  'code',
  'ip_locked',
  'locked',
  'closed',
  'paused',
  'open',
] as const;
export type DmLinkPageState = (typeof DM_LINK_PAGE_STATES)[number];

/**
 * Запусков шаблонов по ссылкам одновременно на весь сайт — своё место (блок 8, пункт 5): места
 * сотрудников (`DM_RUN_SLOTS`) ссылки не занимают.
 */
export const DM_LINK_RUN_SLOTS = 1;

/**
 * Свежих запусков шаблона одной ссылки в минуту (ответ из общей памяти не считается): 3 запуска по
 * пределу времени 15 с — 45 с из 60, так одна ссылка с тяжёлым шаблоном не держит общее место ссылок
 * всё время; человеку хватает на смену параметров (docs/decisions.md п. О-98).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-179 — предела свежих запусков одной ссылки нет в ТЗ и прототипе.
export const DM_LINK_RUNS_PER_MINUTE = 3;

/**
 * Cookie страницы по ссылке: своя у каждой ссылки (путь `/api/d/<адрес>` — её запросы к API, а не сама
 * страница), запомненный код — на сутки.
 */
export const DM_LINK_COOKIE = 'bh_dl';
export const DM_LINK_COOKIE_SECURE = '__Secure-bh_dl';

/** Путь страницы по ссылке на сайте (прототип `#/d/<адрес>`, продукт — `buhuchet.kg/d/<адрес>`). */
export const dmLinkPath = (slug: string) => `/d/${slug}`;

/**
 * Полный адрес ссылки: адрес сайта без «/» в конце и путь. Без регулярного выражения: адрес сайта
 * приходит из окружения, а `/\/+$/` на строке из многих «/» перебирает за квадратичное время (CodeQL).
 */
export function dmLinkUrl(baseUrl: string, slug: string): string {
  let end = baseUrl.length;
  while (end > 0 && baseUrl.charCodeAt(end - 1) === 47) end -= 1;
  return `${baseUrl.slice(0, end)}${dmLinkPath(slug)}`;
}

/** Устройство открывшего для журнала (блок 6, пункт 1): «ПК» или «Телефон» по заголовку браузера. */
export function dmLinkDevice(userAgent: string): 'ПК' | 'Телефон' {
  return /Mobi|Android|iPhone|iPad/.test(userAgent) ? 'Телефон' : 'ПК';
}
