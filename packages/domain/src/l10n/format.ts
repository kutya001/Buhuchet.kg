/*
 * Языки и подстановки словаря — отдельно от самого словаря (`UI_TEXTS`, около 1 МБ текстов): экраны
 * сайта берут отсюда `formatText`, и тексты по умолчанию не попадают в скрипт страницы (аудит
 * 06.12.2026, Н-59).
 */

/**
 * Языки интерфейса (ТЗ, Админка → «Локализация»). Сейчас язык один — русский; добавление языка
 * заложено: у каждого текста словаря есть язык, непереведённые тексты показываются на русском.
 */
export const UI_LANGUAGES = ['ru'] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];
export const DEFAULT_UI_LANGUAGE: UiLanguage = 'ru';

/** Подстановки в текст: `{from}`, `{total}` и т. п. */
export type UiTextParams = Readonly<Record<string, string | number>>;

/** Подстановка в тексте словаря: имя может быть из нескольких слов — `{первый месяц}` (прототип v215). */
export const PLACEHOLDERS = /\{([\p{L}\p{N}_]+(?: [\p{L}\p{N}_]+)*)\}/gu;

/**
 * Текст с подстановками: `{имя}` заменяется значением; подстановки без значения остаются как есть. Имя —
 * латиницей или кириллицей: тексты лендинга из refDB.json пишут `{телефон}`, `{год}` (прототип `LT`).
 */
export function formatText(template: string, params?: UiTextParams): string {
  if (!params) return template;
  return template.replace(PLACEHOLDERS, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}
