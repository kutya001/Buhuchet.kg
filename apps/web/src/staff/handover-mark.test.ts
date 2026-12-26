import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { withHandover } from './handover-mark';

const t = makeTranslate(defaultUiTexts());

describe('пометка «передача дел» в истории (версия 223, П3)', () => {
  const line = 'Ответственный: Айгуль С. → Мээрим К.';

  it('только у записи с полем handover', () => {
    expect(withHandover(t, [{ field: 'handover', to: true }], line)).toBe(`${line} (передача дел)`);
    expect(withHandover(t, [{ field: 'responsible', to: 'Мээрим К.' }], line)).toBe(line);
  });

  it('пустая строка остаётся пустой', () => {
    expect(withHandover(t, [{ field: 'handover', to: true }], '')).toBe('');
  });
});
