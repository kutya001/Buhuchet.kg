import { UI_TEXTS } from '@buhuchet/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { L10nProvider } from '../l10n/provider';
import { LawAnchor, LawList, openLawUrl, type LawLinkShown } from './law-list';

// Безопасность ссылок на закон (план разработки 01.12.2026, этап 2, П13; ТЗ «Ссылки на закон у налогов
// и отчётов», блок 5): `<a>` — только из https-адреса, ровно три атрибута новой вкладки, подпись и
// пометки — текстом.

const texts = Object.fromEntries(Object.entries(UI_TEXTS).map(([k, v]) => [k, v.ru]));
const text = (key: keyof typeof UI_TEXTS) => UI_TEXTS[key].ru;
const acts = [{ key: 'nk', shortName: 'Налоговый кодекс' }];
const link = (over: Partial<LawLinkShown> = {}): LawLinkShown => ({
  act: 'nk',
  place: 'ст. 423',
  edition: '2026-08-06',
  url: 'https://cbd.minjust.gov.kg/112340/edition/1700000/ru#st423',
  exact: true,
  opensAt: '',
  verify: false,
  ...over,
});

const render = (links: readonly LawLinkShown[]) => {
  const html = renderToStaticMarkup(
    createElement(L10nProvider, { texts, children: createElement(LawList, { links, acts }) }),
  );
  // Атрибуты каждой `<a …>` разметки (без браузера).
  const anchors = [...html.matchAll(/<a\b([^>]*)>/g)].map((m): Record<string, string> =>
    Object.fromEntries(
      [...m[1]!.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((a) => [a[1]!.toLowerCase(), a[2]!]),
    ),
  );
  return { html, anchors };
};

describe('LawList: ссылки на закон', () => {
  it('https-адрес — ссылка в новой вкладке ровно с target, rel и referrerpolicy', () => {
    const { html, anchors } = render([link()]);
    expect(anchors).toHaveLength(1);
    const a = anchors[0]!;
    expect(a.href).toBe('https://cbd.minjust.gov.kg/112340/edition/1700000/ru#st423');
    expect(a.target).toBe('_blank');
    expect(a.rel).toBe('noopener noreferrer');
    expect(a.referrerpolicy).toBe('no-referrer');
    expect(Object.keys(a).sort()).toEqual(['class', 'href', 'referrerpolicy', 'rel', 'target']);
    expect(html).toContain('Налоговый кодекс, ст. 423 · ред. 06.08.2026');
  });

  it('http, javascript и data — не ссылка, а текст с пометкой «адрес уточняется»', () => {
    for (const url of [
      'http://cbd.minjust.gov.kg/112340',
      'javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'https://a"b',
      'https://a b',
    ]) {
      const { html, anchors } = render([link({ url })]);
      expect(anchors, url).toHaveLength(0);
      expect(html, url).toContain(text('law.mark.no_url'));
      expect(html, url).not.toContain('javascript:');
    }
  });

  it('без адреса — подпись текстом и «адрес уточняется»; «откроется» и «сверить» — серыми пометками', () => {
    const none = render([link({ url: null })]);
    expect(none.anchors).toHaveLength(0);
    expect(none.html).toContain('Налоговый кодекс, ст. 423');
    expect(none.html).toContain(text('law.mark.no_url'));
    const opens = render([link({ exact: false, opensAt: 'глава 25', verify: true })]);
    expect(opens.html).toContain('откроется: глава 25 · сверить');
  });

  it('подпись и пометки — текстом: разметка в них не вставляется', () => {
    const { html, anchors } = render([
      link({ place: '<img src=x onerror=alert(1)>', opensAt: '<b>x</b>', exact: false }),
    ]);
    expect(anchors).toHaveLength(1);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;img');
  });

  it('нет ссылок — строки нет совсем', () => {
    expect(render([]).html).toBe('');
    expect(render([link({ act: '', place: '' })]).html).toBe('');
  });

  it('LawAnchor сам проверяет адрес: не https — текст без `<a>`', () => {
    for (const href of ['http://x.kg', 'javascript:alert(1)', 'data:text/html,x', 'https://a"b']) {
      const html = renderToStaticMarkup(createElement(LawAnchor, { href, children: 'Открыть' }));
      expect(html, href).not.toContain('<a');
      expect(html, href).toContain('Открыть');
    }
    const ok = renderToStaticMarkup(
      createElement(LawAnchor, { href: 'https://cbd.minjust.gov.kg/1', children: 'x' }),
    );
    expect(ok).toContain('href="https://cbd.minjust.gov.kg/1"');
  });

  describe('openLawUrl: «Открыть» акта из меню', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('https — новая вкладка без opener и Referer; иначе ничего не открывает', () => {
      const open = vi.fn();
      vi.stubGlobal('window', { open });
      openLawUrl('https://cbd.minjust.gov.kg/1');
      expect(open).toHaveBeenCalledWith(
        'https://cbd.minjust.gov.kg/1',
        '_blank',
        'noopener,noreferrer',
      );
      for (const href of ['http://x.kg', 'javascript:alert(1)', 'https://a"b', null, undefined]) {
        openLawUrl(href);
      }
      expect(open).toHaveBeenCalledTimes(1);
    });
  });
});
