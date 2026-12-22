import { demoSiteSnapshot } from '@buhuchet/db/seed';
import { SiteSnapshot } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import demoDB from '../../../../../spec/data/demoDB.json';

// Сайт-образец демо-организации (доработки 20.12.2026, сайт П10): снимок demoDB.json принимает та же схема, что
// у черновика редактора, — иначе образец нельзя было бы ни поправить, ни опубликовать снова.
describe('сайт-образец демо-организации', () => {
  it('черновик и опубликованная копия проходят схему снимка сайта', () => {
    const demo = demoDB as unknown as {
      organization: { name: string; site: Record<'draft' | 'pub', never> };
    };
    const org = { name: demo.organization.name, head: null };
    for (const key of ['draft', 'pub'] as const) {
      const snap = SiteSnapshot.safeParse(demoSiteSnapshot(demo.organization.site[key], org));
      expect(snap.error?.issues ?? [], key).toEqual([]);
    }
  });
});
