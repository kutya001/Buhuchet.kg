/**
 * Какие тексты словаря уходят в страницу вне программы (аудит 06.12.2026, Н-60): словарь целиком —
 * около 1 МБ, а лендингу, входу и странице контрагента нужна его малая часть. Строка — начало ключа
 * (с точкой на конце) или ключ целиком. Что страница может показать, проверяет `page-texts.test.ts`:
 * он проходит по импортам страницы и ищет ключи словаря в её коде — новый ключ вне списка красит тест.
 * Программа (`/app`) получает словарь целиком отдельным запросом (`ProgramTexts`); со страницей —
 * только тексты отказа этого запроса (`program`).
 */
export const PAGE_TEXTS = {
  landing: [
    'land.',
    'nav.',
    'tab.',
    'add.',
    'err.',
    'auth.',
    'toast.',
    'form.',
    'btn.',
    'window.',
    'plates.',
    'monthsel.',
    'video.',
    'health.',
    'locale.',
    // «В работе» и «Сдан» в окне «Как это выглядит».
    'status.report.in_progress',
    'status.report.submitted',
    // Подписи модулей и вкладок для показа программы на лендинге (реестр оболочки).
    'kb.title',
    'report.month.',
    'files.tab.',
    'pdicts.add.',
    'pdicts.gked.add',
    'pdicts.law.act_add',
    'pdicts.law.add_export',
    'pdicts.law.add_import',
    'pdicts.smz.add_wage',
    'pdicts.smz.add_rate',
  ],
  login: ['auth.', 'profile.', 'shell.', 'err.', 'toast.', 'form.', 'health.', 'locale.', 'land.'],
  // «Разрешить … доступ?» (доработки 25.12.2026, П4).
  aiConnect: [
    'ai.consent.',
    'ai.act.',
    'ai.stop.sub',
    'err.',
    'toast.',
    'auth.brand_mode',
    'form.',
    'health.',
    'locale.',
    'ai.test.',
  ],
  setpass: [
    'setpass.',
    'auth.',
    'profile.',
    'shell.',
    'err.',
    'toast.',
    'form.',
    'health.',
    'locale.',
    'land.',
  ],
  contractorPage: [
    'pub.',
    'cppage.',
    'cph.',
    'tgn.',
    'files.',
    'money.',
    'status.',
    'err.',
    'toast.',
    'form.',
    'btn.',
    'window.',
    'plates.',
    'monthsel.',
    'auth.',
    'health.',
    'locale.',
    'land.',
    'report.month.',
    'telegram.via',
    'ai.via',
    'ai.via_undo',
    // «Видео» в «Помощи» (прототип v220): окно видео — то же, что на лендинге и в программе.
    'video.',
    'tab.',
    'kb.title',
    // Блок «Дашборды» (доработки 11.12.2026: дашборды, блок 7): просмотр дашборда.
    'dm.dd.',
    'dm.pub.retry',
    // Режим «Изменить» лежит в том же коде дашборда (этап 2), на странице не включается.
    'dm.de.',
  ],
  // Дашборд по ссылке с кодом (`/d/<адрес>`, доработки 11.12.2026: дашборды, блок 5, пункт 5).
  dashLink: [
    'dm.pub.',
    'dm.dd.',
    // Режим «Изменить» лежит в том же коде дашборда (этап 2), на странице по ссылке не включается.
    'dm.de.',
    'dm.par.',
    'dm.out.',
    'status.',
    'err.',
    'toast.',
    'form.',
    'btn.',
    'window.',
    'monthsel.',
    'report.month.',
    'plates.',
    'auth.',
    'health.',
    'locale.',
    'land.',
  ],
  // Сайт организации для посетителя (`/<адрес>`, доработки 20.12.2026, сайт П2): разметка блоков, «Написать нам», «Пожаловаться»,
  // карта; окна и уведомления — тексты оболочки окон.
  site: [
    'site.b.',
    'site.btn.',
    'site.pub.',
    'site.cmp.',
    'site.map.',
    'site.fm.',
    'site.moved',
    'site.nf.',
    'err.',
    'toast.',
    'form.',
    'btn.',
    'window.',
    'plates.',
    'monthsel.',
    'report.month.',
    'health.',
    'locale.',
  ],
  health: ['health.', 'err.', 'auth.', 'form.', 'locale.'],
  program: ['err.network', 'err.unknown', 'grid.retry'],
} as const satisfies Record<string, readonly string[]>;

export type TextsPage = keyof typeof PAGE_TEXTS;

/** Покрывает ли строка списка ключ: начало ключа с точкой или ключ целиком. */
export function textCovered(key: string, entries: readonly string[]): boolean {
  return entries.some((e) => (e.endsWith('.') ? key.startsWith(e) : key === e));
}

/** Тексты словаря для страницы `page`. */
export function pageTexts(
  texts: Readonly<Record<string, string>>,
  page: TextsPage,
): Record<string, string> {
  const entries = PAGE_TEXTS[page];
  return Object.fromEntries(Object.entries(texts).filter(([k]) => textCovered(k, entries)));
}
