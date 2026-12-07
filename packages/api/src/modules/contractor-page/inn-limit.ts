import { takeDistinctRateLimit, type RateLimit } from '@buhuchet/db';
import type { Context } from 'hono';
import { createHash } from 'node:crypto';
import { clientIpSubject } from '../../client-ip';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';

/**
 * Перебор ИНН на странице контрагента по ссылке (аудит 06.12.2026, Н-23; ТЗ «Доработки 06.12.2026», П21):
 * с одного адреса — не больше 20 разных ИНН за час. ИНН, уже открытый с этого адреса за час, проходит
 * без счёта: клиент возвращается на свою страницу сколько угодно.
 */
export const PAGE_INN_RATE_LIMIT: RateLimit = { kind: 'cp_inn_ip', max: 20, windowSeconds: 3600 };

/** Ответ сверх предела — одинаковый для существующей и несуществующей страницы (П21). */
export const PAGE_INN_LIMITED_TEXT = 'Слишком много попыток, попробуйте позже';

/**
 * Занять место ИНН с адреса запроса — до поиска страницы: по ответу сверх предела не видно, есть ли
 * такая страница. На стенде и рабочем сайте предел действует всегда; на своём компьютере и в тестах API —
 * только у запроса с X-Forwarded-For (без него все запросы шли бы с одного общего адреса «unknown»).
 * Сквозные тесты идут через Next, а он сам ставит X-Forwarded-For по адресу соединения: тест страницы
 * контрагента без своего случайного адреса делит предел 20 ИНН в час со всеми такими тестами машины.
 * В базе — только хеши адреса и ссылки.
 * true — предел исчерпан.
 */
export async function pageInnLimited(
  c: Context<AppEnv>,
  deps: ApiDeps,
  slug: string,
  inn: string,
): Promise<boolean> {
  const deployed = deps.config.APP_ENV === 'staging' || deps.config.APP_ENV === 'production';
  if (!deployed && !c.req.header('x-forwarded-for')?.trim()) return false;
  const item = createHash('sha256').update(`cp-inn:${slug}/${inn}`, 'utf8').digest('hex');
  const ok = await takeDistinctRateLimit(
    deps.db,
    PAGE_INN_RATE_LIMIT,
    clientIpSubject(c, deps, 'cp-inn'),
    item,
  );
  return !ok;
}
