import { OrganizationInputError } from '@buhuchet/db/organizations';
import { slugFree, slugOf } from '@buhuchet/domain';

/** Сколько раз подобрать адрес заново, если его заняли между чтением занятых и созданием. */
export const ORG_SLUG_TRIES = 5;

/**
 * Создать организацию на первом свободном адресе страницы по названию (прототип slugFree). Список
 * занятых читается до транзакции создания, поэтому две одновременные заявки или «Новая организация»
 * с одним названием могли получить один адрес, и вторая падала «адрес занят» (аудит 06.12.2026, Н-40).
 * Теперь отказ по адресу — повтор со следующим свободным: занятый добавляется в список; после
 * `ORG_SLUG_TRIES` попыток отказ уходит как был. Транзакция создания откатывается целиком, поэтому
 * повтор безопасен.
 */
export async function createWithFreeSlug<T>(
  name: string,
  taken: readonly string[],
  create: (slug: string) => Promise<T>,
): Promise<T> {
  const busy = [...taken];
  for (let attempt = 1; ; attempt++) {
    const slug = slugFree(slugOf(name), busy);
    try {
      return await create(slug);
    } catch (err) {
      if (!(err instanceof OrganizationInputError) || err.field !== 'slug') throw err;
      if (attempt >= ORG_SLUG_TRIES) throw err;
      busy.push(slug);
    }
  }
}
