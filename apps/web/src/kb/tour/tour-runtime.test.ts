import { describe, expect, it } from 'vitest';
import { openableScreen } from './tour-runtime';

describe('экран показа', () => {
  const tabsOf = (module: string) => (module === 'dicts' ? ['cal', 'platform'] : []);

  it('у модуля с вкладками — вкладка, без вкладок — сам модуль', () => {
    expect(openableScreen('dicts.cal', tabsOf)).toBe('dicts.cal');
    expect(openableScreen('files.all', tabsOf)).toBe('files');
    expect(openableScreen('files', tabsOf)).toBe('files');
    expect(openableScreen(null, tabsOf)).toBeNull();
  });
});
