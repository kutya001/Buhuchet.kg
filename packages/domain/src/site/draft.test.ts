import { describe, expect, it } from 'vitest';
import { siteBlockNew, siteSnapNew, siteSnapshotProblems } from './draft';

const org = { name: 'ОсОО «Ахты»', head: 'Касымова Айгуль' };
const seq = () => {
  let n = 0;
  return () => `b${++n}`;
};

describe('Сайт организации: новый черновик по шаблону (прототип siteSnapNew)', () => {
  it('тема шаблона без значений (шаблонов в базе нет) — тема по умолчанию, как рисует прототип', () => {
    const empty = siteSnapNew({ id: 'std', theme: {}, blocks: ['head', 'foot'] }, org, seq());
    expect(empty.theme).toEqual({
      accent: '#2563eb',
      mode: 'white',
      font: 'inter',
      radius: 'm',
      anim: 'up',
    });
    const own = siteSnapNew(
      { id: 'card', theme: { accent: '#0f766e', radius: 'l' }, blocks: [] },
      org,
      seq(),
    );
    expect(own.theme).toMatchObject({ accent: '#0f766e', radius: 'l', mode: 'white' });
  });

  it('блоки шаблона с шириной и фоном, шапка и подвал на весь ряд, неизвестный код пропущен', () => {
    const snap = siteSnapNew(
      {
        id: 'std',
        theme: { accent: '#2563eb', mode: 'white', font: 'inter', radius: 'm', anim: 'up' },
        blocks: [
          'head',
          'hero',
          { k: 'contacts', w: 6, bg: 'soft' },
          { k: 'write', w: 5 },
          { k: 'cab', w: 1 },
          'nope',
          { k: 'foot', w: 6 },
        ],
      },
      org,
      seq(),
    );
    expect(snap.blocks.map((b) => [b.k, b.w, b.bg])).toEqual([
      ['head', 12, ''],
      ['hero', 12, ''],
      ['contacts', 6, 'soft'],
      // Ширина — любая от 3 до 12 колонок (ТЗ П3: «7 и 5 колонок»), меньше 3 — 3.
      ['write', 5, ''],
      ['cab', 3, ''],
      ['foot', 12, ''],
    ]);
    expect(snap.btns.map((b) => [b.k, b.org, b.head])).toEqual([
      ['call', true, true],
      ['mail', true, false],
    ]);
    expect(snap.seo).toEqual({ title: '', desc: '', img: null });
    expect(siteSnapshotProblems(snap)).toEqual([]);
  });

  it('тексты по умолчанию берут название и руководителя из «Основного»', () => {
    expect(siteBlockNew('hero', org, seq()).title).toBe('ОсОО «Ахты»');
    expect(siteBlockNew('about', org, seq()).text).toContain('Руководитель — Касымова Айгуль.');
    expect(siteBlockNew('about', { name: '', head: null }, seq()).text).toMatch(/^Наша фирма — /);
    expect(siteBlockNew('clients', org, seq())).toMatchObject({
      title: 'Наши клиенты',
      sub: 'У нас обслуживаются',
    });
  });

  it('правила снимка: шапка, подвал, «по одному», номера, кнопки шапки, предел карточек', () => {
    const b = (id: string, k: Parameters<typeof siteBlockNew>[0], items?: unknown[]) => ({
      id,
      k,
      items,
    });
    expect(
      siteSnapshotProblems({
        blocks: [
          b('1', 'hero'),
          b('2', 'hero'),
          b('2', 'clients', Array(11).fill({})),
          b('4', 'head'),
        ],
        btns: [1, 2, 3, 4].map((i) => ({ id: 'k', head: i > 0 })),
      }),
    ).toEqual([
      'head_first',
      'foot_last',
      'fixed_once',
      'one_block',
      'block_id',
      'button_id',
      'head_buttons',
      'items_max',
    ]);
    expect(
      siteSnapshotProblems({ blocks: [b('1', 'head'), b('2', 'head'), b('3', 'foot')], btns: [] }),
    ).toEqual(['fixed_once']);
  });
});
