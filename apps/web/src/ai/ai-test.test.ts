import { aiServerTitle, UI_TEXTS } from '@buhuchet/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { L10nProvider } from '../l10n/provider';
import { AiTestTag } from './ai-test';

// Метка тестового стенда (версия 224, П2). В сквозных тестах её не видно: там среда не «staging».

const texts = Object.fromEntries(Object.entries(UI_TEXTS).map(([k, v]) => [k, v.ru]));

describe('метка тестового стенда', () => {
  it('жёлтая метка словами', () => {
    const html = renderToStaticMarkup(
      createElement(L10nProvider, { texts, children: createElement(AiTestTag) }),
    );
    expect(html).toContain('data-ai-test');
    expect(html).toContain('Тестовый стенд');
  });

  it('имя сервера в шагах подключения', () => {
    expect(aiServerTitle(true)).toBe('Buhuchet.kg ТЕСТ');
    expect(aiServerTitle(false)).toBe('Buhuchet.kg');
  });
});
