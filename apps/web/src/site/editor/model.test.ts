import type { SiteOrgFacts } from '@buhuchet/domain';
import type { SiteButton } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { buttonError, pushUndo, UNDO_MAX, UNDO_SERIES_MS, type UndoState } from './model';

const EMPTY: UndoState = { stack: [], lastKey: '', lastAt: 0 };

describe('редактор сайта: «Шаг назад» (прототип `seChange`)', () => {
  it('серия одинаковых правок — один шаг; пауза дольше 1,5 с или другое поле — новый', () => {
    let u = pushUndo(EMPTY, 'a', 'title', 1000);
    u = pushUndo(u, 'b', 'title', 1000 + UNDO_SERIES_MS);
    expect(u.stack).toEqual(['a']);
    u = pushUndo(u, 'c', 'text', 2600);
    expect(u.stack).toEqual(['a', 'c']);
    u = pushUndo(u, 'd', 'text', 2600 + UNDO_SERIES_MS + 1);
    expect(u.stack).toEqual(['a', 'c', 'd']);
  });

  it('хранит последние 40 снимков; правка без ключа — всегда новый шаг', () => {
    let u = EMPTY;
    for (let i = 0; i < UNDO_MAX + 5; i++) u = pushUndo(u, String(i), '', 1000);
    expect(u.stack).toHaveLength(UNDO_MAX);
    expect(u.stack[0]).toBe('5');
  });
});

describe('редактор сайта: ошибка кнопки связи', () => {
  const org = { name: 'ОсОО «Ахты»', head: null, phone: null, email: null } as SiteOrgFacts;
  const error = (k: SiteButton['k'], v: string) =>
    buttonError({ id: 'k1', k, org: false, v, cap: '', head: false }, org, (key) => key);

  it('верное значение — без ошибки, неверное — текст своего вида', () => {
    expect(error('wa', '+996700111222')).toBeNull();
    expect(error('wa', '+99670011')).toBe('site.berr.phone');
    expect(error('mail', 'почта@')).toBe('site.berr.mail');
    expect(error('gis', 'http://2gis.kg/x')).toBe('site.berr.not_https');
    expect(error('gis', 'https://example.com/x')).toBe('site.berr.gis');
  });
});
