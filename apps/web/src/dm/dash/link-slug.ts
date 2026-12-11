import { DM_LINK_SLUG_RE } from '@buhuchet/domain';

/**
 * Адрес, которого нет ни у одной ссылки: вместо адреса неверного вида (docs/typical-mistakes.md № 143).
 * Next раскодирует `%2F` в части пути, а клиент API подставляет её в путь запроса как есть —
 * `/d/..%2Fdm%2Flinks` увёл бы запрос браузера вошедшего сотрудника на другой метод API. Сервер встречает
 * такой адрес как неизвестную ссылку: ввод кода, неверный код считается адресу человека — то же, что и
 * для адреса неверного вида.
 */
export const DM_NO_LINK = '0'.repeat(22);

/** Адрес ссылки для запросов к API: верного вида — как есть, иначе `DM_NO_LINK`. */
export function linkSlugForApi(slug: string): string {
  return DM_LINK_SLUG_RE.test(slug) ? slug : DM_NO_LINK;
}
