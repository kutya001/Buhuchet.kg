/*
 * ИИ администратора платформы (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`): свой набор
 * функций и свои доступы по разделам Админки. Подтвердить оплату, изменить цены, создать, заблокировать или
 * удалить организацию, сбросить пароль, закрыть сеансы и опубликовать новость ИИ не может: таких функций нет. Рассылка,
 * правка статей, шаблоны и дашборды Витрины (версии 224 и 226, П6) — отдельными доступами, которые сначала
 * выключены.
 */

/** Разделы таблицы «Что доступно ИИ администратора» (прототип `AIA_SECS`), в порядке таблицы. */
export const AI_ADMIN_SECTIONS = [
  'orgs',
  'users',
  'pii',
  'leads',
  'subs',
  'reqs',
  'runs',
  'store',
  'dicts',
  'kb',
  'arts',
  'dm',
  'dash',
  'run',
  'tg',
  'cast',
  'docs',
  'log',
] as const;
export type AiAdminSection = (typeof AI_ADMIN_SECTIONS)[number];
export const isAiAdminSection = (s: string): s is AiAdminSection =>
  (AI_ADMIN_SECTIONS as readonly string[]).includes(s);

/** Разделы, где ИИ может предлагать изменения. */
export const AI_ADMIN_WRITE: ReadonlySet<AiAdminSection> = new Set([
  'leads',
  'reqs',
  'dicts',
  'kb',
  'arts',
  'dm',
  'dash',
  'cast',
]);
/** «Предлагать изменения» сначала выключено (прототип v224 `w0`). */
const WRITE_OFF_FIRST: ReadonlySet<AiAdminSection> = new Set(['arts', 'dm', 'dash', 'cast']);
/** Раздел только из изменений: «Читать» у него нет (прототип v224 `wo`). */
export const AI_ADMIN_WRITE_ONLY: ReadonlySet<AiAdminSection> = new Set(['arts', 'cast']);

export type AiAdminAccess = Partial<Record<AiAdminSection, { r: boolean; w: boolean }>>;

/** Записанные галочки раздела; записи нет — как сначала. */
export const aiAdminAccessRow = (access: AiAdminAccess, section: AiAdminSection) =>
  access[section] ?? { r: true, w: !WRITE_OFF_FIRST.has(section) };

/** Что открыто: без «Читать» нет и «Предлагать изменения» (прототип `aiaAcc`). */
export function aiAdminAccessOf(access: AiAdminAccess, section: AiAdminSection) {
  const row = aiAdminAccessRow(access, section);
  const read = AI_ADMIN_WRITE_ONLY.has(section) || row.r;
  return { read, write: read && row.w && AI_ADMIN_WRITE.has(section) };
}

/** Рассылок в Telegram через ИИ — не больше стольких в сутки (версия 224, П6; прототип `AIA_CAST_DAY`). */
export const AI_CAST_DAY = 3;

/** Чем делят номер: пробел, скобки, точка и любой дефис. */
const SEP = '[\\s().\\u2010-\\u2015-]';
/**
 * Номер с «+» или 996, российский и казахстанский без «+», местный с нуля и девятизначный без нуля. Вид
 * «505 890 076» похож на сумму: за ним не должно быть цифр, копеек и слова «сом».
 */
const PHONE = new RegExp(
  [
    `\\+\\d(?:${SEP}*\\d){9,14}(?!\\d)`,
    `(?:\\b996|\\b0)${SEP}*\\d{3}${SEP}*\\d{2,3}${SEP}*\\d{2,3}(?:${SEP}*\\d{2})?\\b`,
    `\\b[579]\\d{2}${SEP}\\d{2}${SEP}\\d{2}${SEP}\\d{2}\\b`,
    `(?<!\\d ?)[579]\\d{2}[ \\u2010-\\u2015-]\\d{3}[ \\u2010-\\u2015-]\\d{3}(?![\\d,.]*\\d|\\s*сом)`,
    '\\b[3579]\\d{8}\\b',
    '\\b7\\d{10}\\b',
  ].join('|'),
  'g',
);
/** Длина имени ограничена, чтобы разбор не замедлялся на длинной строке без «@». */
const EMAIL = /[\w.+-]{1,64}@[\w-]+\.[\w.]+/g;
/** Слово «пароль», «код» или «пин», а рядом — цифры или слово латиницей; либо всё сообщение — одни цифры. */
const CODE =
  /(?<![а-яё])(?:парол[а-яё]*|код(?:а|у|ом|ы)?|пин(?:-?код[а-яё]*)?|pin|password|passwd)(?![а-яё])[\s\S]{0,30}?(?:\d{3}|[a-z][\w!@#$%^&*-]{3,})|^\s*\d{4,8}\s*$/i;

/** Телефоны и почта в тексте: на их месте слово (прототип v224 `aiaHid`). */
export const aiHideContacts = (text: string, hidden: string): string =>
  text.replace(EMAIL, hidden).replace(PHONE, hidden);

/** Имя в Telegram: «@имя» не внутри слова и ссылка `t.me/имя`. */
const TELEGRAM = /(^|[^\p{L}\d_])(?:@[a-z]\w{3,}|(?:t|telegram)\.me\/[+\w]+)/giu;

/** То же и имена в Telegram: по выключателю «Телефоны и почта», а в «Журнале ИИ» — всегда (версия 226). */
export const aiHidePersonal = (text: string, hidden: string): string =>
  aiHideContacts(text, hidden).replace(TELEGRAM, `$1${hidden}`);

/** Строка похожа на код или пароль: ИИ не получает её целиком (прототип v224 `aiaTgTxt`). */
export const aiLooksSecret = (text: string): boolean => CODE.test(text);
