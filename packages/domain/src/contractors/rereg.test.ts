import { describe, expect, it } from 'vitest';
import { reregAtOnce, reregDefaults, reregProblem, reregWithFrom } from './rereg';

// Доработки 26.12.2026, П6: месяцы перерегистрации (прототип modules/rereg.js `reregErrF`, `reregErrT`).

const cx = { current: '2026-12', start: '2025-03', oneOff: false, past: true };

describe('месяцы перерегистрации', () => {
  it('заранее: новая — со следующего месяца, старая — по идущий', () => {
    expect(reregDefaults('2026-12')).toEqual({ from: '2027-01', till: '2026-12' });
  });

  it('месяц старой идёт следом за месяцем новой, пока его не выбрали сами', () => {
    expect(reregWithFrom({ from: '2027-01', till: '2026-12' }, '2027-03')).toEqual({
      from: '2027-03',
      till: '2027-02',
    });
    expect(reregWithFrom({ from: '2027-01', till: '2027-02' }, '2027-03').till).toBe('2027-02');
    expect(reregWithFrom({ from: '2027-01', till: '' }, '2027-03').till).toBe('2027-02');
  });

  it('в архив сразу — когда последний месяц идёт или прошёл', () => {
    expect(reregAtOnce('2026-12', '2026-12')).toBe(true);
    expect(reregAtOnce('2027-01', '2026-12')).toBe(false);
  });

  it('не раньше начала обслуживания и не дальше года', () => {
    const p = (from: string, till: string, over = {}) =>
      reregProblem({ from, till }, { ...cx, ...over });
    expect(p('2027-01', '2026-12')).toBeNull();
    expect(p('2027-12', '2027-12')).toBeNull();
    expect(p('2025-03', '2025-03')).toBeNull();
    expect(p('2025-02', '2026-12')).toEqual({ field: 'from', code: 'rereg_from_before' });
    expect(p('2026-01', '2025-02')).toEqual({ field: 'till', code: 'rereg_till_before' });
    expect(p('2026-01', '2025-02', { oneOff: true })).toBeNull();
    expect(p('2028-01', '2026-12')).toEqual({ field: 'from', code: 'rereg_too_far' });
    expect(p('2027-01', '2028-01')).toEqual({ field: 'till', code: 'rereg_too_far' });
  });

  it('прошлый месяц — только с правом «Менять журнал тарифов»', () => {
    const p = (from: string, till: string) => reregProblem({ from, till }, { ...cx, past: false });
    expect(p('2026-11', '2026-12')).toEqual({ field: 'from', code: 'service_past_right' });
    expect(p('2026-12', '2026-11')).toEqual({ field: 'till', code: 'service_past_right' });
    expect(p('2026-12', '2026-12')).toBeNull();
  });
});
