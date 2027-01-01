import { describe, expect, it } from 'vitest';
import { monthShutOf } from './month-shut';

/* Закрытый месяц на чужих экранах (прототип v229 `mcWhy`): причина у кнопок отчётов, задач и показателей. */
describe('monthShutOf', () => {
  const shut = monthShutOf([{ month: '2026-09', open: ['task'] }]);

  it('закрытый раздел — причина с месяцем; открытый владельцем, другой месяц и пустая дата — можно', () => {
    expect(shut('rep', '2026-09-30')).toMatch(/сентябр.*закрыт/i);
    expect(shut('kpi', '2026-09')).not.toBe('');
    expect(shut('task', '2026-09-30')).toBe('');
    expect(shut('rep', '2026-10-01')).toBe('');
    expect(shut('rep', null)).toBe('');
  });

  it('список ещё не пришёл — кнопки обычные: проверит сервер', () => {
    expect(monthShutOf(undefined)('rep', '2026-09-30')).toBe('');
  });
});
