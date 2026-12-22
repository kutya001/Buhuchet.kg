import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { pageMessagesSum } from './page-messages';

// «Сообщения» страницы контрагента (доработки 20.12.2026, сайт П9; прототип `pubMsgSec`).
const t = makeTranslate(defaultUiTexts());

describe('итог раздела «Сообщения»', () => {
  it('число сообщений и ответов словами; нет сообщений — пусто', () => {
    const sum = (total: number, answers: number) =>
      pageMessagesSum(t, { total, answers, items: [] });
    expect(sum(0, 0)).toBe('');
    expect(sum(1, 0)).toBe('1 сообщение');
    expect(sum(3, 1)).toBe('3 сообщения, ответов: 1');
    expect(sum(12, 5)).toBe('12 сообщений, ответов: 5');
  });
});
