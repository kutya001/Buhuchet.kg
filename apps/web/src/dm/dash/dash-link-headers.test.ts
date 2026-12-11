import { describe, expect, it } from 'vitest';
import { DLINK_HEADERS, DLINK_PATH, SECURITY_HEADERS, SITE_PAGES } from '../../site-headers';
import config from '../../../next.config';

// Дашборд по ссылке с кодом (доработки 11.12.2026: дашборды, блок 5, пункт 5): адрес ссылки — половина
// пропуска, он не уходит на другие сайты и не индексируется; общие заголовки (рамки, CSP) тоже действуют.
describe('заголовки страницы дашборда по ссылке', () => {
  it('без Referer и без индексации, поверх общих заголовков страниц', async () => {
    expect(DLINK_PATH).toBe('/d/:slug');
    expect(new RegExp(`^${SITE_PAGES}$`).test('/d/AbCdEfGhIjKlMnOpQrStUv')).toBe(true);
    expect(DLINK_HEADERS).toContainEqual({ key: 'Referrer-Policy', value: 'no-referrer' });
    expect(DLINK_HEADERS).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
    const general = SECURITY_HEADERS.map((h) => h.key);
    expect(general).toContain('X-Frame-Options');
    expect(DLINK_HEADERS.map((h) => h.key)).not.toContain('Content-Security-Policy');
    // Сайт отдаёт их после общих: Referrer-Policy страницы ссылки заменяет общую.
    const rules = (await config.headers?.()) ?? [];
    const general0 = rules.findIndex((r) => r.source === SITE_PAGES);
    const own = rules.findIndex((r) => r.source === DLINK_PATH);
    expect(general0).toBeGreaterThanOrEqual(0);
    expect(own).toBeGreaterThan(general0);
    expect(rules[own]!.headers).toEqual(DLINK_HEADERS);
  });
});
