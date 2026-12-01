import { describe, expect, it } from 'vitest';
import { LAW_ACT_KEY_RE, lawEditionDate, lawEditionText, lawHttps } from './law';

describe('Ссылки на закон: адрес, ключ акта и редакция (прототип v181)', () => {
  it('ссылкой становится только https без пробелов, кавычек и угловых скобок', () => {
    expect(lawHttps(' https://cbd.minjust.gov.kg/3-39/edition/57656/ru?anchor=st_423 ')).toBe(
      'https://cbd.minjust.gov.kg/3-39/edition/57656/ru?anchor=st_423',
    );
    for (const bad of [
      'http://cbd.minjust.gov.kg/3-39',
      'javascript:alert(1)',
      'https://a b',
      'https://a"b',
      "https://a'b",
      'https://a<b>',
      'data:text/html,1',
      '',
      null,
      undefined,
    ])
      expect(lawHttps(bad)).toBeNull();
  });

  it('ключ акта — латиница и цифры с буквы', () => {
    for (const ok of ['nk', 'pkiReg', 'pkm236']) expect(LAW_ACT_KEY_RE.test(ok)).toBe(true);
    for (const bad of ['', '1nk', 'н к', 'nk-1', 'nk_1'])
      expect(LAW_ACT_KEY_RE.test(bad)).toBe(false);
  });

  it('редакция — ДД.ММ.ГГГГ, существующая дата; пусто — без редакции', () => {
    expect(lawEditionDate('06.08.2026')).toBe('2026-08-06');
    expect(lawEditionDate(' ')).toBeNull();
    expect(lawEditionDate(null)).toBeNull();
    expect(lawEditionDate('31.02.2026')).toBeUndefined();
    expect(lawEditionDate('2026-08-06')).toBeUndefined();
    expect(lawEditionText('2026-08-06')).toBe('06.08.2026');
    expect(lawEditionText(null)).toBe('');
  });
});
