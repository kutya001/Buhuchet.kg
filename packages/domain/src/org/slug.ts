/** Транслитерация для адресов страниц (прототип core/utils.js, TRL). */
const TRANSLIT: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  ң: 'ng',
  о: 'o',
  ө: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ү: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

const SLUG_MAX = 30;

/**
 * Латинское имя для адреса страницы по названию: «ОсОО «Бухгалтер Плюс»» → buhgalter-plyus.
 * Форма собственности в начале и кавычки отбрасываются (прототип core/utils.js, slugOf).
 */
export function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/^\s*(осоо|оао|зао|ао|оо|ип|гп|мп|чп|ф\/х|кх|оф)\s+/, '')
    .replace(/[«»"'“”„]/g, '')
    .replace(/[а-яёңөү]/g, (c) => TRANSLIT[c] ?? '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}

/**
 * Занятые слова — адреса самой программы: ссылки контрагентов buhuchet.kg/<адрес>/inn/<ИНН> не должны
 * пересекаться с ними (прототип modules/org.js, SLUG_BUSY, v58).
 */
export const RESERVED_SLUGS: readonly string[] = [
  'api',
  'admin',
  'login',
  'logout',
  'auth',
  'signup',
  'register',
  'reset',
  'password',
  'test',
  'www',
  'inn',
  'app',
  'help',
  'support',
  'docs',
  'static',
  'assets',
  'files',
  'mail',
  'status',
  'staging',
  'dev',
  'demo',
  'buhuchet',
  // Страница «Задать пароль» buhuchet.kg/setpass/<ключ> (доработки 14.11.2026, блок 1, пункт 3).
  // ОТКЛОНЕНИЕ: docs/deviations.md#Т-18
  'setpass',
  // Страница конфиденциальности про Google Диск buhuchet.kg/privacy (доработки 08.12.2026, П6).
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-172
  'privacy',
  // Окно «Разрешить Claude доступ?» buhuchet.kg/ai-connect (доработки 25.12.2026, П4).
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-237
  'ai-connect',
  // Названия государственных органов и банков (доработки 20.12.2026, сайт П1; прототип v212 `SLUG_BUSY`):
  // организация не выдаст свой сайт за чужой. Адрес, который уже стоит у организации, не меняется
  // (`slugProblem` с `current`).
  'gns',
  'sti',
  'salyk',
  'nalog',
  'socfond',
  'sf',
  'nbkr',
  'nbr',
  'minjust',
  'minfin',
  'mvd',
  'gkns',
  'gov',
  'tunduk',
  'kazna',
  'customs',
  'bazhy',
  'stat',
  'nsk',
  'cbd',
  'bank',
  'mbank',
  'optima',
  'kicb',
  'rsk',
  'demir',
  'demirbank',
  'bakai',
  'aiyl',
  'aiylbank',
  'kompanion',
  'elcart',
  'finca',
  'dos-kredobank',
  'keremet',
  'halyk',
  'eldik',
  'kyrgyzpost',
];

/**
 * Первый свободный адрес: name, name-2, name-3… (прототип core/utils.js, slugFree). Занятые слова
 * программы тоже пропускаются, чтобы предложенный адрес можно было сохранить.
 */
export function slugFree(base: string, taken: readonly string[]): string {
  const b = base.length >= 3 ? base : (base ? `${base}-org` : 'org').slice(0, SLUG_MAX);
  let slug = b;
  for (let i = 2; taken.includes(slug) || RESERVED_SLUGS.includes(slug); i++) {
    const tail = `-${i}`;
    slug = b.slice(0, SLUG_MAX - tail.length).replace(/-+$/, '') + tail;
  }
  return slug;
}

/** Адрес страницы организации: 3–30 символов, строчные латинские буквы, цифры и дефис. */
export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9-]{3,30}$/.test(slug);
}

/** Что не так с адресом страницы организации; занят ли он другой организацией, проверяет база. */
export type SlugProblem = 'slug_invalid' | 'slug_reserved';

/** Сколько прежних адресов организация держит за собой одновременно (каждый — 90 дней): больше — отказ. */
export const SLUG_HELD_MAX = 5;

/** Тексты под полем «Адрес страницы организации» (прототип modules/org.js, slugErr). */
export const SLUG_MESSAGES: Record<SlugProblem | 'slug_taken' | 'slug_many', string> = {
  slug_invalid: '3–30 символов: строчные латинские буквы, цифры и дефис',
  slug_reserved: 'Этот адрес занят, выберите другой',
  slug_taken: 'Такой адрес уже занят другой организацией',
  slug_many: 'Адрес меняли слишком часто. Можно вернуть один из прежних или попробовать позже',
};

/**
 * Проверка адреса страницы в том же порядке, что в прототипе: формат, затем занятые слова. `current` —
 * адрес, который уже стоит у организации: его сохранение не отказывает, даже если слово стало занятым
 * позже (доработки 20.12.2026, сайт П1: «адреса уже работающих организаций не меняются»).
 */
export function slugProblem(slug: string, current?: string | null): SlugProblem | null {
  if (!isValidSlug(slug)) return 'slug_invalid';
  return RESERVED_SLUGS.includes(slug) && slug !== current ? 'slug_reserved' : null;
}
