import { describe, expect, it } from 'vitest';
import { VIRTUAL_FROM, VIRTUAL_OVERSCAN, virtualWindow } from './grid-virtual';

describe('строки таблицы виртуально (аудит 06.12.2026, Н-12)', () => {
  it('меньше порога — все строки, без пустого места', () => {
    expect(virtualWindow(VIRTUAL_FROM - 1, 41, 0, 400)).toEqual({
      start: 0,
      end: VIRTUAL_FROM - 1,
      before: 0,
      after: 0,
    });
  });

  it('5 000 строк: видимые и запас, высота пустого места — по пропущенным строкам', () => {
    const w = virtualWindow(5000, 41, 41 * 1000, 41 * 1015);
    expect(w).toEqual({
      start: 1000 - VIRTUAL_OVERSCAN,
      end: 1015 + VIRTUAL_OVERSCAN,
      before: (1000 - VIRTUAL_OVERSCAN) * 41,
      after: (5000 - 1015 - VIRTUAL_OVERSCAN) * 41,
    });
    // Пустое место и строки вместе — высота всей таблицы.
    expect(w.before + (w.end - w.start) * 41 + w.after).toBe(5000 * 41);
  });

  it('таблица ещё ниже экрана или уже выше — окно у края, без выхода за строки', () => {
    expect(virtualWindow(1000, 31, -500, -100)).toMatchObject({ start: 0, end: VIRTUAL_OVERSCAN });
    const past = virtualWindow(1000, 31, 31 * 2000, 31 * 2020);
    expect(past.start).toBeLessThanOrEqual(past.end);
    expect(past.end).toBe(1000);
    expect(past.after).toBe(0);
  });
});
