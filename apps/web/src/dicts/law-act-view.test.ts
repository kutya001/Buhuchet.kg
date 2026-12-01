import { describe, expect, it } from 'vitest';
import { lawUses } from './law-act-view';

// «Где используется» в окне акта (прототип lawUses; план разработки 01.12.2026, этап 2, П11).

const link = (act: string, edition: string | null) => ({
  dict: 'taxes' as const,
  code: 'НАЛ-01',
  act,
  place: 'ст. 1',
  edition,
  url: null,
  exact: true,
  opensAt: '',
  verify: false,
});

describe('lawUses', () => {
  it('считает ссылки на акт по редакциям, без редакции — «—»', () => {
    const catalog = {
      acts: [],
      links: [
        link('nk', '2026-08-06'),
        link('tk', '2026-08-06'),
        link('nk', '2026-08-06'),
        link('nk', null),
        link('nk', '2025-01-01'),
      ],
    };
    expect(lawUses(catalog, 'nk')).toEqual({
      n: 4,
      by: [
        ['06.08.2026', 2],
        ['—', 1],
        ['01.01.2025', 1],
      ],
    });
    expect(lawUses(catalog, 'pkm')).toEqual({ n: 0, by: [] });
  });
});
