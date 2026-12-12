import { describe, expect, it } from 'vitest';
import {
  placeArea,
  placeClosed,
  placeOpenIn,
  placeProblem,
  placeReportOff,
  placeReportRank,
  placeWorstReport,
  placesForPeriod,
  reportTitleWithPlace,
} from './places';

// Места учёта (доработки 11.12.2026, места учёта, П1–П4; прототип v208 `plsFor`, `plArea`, `plDlg`).
const pl = (from: string, to: string | null, types: string[]) => ({ from, to, types });

describe('места учёта контрагента', () => {
  it('место действует в месяцах с «с» по «по»; закрыто, если «по» раньше текущего месяца', () => {
    const p = pl('2026-09', '2026-11', []);
    expect(placeOpenIn(p, '2026-08')).toBe(false);
    expect(placeOpenIn(p, '2026-09')).toBe(true);
    expect(placeOpenIn(p, '2026-11')).toBe(true);
    expect(placeOpenIn(p, '2026-12')).toBe(false);
    expect(placeOpenIn(pl('2026-09', null, []), '2030-01')).toBe(true);
    expect(placeClosed(p, '2026-11-30')).toBe(false);
    expect(placeClosed(p, '2026-12-01')).toBe(true);
    expect(placeClosed(pl('2026-09', null, []), '2030-01-01')).toBe(false);
  });

  it('места периода: вид отмечен и место действует хотя бы один месяц периода (квартал — тоже)', () => {
    const a = pl('2026-09', null, ['soc', 'nspm']);
    const b = pl('2026-02', '2026-04', ['soc']);
    const c = pl('2026-01', null, ['nspq']);
    expect(placesForPeriod([a, b, c], 'soc', '2026-08', '2026-08')).toEqual([]);
    expect(placesForPeriod([a, b, c], 'soc', '2026-09', '2026-09')).toEqual([a]);
    expect(placesForPeriod([a, b, c], 'soc', '2026-04', '2026-06')).toEqual([b]);
    expect(placesForPeriod([a, b, c], 'soc', '2026-07', '2026-09')).toEqual([a]);
    expect(placesForPeriod([a, b, c], 'nspm', '2026-10', '2026-10')).toEqual([a]);
    expect(placesForPeriod([a, b, c], 'nds', '2026-10', '2026-10')).toEqual([]);
  });

  it('район: без города, без краткого — полное название; метка у названия вида', () => {
    expect(placeArea({ shortName: 'Первомайский р-н, Бишкек', name: 'УГНС' }, '004')).toBe(
      'Первомайский р-н',
    );
    expect(placeArea({ shortName: 'Аламудунский р-н', name: 'x' }, 'c')).toBe('Аламудунский р-н');
    expect(placeArea({ shortName: '', name: 'УГНС по г. Ош' }, 'c')).toBe('УГНС по г. Ош');
    expect(placeArea(null, 'ugns-x')).toBe('ugns-x');
    expect(reportTitleWithPlace('Соцфонд', 'Первомайский р-н')).toBe('Соцфонд · Первомайский р-н');
    expect(reportTitleWithPlace('Соцфонд', null)).toBe('Соцфонд');
  });

  it('окно места: ошибки по порядку прототипа', () => {
    const ctx = {
      activeOffices: new Set(['002', '004', '005']),
      busyOffices: new Set(['002']),
      allowedTypes: new Set(['soc', 'nspm']),
    };
    const ok = { taxOffice: '004', name: '', from: '2026-09', to: null, types: ['soc'] };
    expect(placeProblem(ok, ctx)).toBeNull();
    expect(placeProblem({ ...ok, taxOffice: '' }, ctx)?.code).toBe('place_office_required');
    expect(placeProblem({ ...ok, taxOffice: '999' }, ctx)?.code).toBe('place_office_unknown');
    expect(placeProblem({ ...ok, taxOffice: '999' }, { ...ctx, currentOffice: '999' })).toBeNull();
    expect(placeProblem({ ...ok, taxOffice: '002' }, ctx)?.code).toBe('place_office_taken');
    expect(placeProblem({ ...ok, name: 'x'.repeat(81) }, ctx)?.code).toBe('place_name_too_long');
    expect(placeProblem({ ...ok, from: '' }, ctx)?.code).toBe('place_from_required');
    expect(placeProblem({ ...ok, to: '2026-08' }, ctx)?.code).toBe('place_to_before_from');
    expect(placeProblem({ ...ok, to: '2026-09' }, ctx)).toBeNull();
    expect(placeProblem({ ...ok, types: [] }, ctx)?.code).toBe('place_types_required');
    expect(placeProblem({ ...ok, types: ['nds'] }, ctx)?.code).toBe('place_type_not_allowed');
    // Видов по месту учёта у контрагента нет — место сохраняется без видов (прототип: предупреждение).
    expect(placeProblem({ ...ok, types: [] }, { ...ctx, allowedTypes: new Set() })).toBeNull();
  });

  it('закрытие места и снятый вид: «Не требуется» только несданным отчётам после «по» или со сроком сегодня и позже', () => {
    const place = { from: '2026-09', to: '2026-10' };
    const r = (
      first: string,
      last: string,
      extra: Partial<Parameters<typeof placeReportOff>[0]> = {},
    ) => ({
      typeCode: 'soc',
      first,
      last,
      due: '2026-12-20',
      open: true,
      ...extra,
    });
    const none = new Set<string>();
    expect(placeReportOff(r('2026-10', '2026-10'), place, none, '2026-12-11')).toBeNull();
    expect(placeReportOff(r('2026-11', '2026-11'), place, none, '2026-12-11')).toBe('out_of_range');
    expect(
      placeReportOff(r('2026-11', '2026-11', { open: false }), place, none, '2026-12-11'),
    ).toBeNull();
    expect(placeReportOff(r('2026-08', '2026-08'), place, none, '2026-12-11')).toBe('out_of_range');
    expect(placeReportOff(r('2026-07', '2026-09'), place, none, '2026-12-11')).toBeNull();
    const drop = new Set(['soc']);
    expect(placeReportOff(r('2026-10', '2026-10'), place, drop, '2026-12-11')).toBe('type_dropped');
    expect(
      placeReportOff(r('2026-10', '2026-10', { due: '2026-11-20' }), place, drop, '2026-12-11'),
    ).toBeNull();
  });
});

describe('«Кто что сдаёт» по районам: худший отчёт (П4, прототип v210 `MX_PL_RANK`)', () => {
  const r = (status: 'todo' | 'in_progress' | 'submitted' | 'needs_fix', overdue = false) => ({
    status,
    overdue,
  });
  it('порядок: просрочен, «Требует исправления», «К сдаче», «В работе», сдан, нет отчёта', () => {
    expect(
      [r('submitted'), r('in_progress'), r('todo'), r('needs_fix'), r('todo', true), null].map(
        placeReportRank,
      ),
    ).toEqual([1, 2, 3, 4, 5, 0]);
  });
  it('худший из строк; при равных — первый; без отчётов — null', () => {
    const a = r('in_progress');
    const b = r('needs_fix');
    const c = r('needs_fix');
    expect(placeWorstReport([{ report: a }, { report: b }, { report: c }])).toBe(b);
    expect(placeWorstReport([{ report: r('submitted') }, { report: r('todo', true) }])).toEqual(
      r('todo', true),
    );
    expect(placeWorstReport([{ report: null }, { report: null }])).toBeNull();
  });
});
