import { UI_TEXTS } from '@buhuchet/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { L10nProvider } from '../l10n/provider';
import { DashSwitch } from './dash-out';

// Переключатель «Таблица / Дашборд» во «Выводе» (доработки 11.12.2026: дашборды, блок 1, пункт 1;
// сценарий приёмки 1; прототип v207 `.seg.dd-sw`): есть только у шаблона с опубликованным дашбордом,
// сначала выбран «Дашборд».

const texts = Object.fromEntries(Object.entries(UI_TEXTS).map(([k, v]) => [k, v.ru]));
const render = (dash: boolean) =>
  renderToStaticMarkup(
    createElement(L10nProvider, {
      texts,
      children: createElement(DashSwitch, { tpl: { code: 'cps', dash } }),
    }),
  );

describe('DashSwitch', () => {
  it('у шаблона без дашборда переключателя нет', () => {
    expect(render(false)).toBe('');
  });

  it('у шаблона с дашбордом — «Таблица» и «Дашборд», сначала «Дашборд»', () => {
    const html = render(true);
    expect(html).toContain('data-dd-sw="dash"');
    expect(html).toContain(UI_TEXTS['dm.dd.sw.table'].ru);
    expect(html).toContain(UI_TEXTS['dm.dd.sw.dash'].ru);
  });
});
