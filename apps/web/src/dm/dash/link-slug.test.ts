import { DM_LINK_SLUG_RE } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { DM_NO_LINK, linkSlugForApi } from './link-slug';

// Страница `/d/<адрес>` (доработки 11.12.2026: дашборды, блок 5, пункт 5; docs/typical-mistakes.md № 143):
// адрес неверного вида в путь запроса к API не попадает.

describe('linkSlugForApi', () => {
  it('адрес верного вида — как есть', () => {
    const slug = 'aZ09'.repeat(5) + 'Qw';
    expect(linkSlugForApi(slug)).toBe(slug);
  });

  it('раскодированный обход пути, пустой, короткий, длинный и с другими знаками — адрес без ссылки', () => {
    for (const bad of [
      '../dm/links/form',
      '..%2Fdm%2Flinks%2Fform',
      '..',
      '',
      'a'.repeat(21),
      'a'.repeat(23),
      `${'a'.repeat(21)}-`,
      `${'a'.repeat(21)}?`,
    ]) {
      expect(linkSlugForApi(bad), bad).toBe(DM_NO_LINK);
    }
  });

  it('адрес без ссылки сам верного вида: сервер отвечает как на неизвестную ссылку', () => {
    expect(DM_NO_LINK).toMatch(DM_LINK_SLUG_RE);
  });
});
