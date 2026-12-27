import { describe, expect, it } from 'vitest';
import type { PermissionId } from '../roles/permissions';
import {
  CP_PARAMS,
  cpParamMissing,
  cpParamsCounts,
  cpParamShown,
  cpParamSkip,
  cpParamsPlan,
  cpParamValue,
  cpPauseDefault,
  cpResumeFrom,
  type CpParamSubject,
} from './bulk-params';

/*
 * «Изменить параметры» у выбранных контрагентов (прототип v189 `cpParamDefs`, `cpParamsDlg`): кто
 * пропускается и почему, права параметров, месяц возобновления, что изменится.
 */

const month = '2026-12';
const today = '2026-12-10';

const cp = (over: Partial<CpParamSubject> = {}): CpParamSubject => ({
  id: 'c1',
  archived: false,
  oneOff: false,
  paysTo: 'emp',
  oneSum: false,
  needReceiptFile: false,
  needPayFile: false,
  pageOn: false,
  periods: [{ from: '2026-01', to: null }],
  responsibleId: 'e1',
  ...over,
});

const only =
  (...ps: PermissionId[]) =>
  (p: PermissionId) =>
    ps.includes(p);

describe('права и функции параметров (прототип perm, any, feat)', () => {
  it('параметры — в порядке окна', () => {
    expect(CP_PARAMS).toEqual([
      'pays',
      'one',
      'needf',
      'needpf',
      'page',
      'svc',
      'resp',
      // Параметры оплаты (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs`).
      'start',
      'fee',
      'first',
      'fday',
      'off',
      'own',
      // Сведения с общим «Действует с» (доработки 26.12.2026, П5; прототип v223 `cpInfoDefs`).
      'regime',
      'form',
      'office',
      'size',
      'benOn',
      'benOff',
    ]);
  });

  it('«Платит одной суммой» — нужны оба права; ответственный — хватит одного из двух', () => {
    expect(cpParamMissing('one', only('createCp'))).toEqual(['fee']);
    expect(cpParamMissing('one', only('createCp', 'fee'))).toEqual([]);
    expect(cpParamMissing('resp', only('assign'))).toEqual([]);
    expect(cpParamMissing('resp', only('createCp'))).toEqual([]);
    expect(cpParamMissing('resp', only())).toEqual(['assign', 'createCp']);
    expect(cpParamMissing('svc', only('createCp'))).toEqual(['cpPause']);
    expect(cpParamMissing('page', only('cpPage'))).toEqual([]);
    expect(cpParamMissing('needpf', only())).toEqual(['createCp']);
    expect(cpParamMissing('needpf', only('createCp'))).toEqual([]);
  });

  it('параметра нет в окне без функции организации', () => {
    const on =
      (...fs: string[]) =>
      (f: string) =>
        fs.includes(f);
    expect(cpParamShown('pays', on())).toBe(false);
    expect(cpParamShown('pays', on('taxpay'))).toBe(true);
    expect(cpParamShown('one', on('taxpay'))).toBe(false);
    expect(cpParamShown('one', on('taxpay', 'fee'))).toBe(true);
    expect(cpParamShown('page', on('cppage'))).toBe(true);
    // «Файл при оплате налога» (прототип v194): и «Учёт оплаты налогов», и «Файлы в карточках».
    expect(cpParamShown('needpf', on('taxpay'))).toBe(false);
    expect(cpParamShown('needpf', on('files'))).toBe(false);
    expect(cpParamShown('needpf', on('taxpay', 'files'))).toBe(true);
    expect(cpParamShown('svc', on())).toBe(true);
    expect(cpParamShown('resp', on())).toBe(true);
    for (const p of ['start', 'fee', 'first', 'fday', 'off', 'own'] as const) {
      expect(cpParamShown(p, on('taxpay', 'cppage', 'files'))).toBe(false);
      expect(cpParamShown(p, on('fee'))).toBe(true);
    }
  });
});

describe('кто пропускается (прототип skip и «значение уже такое»)', () => {
  it('архив и разовый', () => {
    const arch = cp({ archived: true });
    expect(cpParamSkip('pays', 'org', arch, month)).toBe('archived');
    expect(cpParamSkip('needf', 'true', arch, month)).toBe('archived');
    expect(cpParamSkip('needpf', 'true', arch, month)).toBe('archived');
    expect(cpParamSkip('one', 'true', arch, month)).toBe('archived');
    expect(cpParamSkip('one', 'true', cp({ oneOff: true }), month)).toBe('one_off');
    expect(cpParamSkip('svc', 'pause', arch, month)).toBe('archived');
    expect(cpParamSkip('svc', 'pause', cp({ oneOff: true, periods: [] }), month)).toBe('one_off');
    // Ответственного у архивного продукт не меняет (п. О-136).
    expect(cpParamSkip('resp', 'e2', arch, month)).toBe('archived');
  });

  it('страницу архивного можно выключить, но не включить', () => {
    expect(cpParamSkip('page', 'on', cp({ archived: true }), month)).toBe('archived');
    expect(cpParamSkip('page', 'off', cp({ archived: true, pageOn: true }), month)).toBeNull();
    expect(cpParamSkip('page', 'off', cp({ archived: true }), month)).toBe('same');
  });

  it('значение уже такое', () => {
    expect(cpParamSkip('pays', 'emp', cp(), month)).toBe('same');
    expect(cpParamSkip('pays', 'org', cp(), month)).toBeNull();
    expect(cpParamSkip('one', 'false', cp(), month)).toBe('same');
    expect(cpParamSkip('one', 'true', cp(), month)).toBeNull();
    expect(cpParamSkip('needf', 'true', cp({ needReceiptFile: true }), month)).toBe('same');
    expect(cpParamSkip('needpf', 'true', cp({ needPayFile: true }), month)).toBe('same');
    expect(cpParamSkip('needpf', 'true', cp(), month)).toBeNull();
    expect(cpParamSkip('page', 'on', cp({ pageOn: true }), month)).toBe('same');
    expect(cpParamSkip('resp', 'e1', cp(), month)).toBe('same');
    expect(cpParamSkip('resp', 'e2', cp(), month)).toBeNull();
    expect(cpParamSkip('resp', 'e2', cp({ responsibleId: null }), month)).toBeNull();
  });

  it('«Приостановить»: обслуживаемого — да, запланированную и действующую паузу — нет', () => {
    expect(cpParamSkip('svc', 'pause', cp(), month)).toBeNull();
    // Приостановка с января уже запланирована.
    const planned = cp({ periods: [{ from: '2026-01', to: '2026-12' }] });
    expect(cpParamSkip('svc', 'pause', planned, month)).toBe('pause_planned');
    // С возобновлением в будущем — тоже запланирована.
    const withResume = cp({
      periods: [
        { from: '2026-01', to: '2026-12' },
        { from: '2027-03', to: null },
      ],
    });
    expect(cpParamSkip('svc', 'pause', withResume, month)).toBe('pause_planned');
    const paused = cp({ periods: [{ from: '2026-01', to: '2026-10' }] });
    expect(cpParamSkip('svc', 'pause', paused, month)).toBe('paused');
    // Возобновление уже запланировано (пауза идёт) — тоже «уже приостановлено».
    const resumeLater = cp({
      periods: [
        { from: '2026-01', to: '2026-10' },
        { from: '2027-02', to: null },
      ],
    });
    expect(cpParamSkip('svc', 'pause', resumeLater, month)).toBe('paused');
    // Обслуживание ещё не началось.
    expect(
      cpParamSkip('svc', 'pause', cp({ periods: [{ from: '2027-01', to: null }] }), month),
    ).toBe('paused');
  });

  it('«Возобновить»: только приостановленного без запланированной приостановки', () => {
    const paused = cp({ periods: [{ from: '2026-01', to: '2026-10' }] });
    expect(cpParamSkip('svc', 'resume', paused, month)).toBeNull();
    expect(cpParamSkip('svc', 'resume', cp(), month)).toBe('serving');
    const planned = cp({ periods: [{ from: '2026-01', to: '2026-12' }] });
    expect(cpParamSkip('svc', 'resume', planned, month)).toBe('serving');
    const resumeLater = cp({
      periods: [
        { from: '2026-01', to: '2026-10' },
        { from: '2027-02', to: null },
      ],
    });
    expect(cpParamSkip('svc', 'resume', resumeLater, month)).toBe('serving');
  });
});

describe('месяцы обслуживания', () => {
  it('возобновление — не раньше идущего и не сразу за концом обслуживания', () => {
    expect(cpResumeFrom([{ from: '2026-01', to: '2026-10' }], month)).toBe('2026-12');
    // Приостановлен с идущего месяца — возобновление со следующего.
    expect(cpResumeFrom([{ from: '2026-01', to: '2026-11' }], month)).toBe('2027-01');
    expect(cpResumeFrom([{ from: '2026-01', to: '2025-05' }], month)).toBe('2026-12');
    expect(cpResumeFrom([], month)).toBe('2026-12');
  });

  it('приостановка по умолчанию — со следующего месяца', () => {
    expect(cpPauseDefault(month)).toBe('2027-01');
  });
});

describe('что изменится (прототип plan)', () => {
  const a = cp({ id: 'a' });
  const b = cp({ id: 'b', archived: true, paysTo: 'emp' });
  const c = cp({ id: 'c', paysTo: 'org', pageOn: true });

  it('у каждого — свои параметры по порядку окна; пропуски — с причиной', () => {
    const values = { resp: 'e2', pays: 'org' as const, page: 'off' as const };
    const plan = cpParamsPlan([a, b, c], values, today);
    expect(Object.fromEntries(plan.change)).toEqual({ a: ['pays', 'resp'], c: ['page', 'resp'] });
    expect(plan.skipped).toEqual([
      { id: 'b', param: 'pays', reason: 'archived' },
      { id: 'c', param: 'pays', reason: 'same' },
      { id: 'a', param: 'page', reason: 'same' },
      { id: 'b', param: 'page', reason: 'same' },
      { id: 'b', param: 'resp', reason: 'archived' },
    ]);
    expect(cpParamsCounts(plan, values)).toEqual([
      { param: 'pays', n: 1 },
      { param: 'page', n: 1 },
      { param: 'resp', n: 2 },
    ]);
  });

  it('«Не менять» — параметра нет ни в плане, ни в строках', () => {
    const plan = cpParamsPlan([a], {}, today);
    expect(plan.change.size).toBe(0);
    expect(plan.skipped).toEqual([]);
    expect(cpParamsCounts(plan, {})).toEqual([]);
  });

  it('значение строкой — как его сравнивает правило', () => {
    expect(cpParamValue('one', { one: true })).toBe('true');
    expect(cpParamValue('needf', { needf: false })).toBe('false');
    expect(cpParamValue('needpf', { needpf: true })).toBe('true');
    expect(cpParamValue('svc', { svc: 'pause' })).toBe('pause');
    expect(cpParamValue('pays', {})).toBeNull();
    expect(cpParamValue('fday', { fday: 15 })).toBe('15');
    expect(cpParamValue('off', { off: { month, on: true } })).toBe('{"month":"2026-12","on":true}');
    expect(cpParamValue('own', {})).toBeNull();
  });
});
