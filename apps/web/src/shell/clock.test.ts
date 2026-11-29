import { UI_TEXTS } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { isoWeekday } from './clock';

// Часы верхней панели (доработки 29.11.2026, v177): день недели сокращённо, в подсказке «· выходной»
// в субботу и воскресенье.
describe('isoWeekday', () => {
  it('1 — понедельник … 7 — воскресенье', () => {
    expect(isoWeekday('2026-11-23')).toBe(1);
    expect(isoWeekday('2026-11-27')).toBe(5);
    expect(isoWeekday('2026-11-28')).toBe(6);
    expect(isoWeekday('2026-11-29')).toBe(7);
    expect(isoWeekday('2026-11-30')).toBe(1);
  });

  it('подсказка выходного дня отличается только «· выходной»', () => {
    expect(UI_TEXTS['shell.clock_title_off'].ru).toBe(
      `${UI_TEXTS['shell.clock_title_day'].ru} · выходной`,
    );
  });
});
