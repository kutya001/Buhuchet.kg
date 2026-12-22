import { readFileSync } from 'node:fs';
import {
  SITE_BLOCK_KINDS,
  SITE_ONE_BLOCKS,
  siteBlockNew,
  siteSnapNew,
  type SiteTemplateSeed,
} from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { SiteSnapshot } from './site';

/*
 * Снимок сайта (доработки 20.12.2026, сайт П3–П6; прототип site.js): каждый шаблон справочника платформы и
 * страница со всеми видами блоков проходят схему как есть; лишнее, чужое и сверх пределов — нет.
 */
const refDB = JSON.parse(
  readFileSync(new URL('../../../spec/data/refDB.json', import.meta.url), 'utf8'),
) as { siteTemplates: SiteTemplateSeed[] };

const org = { name: 'ОсОО «Ахты»', head: 'Касымова Айгуль' };
const ids = () => {
  let n = 0;
  return () => `b${(++n).toString(36)}`;
};

/** Страница со всеми видами блоков: «по одному» — один раз, остальные — по разу, шапка и подвал на месте. */
function fullSnap() {
  const id = ids();
  const snap = siteSnapNew(refDB.siteTemplates[0]!, org, id);
  const middle = SITE_BLOCK_KINDS.filter((k) => k !== 'head' && k !== 'foot').map((k) =>
    siteBlockNew(k, org, id),
  );
  return {
    ...snap,
    blocks: [siteBlockNew('head', org, id), ...middle, siteBlockNew('foot', org, id)],
  };
}

type Snap = ReturnType<typeof fullSnap>;
const parse = (snap: unknown) => SiteSnapshot.safeParse(snap);
const errors = (snap: unknown) => {
  const r = parse(snap);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
};
const withBlock = (snap: Snap, k: string, patch: Record<string, unknown>): Snap => ({
  ...snap,
  blocks: snap.blocks.map((b) => (b.k === k ? { ...b, ...patch } : b)),
});

describe('Сайт организации: схема снимка страницы', () => {
  it('каждый шаблон справочника платформы даёт черновик, который проходит схему', () => {
    expect(refDB.siteTemplates.length).toBeGreaterThanOrEqual(9);
    for (const t of refDB.siteTemplates) {
      expect(errors(siteSnapNew(t, org, ids())), t.id).toEqual([]);
    }
  });

  it('страница со всеми видами блоков, «Наши клиенты» и карточкой из «Сотрудников» — проходит', () => {
    const snap = withBlock(fullSnap(), 'team', {
      items: [
        {
          name: 'Касымова Айгуль',
          role: 'Руководитель',
          photo: null,
          emp: '7c0d3a52-3f43-4a3d-9a43-0c3b2a1e5f10',
          profPh: false,
        },
      ],
    });
    expect(errors(snap)).toEqual([]);
    const kinds = SiteSnapshot.parse(snap).blocks.map((b) => b.k);
    expect(new Set(kinds)).toEqual(new Set(SITE_BLOCK_KINDS));
  });

  it('шапка первая, подвал последний, по одному разу; блоки «по одному» не повторяются', () => {
    const snap = fullSnap();
    const [head, ...rest] = snap.blocks;
    expect(errors({ ...snap, blocks: [...rest, head] }).join()).toMatch(/head_first/);
    expect(errors({ ...snap, blocks: snap.blocks.slice(0, -1) }).join()).toMatch(/foot_last/);
    for (const k of SITE_ONE_BLOCKS) {
      const twice = snap.blocks.find((b) => b.k === k)!;
      const blocks = [...snap.blocks];
      blocks.splice(2, 0, { ...twice, id: 'copy' });
      expect(errors({ ...snap, blocks }).join(), k).toMatch(/one_block/);
    }
    const adv = snap.blocks.find((b) => b.k === 'adv')!;
    const two = [...snap.blocks];
    two.splice(2, 0, { ...adv, id: 'adv2' });
    expect(errors({ ...snap, blocks: two })).toEqual([]);
    two.splice(3, 0, { ...adv });
    expect(errors({ ...snap, blocks: two }).join()).toMatch(/block_id/);
  });

  it('кнопки связи: до 12, в шапке до 3, номера без повторов', () => {
    const snap = fullSnap();
    const btn = (i: number, head = false) => ({
      id: `k${i}`,
      k: 'web' as const,
      v: 'https://firma.kg',
      cap: '',
      head,
    });
    expect(errors({ ...snap, btns: [btn(1, true), btn(2, true), btn(3, true)] })).toEqual([]);
    expect(
      errors({ ...snap, btns: [btn(1, true), btn(2, true), btn(3, true), btn(4, true)] }).join(),
    ).toMatch(/head_buttons/);
    expect(errors({ ...snap, btns: [btn(1), btn(1)] }).join()).toMatch(/button_id/);
    expect(parse({ ...snap, btns: Array.from({ length: 13 }, (_, i) => btn(i)) }).success).toBe(
      false,
    );
  });

  it('«Наши клиенты» — до 10 карточек, название до 60 знаков, описание до 160', () => {
    const cli = (i: number) => ({ name: `Клиент ${i}`, d: '', logo: null });
    const ten = withBlock(fullSnap(), 'clients', {
      items: Array.from({ length: 10 }, (_, i) => cli(i)),
    });
    expect(errors(ten)).toEqual([]);
    const eleven = withBlock(ten, 'clients', {
      items: Array.from({ length: 11 }, (_, i) => cli(i)),
    });
    expect(parse(eleven).success).toBe(false);
    expect(
      parse(withBlock(ten, 'clients', { items: [{ ...cli(1), name: 'я'.repeat(61) }] })).success,
    ).toBe(false);
    expect(
      parse(withBlock(ten, 'clients', { items: [{ ...cli(1), d: 'я'.repeat(161) }] })).success,
    ).toBe(false);
  });

  it('вид блока: ширина из сетки 12, высота 0 или 120–900, фон, анимация и значок — только из перечней', () => {
    const snap = fullSnap();
    expect(
      errors(withBlock(snap, 'about', { w: 6, h: 360, bg: 'grad', an: 'zoom', ic: 'star' })),
    ).toEqual([]);
    // Ручкой — любая ширина от 3 до 12 колонок (ТЗ П3: «7 и 5 колонок»).
    expect(errors(withBlock(snap, 'about', { w: 7 }))).toEqual([]);
    for (const patch of [
      { w: 2 },
      { w: 13 },
      { w: 6.5 },
      { h: 50 },
      { h: 1000 },
      { bg: 'red' },
      { an: 'spin' },
      { ic: 'skull' },
    ]) {
      expect(parse(withBlock(snap, 'about', patch)).success, JSON.stringify(patch)).toBe(false);
    }
    expect(parse(withBlock(snap, 'head', { bg: 'grad' })).success).toBe(false);
  });

  it('защита: лишних полей нет, цвет только «#rrggbb», текст ограничен, фото — номер записи полки', () => {
    const snap = fullSnap();
    expect(parse(withBlock(snap, 'about', { html: '<script>alert(1)</script>' })).success).toBe(
      false,
    );
    expect(
      parse({ ...snap, theme: { ...snap.theme, accent: 'red;background:url(x)' } }).success,
    ).toBe(false);
    expect(parse({ ...snap, theme: { ...snap.theme, style: 'price' } }).success).toBe(false);
    expect(parse({ ...snap, extra: 1 }).success).toBe(false);
    expect(parse(withBlock(snap, 'about', { text: 'я'.repeat(2001) })).success).toBe(false);
    expect(parse(withBlock(snap, 'about', { photo: '../../etc/passwd' })).success).toBe(false);
    expect(parse(withBlock(snap, 'map', { pt: { lat: 95, lng: 74 } })).success).toBe(false);
    expect(parse({ ...snap, seo: { title: 'я'.repeat(71), desc: '', img: null } }).success).toBe(
      false,
    );
  });
});
