import { describe, expect, it } from 'vitest';
import {
  SITE_ONE_BLOCKS,
  siteBlockHeight,
  siteBlockWidth,
  siteButtonInput,
  siteItemsMax,
  siteMailOk,
  siteOneDuplicates,
  siteRows,
  siteTelegramName,
  siteUrlProblem,
  siteYoutubeId,
  type SiteBlockKind,
} from './composition';

const b = (k: SiteBlockKind, w = 12) => ({ k, w });

describe('Сайт организации: состав страницы (доработки 20.12.2026, прототип site.js)', () => {
  it('ряды сетки: сумма ширин ≤ 12, не больше 4 блоков в ряду, блок на весь ряд — свой ряд', () => {
    const rows = siteRows([
      b('head'),
      b('hero'),
      b('contacts', 6),
      b('write', 6),
      b('adv', 3),
      b('faq', 3),
      b('reviews', 3),
      b('services', 3),
      b('prices', 3),
      b('about', 8),
      b('map', 6),
      b('foot', 4),
    ]);
    expect(rows.map((r) => [r.full, r.blocks.map((x) => x.k)])).toEqual([
      [true, ['head']],
      [true, ['hero']],
      [false, ['contacts', 'write']],
      [false, ['adv', 'faq', 'reviews', 'services']],
      [false, ['prices', 'about']],
      [false, ['map']],
      [true, ['foot']],
    ]);
  });

  it('ширина: шапка и подвал всегда 12, остальные 3–12; высота: 0 — авто, иначе 120–900', () => {
    expect(siteBlockWidth({ k: 'head', w: 4 })).toBe(12);
    expect(siteBlockWidth({ k: 'about', w: 1 })).toBe(3);
    expect(siteBlockWidth({ k: 'about', w: 40 })).toBe(12);
    expect(siteBlockWidth({ k: 'about' })).toBe(12);
    expect(siteBlockHeight(0)).toBe(0);
    expect(siteBlockHeight(50)).toBe(120);
    expect(siteBlockHeight(2000)).toBe(900);
    expect(siteBlockHeight(361.4)).toBe(361);
  });

  it('блоки «по одному»: первый экран, контакты, «Написать нам», кабинет, «Наши клиенты»', () => {
    expect([...SITE_ONE_BLOCKS]).toEqual(['hero', 'contacts', 'write', 'cab', 'clients']);
    expect(siteOneDuplicates([b('hero'), b('adv'), b('adv'), b('clients'), b('clients')])).toEqual([
      'clients',
    ]);
    expect(siteItemsMax('clients')).toBe(10);
    expect(siteItemsMax('team')).toBe(20);
  });

  it('ссылка кнопки: только https, без логина и порта, только сайт своего вида', () => {
    expect(siteUrlProblem('web', '')).toBe('empty');
    expect(siteUrlProblem('web', 'javascript:alert(1)')).toBe('not_https');
    expect(siteUrlProblem('web', 'data:text/html,x')).toBe('not_https');
    expect(siteUrlProblem('web', 'http://firma.kg')).toBe('not_https');
    expect(siteUrlProblem('web', 'https://user:pw@firma.kg')).toBe('invalid');
    expect(siteUrlProblem('web', 'https://firma.kg:8443')).toBe('invalid');
    expect(siteUrlProblem('web', 'https://localhost/')).toBe('invalid');
    expect(siteUrlProblem('web', 'не ссылка')).toBe('invalid');
    expect(siteUrlProblem('web', ' https://firma.kg/about ')).toBeNull();
    expect(siteUrlProblem('ig', 'https://instagram.com/firma')).toBeNull();
    expect(siteUrlProblem('ig', 'https://instagram.com.evil.kg/firma')).toBe('wrong_site');
    expect(siteUrlProblem('gis', 'https://2gis.kg/bishkek/firm/1')).toBeNull();
    expect(siteUrlProblem('yt', 'https://youtu.be/abc')).toBeNull();
    expect(siteUrlProblem('fb', 'https://fb.com/firma')).toBeNull();
    expect(siteUrlProblem('tt', 'https://facebook.com/firma')).toBe('wrong_site');
  });

  it('Telegram, почта и вид ввода кнопки', () => {
    expect(siteTelegramName('@firma_kg')).toBe('firma_kg');
    expect(siteTelegramName('https://t.me/firma_kg/')).toBe('firma_kg');
    expect(siteTelegramName('http://t.me/firma_kg')).toBe('');
    expect(siteTelegramName('https://evil.kg/firma_kg')).toBe('');
    expect(siteTelegramName('@ab')).toBe('');
    expect(siteMailOk(' info@firma.kg ')).toBe(true);
    expect(siteMailOk('info@firma')).toBe(false);
    expect(siteButtonInput('wa')).toBe('phone');
    expect(siteButtonInput('tg')).toBe('tg');
    expect(siteButtonInput('mail')).toBe('mail');
    expect(siteButtonInput('gis')).toBe('url');
  });

  it('ролик YouTube: номер из обычной, короткой, Shorts и встраивания; чужой сайт — нет', () => {
    const id = 'dQw4w9WgXcQ';
    expect(siteYoutubeId(`https://www.youtube.com/watch?v=${id}`)).toBe(id);
    expect(siteYoutubeId(`https://youtu.be/${id}?t=3`)).toBe(id);
    expect(siteYoutubeId(`https://m.youtube.com/shorts/${id}`)).toBe(id);
    expect(siteYoutubeId(`https://www.youtube-nocookie.com/embed/${id}`)).toBe(id);
    expect(siteYoutubeId(`https://vimeo.com/${id}`)).toBe('');
    expect(siteYoutubeId(`<iframe src="https://youtube.com/embed/${id}">`)).toBe('');
    expect(siteYoutubeId('https://youtube.com/watch?v=short')).toBe('');
  });
});
