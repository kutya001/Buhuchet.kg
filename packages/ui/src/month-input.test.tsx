import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  clampMonth,
  MonthInput,
  monthOutside,
  monthValue,
  monthYears,
  parseMonth,
} from './month-input';

// Поле месяца (аудит 06.12, Н-31): обычное поле браузера или «Месяц» и «Год» списками.

describe('поле месяца — правила', () => {
  it('разбор и сборка значения', () => {
    expect(parseMonth('2026-05')).toEqual([2026, 5]);
    expect(parseMonth('2026-13')).toBeNull();
    expect(parseMonth('')).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
    expect(monthValue(2026, 5)).toBe('2026-05');
    expect(monthValue(2026, 12)).toBe('2026-12');
  });

  it('годы: от min до max, без границ — 10 назад и 5 вперёд, выбранный год всегда в списке', () => {
    expect(monthYears('', '2025-03', '2027-01', 2026)).toEqual([2025, 2026, 2027]);
    expect(monthYears('2026-05', undefined, undefined, 2000)).toHaveLength(16);
    expect(monthYears('2026-05', undefined, undefined, 2000)[0]).toBe(2016);
    expect(monthYears('2030-01', '2025-01', '2027-12', 2026)).toEqual([
      2025, 2026, 2027, 2028, 2029, 2030,
    ]);
  });

  it('месяцы вне границ недоступны, выбранный за границей подтягивается к ней', () => {
    expect(monthOutside(2026, 2, '2026-03', undefined)).toBe(true);
    expect(monthOutside(2026, 3, '2026-03', undefined)).toBe(false);
    expect(monthOutside(2026, 12, undefined, '2026-11')).toBe(true);
    expect(clampMonth('2026-02', '2026-03', undefined)).toBe('2026-03');
    expect(clampMonth('2027-02', undefined, '2026-11')).toBe('2026-11');
    expect(clampMonth('2026-05', '2026-03', '2026-11')).toBe('2026-05');
  });
});

describe('поле месяца — разметка', () => {
  it('сервер рисует обычное поле месяца с границами и атрибутами', () => {
    const html = renderToStaticMarkup(
      <MonthInput
        id="m"
        value="2026-05"
        min="2026-01"
        max="2026-12"
        className="inp"
        data-x=""
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('type="month"');
    expect(html).toContain('value="2026-05"');
    expect(html).toContain('min="2026-01"');
    expect(html).toContain('max="2026-12"');
    expect(html).toContain('id="m"');
    expect(html).toContain('data-x=""');
  });
});
