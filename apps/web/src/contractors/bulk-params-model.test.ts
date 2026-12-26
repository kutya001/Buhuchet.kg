import { CP_INFO_PARAMS, defaultUiTexts, type PermissionId } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  EMPTY_PARAMS_DRAFT,
  emptyFeeDraft,
  feeDraftErrors,
  infoOptions,
  moneyTexts,
  paramNeed,
  paramsDoneText,
  paramShort,
  paramsValues,
  paramValueText,
  reasonShown,
  rowDebt,
  rowLines,
  shownParams,
  skippedLines,
} from './bulk-params-model';

// Окно «Изменить параметры» у выбранных (прототип v189 `cpParamsDlg`): поля, запрос и строки шага 2.

const t = makeTranslate(defaultUiTexts());
const only =
  (...ps: PermissionId[]) =>
  (p: PermissionId) =>
    ps.includes(p);
const E1 = '00000000-0000-4000-8000-000000000001';
/** Суммы и даты пишутся с неразрывными пробелами — в ожиданиях обычные. */
const sp = (s: string | null) => s?.replace(/[\u00a0\u202f]/g, ' ') ?? null;

/** Сведения с «Действует с» — в окне всегда, последними (доработки 26.12.2026, П5). */
const INFO = CP_INFO_PARAMS;

describe('«Изменить параметры»: поля окна', () => {
  it('параметра выключенной функции нет; порядок — как в окне', () => {
    expect(shownParams(() => false)).toEqual(['svc', 'resp', ...INFO]);
    expect(shownParams((f) => f === 'taxpay')).toEqual(['pays', 'needf', 'svc', 'resp', ...INFO]);
    expect(shownParams((f) => f === 'taxpay' || f === 'files')).toEqual([
      'pays',
      'needf',
      'needpf',
      'svc',
      'resp',
      ...INFO,
    ]);
    expect(shownParams(() => true)).toEqual([
      'pays',
      'one',
      'needf',
      'needpf',
      'page',
      'svc',
      'resp',
      'start',
      'fee',
      'first',
      'fday',
      'off',
      'own',
      ...INFO,
    ]);
    // Параметры оплаты — только при функции «Плата за обслуживание».
    expect(shownParams((f) => f === 'fee')).toEqual([
      'svc',
      'resp',
      'start',
      'fee',
      'first',
      'fday',
      'off',
      'own',
      ...INFO,
    ]);
  });

  it('«Нужно право «…»»: все нужные — через запятую, хватит одного — через «или»', () => {
    expect(paramNeed(t, 'pays', only('createCp'))).toBeNull();
    expect(paramNeed(t, 'pays', only())).toBe('Нужно право «Создавать и изменять контрагентов»');
    expect(paramNeed(t, 'one', only('createCp'))).toBe(
      'Нужно право «Видеть плату за обслуживание»',
    );
    expect(paramNeed(t, 'one', only())).toBe(
      'Нужно право «Создавать и изменять контрагентов», «Видеть плату за обслуживание»',
    );
    expect(paramNeed(t, 'resp', only('assign'))).toBeNull();
    expect(paramNeed(t, 'resp', only())).toBe(
      'Нужно право «Назначать отчёты контрагентам» или «Создавать и изменять контрагентов»',
    );
    expect(paramNeed(t, 'svc', only())).toBe('Нужно право «Приостанавливать контрагентов»');
    expect(paramNeed(t, 'page', only())).toBe('Нужно право «Управлять страницей контрагента»');
  });

  it('в запрос — только выбранные открытые поля, «Да / Нет» — булевы', () => {
    const draft = {
      ...EMPTY_PARAMS_DRAFT,
      pays: 'org',
      one: '0',
      needf: '1',
      needpf: '0',
      svc: 'pause',
      resp: E1,
    };
    expect(paramsValues(draft, ['pays', 'one', 'needf', 'needpf', 'svc', 'resp'])).toEqual({
      pays: 'org',
      one: false,
      needf: true,
      needpf: false,
      svc: 'pause',
      resp: E1,
    });
    // Закрытое поле (нет права) не уходит, даже если что-то выбрано раньше.
    expect(paramsValues(draft, ['svc'])).toEqual({ svc: 'pause' });
    expect(paramsValues(EMPTY_PARAMS_DRAFT, ['pays', 'page'])).toEqual({});
    expect(paramsValues({ ...EMPTY_PARAMS_DRAFT, page: 'off' }, ['page'])).toEqual({ page: 'off' });
  });
});

describe('«Изменить параметры»: шаг «Проверьте, что изменится»', () => {
  const employees = [{ id: E1, shortName: 'Айгуль С.' }];

  it('значение словами: месяц приостановки, сотрудник, вариант поля', () => {
    const draft = { ...EMPTY_PARAMS_DRAFT, svc: 'pause', resp: E1, pays: 'emp', page: 'on' };
    expect(paramValueText(t, 'svc', draft, '2027-01', employees)).toBe(
      'приостановить с января 2027',
    );
    expect(paramValueText(t, 'resp', draft, '2027-01', employees)).toBe('Айгуль С.');
    expect(paramValueText(t, 'pays', draft, '2027-01', employees)).toBe(
      'На кошелёк ответственного сотрудника',
    );
    expect(paramValueText(t, 'page', draft, '2027-01', employees)).toBe('Включить');
    expect(paramValueText(t, 'svc', { ...draft, svc: 'resume' }, '2027-01', employees)).toBe(
      'Возобновить',
    );
  });

  it('«Пропускаются»: название, параметр до двоеточия, причина; больше 40 — «и ещё N»', () => {
    expect(paramShort(t, 'one')).toBe('Платит одной суммой');
    const one = {
      id: E1,
      name: 'ОсОО «Ала-Тоо»',
      param: 'one' as const,
      reason: 'one_off' as const,
    };
    expect(skippedLines(t, [one])).toEqual({
      lines: ['ОсОО «Ала-Тоо» — Платит одной суммой: разовый контрагент'],
      more: 0,
    });
    const many = Array.from({ length: 43 }, () => ({
      ...one,
      param: 'svc' as const,
      reason: 'paused' as const,
    }));
    const out = skippedLines(t, many);
    expect(out.lines).toHaveLength(40);
    expect(out.lines[0]).toBe('ОсОО «Ала-Тоо» — Обслуживание: обслуживание уже приостановлено');
    expect(out.more).toBe(3);
  });

  it('итог: «Изменено: N контрагентов; пропущено: M» — пропущены выбранные без изменений', () => {
    const r = {
      selected: 5,
      changed: 2,
      counts: [],
      skipped: [],
      applied: true,
      rows: [],
      rowsTotal: 0,
      money: null,
      check: 'x',
    };
    expect(paramsDoneText(t, r)).toBe('Изменено: 2 контрагента; пропущено: 3');
    expect(paramsDoneText(t, { ...r, changed: 5 })).toBe('Изменено: 5 контрагентов; пропущено: 0');
  });
});

describe('«Изменить параметры»: параметры оплаты (ТЗ 10.12, блок 1 п. 4)', () => {
  const today = '2026-12-10';
  const fee = { ...emptyFeeDraft('2026-12'), amount: '5 000', from: '2027-01' };
  const all = ['start', 'fee', 'first', 'fday', 'off', 'own'] as const;

  it('в запрос — значения полей под выбором; неверное поле не уходит', () => {
    const draft = {
      ...EMPTY_PARAMS_DRAFT,
      start: 'set',
      fee: 'set',
      first: 'prorate',
      fday: '15',
      off: 'on',
      own: 'set',
    };
    const f = { ...fee, start: '2026-05-01', offMonth: '2026-11', ownAmount: '3 500,50' };
    expect(paramsValues(draft, all, f)).toEqual({
      start: '2026-05-01',
      fee: { amount: 500_000, period: 'M', from: '2027-01', only: true, fromStart: false },
      first: 'prorate',
      fday: 15,
      off: { month: '2026-11', on: true, reports: true, drop: false },
      own: { month: '2026-12', amount: 350_050 },
    });
    expect(paramsValues({ ...draft, own: 'rate', off: 'off' }, ['off', 'own'], f)).toEqual({
      off: { month: '2026-11', on: false },
      own: { month: '2026-12', amount: null },
    });
    // Без полей оплаты (старый вызов) и с пустой суммой параметр не уходит.
    expect(paramsValues(draft, ['fee'])).toEqual({});
    expect(paramsValues(draft, ['fee'], { ...f, amount: '' })).toEqual({});
    expect(paramsValues(draft, ['start'], { ...f, start: '' })).toEqual({});
  });

  it('ошибки полей при «Далее»: дата, сумма, месяц, причина', () => {
    const err = (d: Partial<typeof EMPTY_PARAMS_DRAFT>, f = fee, reason = '') =>
      feeDraftErrors(t, { ...EMPTY_PARAMS_DRAFT, ...d }, all, f, reason, today);
    expect(err({ start: 'set' })).toMatchObject({ start: 'Укажите дату' });
    expect(err({ start: 'set' }, { ...fee, start: '2026-12-11' }).start).toBe(
      t('err.start_future'),
    );
    expect(err({ start: 'set' }, { ...fee, start: '1999-12-31' }).start).toBe(t('err.start_year'));
    expect(err({ fee: 'set' }, { ...fee, amount: '-1' })).toEqual({
      fee: 'Введите сумму: 0 или больше',
    });
    expect(err({ fee: 'set' }, { ...fee, from: '' })).toMatchObject({ fee: 'Укажите месяц' });
    expect(err({ off: 'on' }, { ...fee, offMonth: '' })).toMatchObject({ off: 'Укажите месяц' });
    expect(err({ own: 'set' }, { ...fee, ownAmount: '' })).toMatchObject({
      own: 'Введите сумму: 0 или больше',
    });
    // Ставка с будущего месяца «только тем, у кого ставки нет» — без причины.
    expect(err({ fee: 'set' })).toEqual({});
    // С прошлого или текущего месяца, дата начала, месяц без обслуживания — причина обязательна.
    expect(err({ fee: 'set' }, { ...fee, from: '2026-12' })).toEqual({ reason: 'Укажите причину' });
    expect(err({ fee: 'set' }, { ...fee, only: false })).toEqual({ reason: 'Укажите причину' });
    expect(err({ off: 'on' })).toEqual({ reason: 'Укажите причину' });
    expect(err({ off: 'on' }, fee, '  ')).toEqual({ reason: 'Укажите причину' });
    expect(err({ off: 'on' }, fee, 'Каникулы')).toEqual({});
    // Закрытое поле (нет права) не проверяется.
    expect(
      feeDraftErrors(t, { ...EMPTY_PARAMS_DRAFT, start: 'set' }, ['fee'], fee, '', today),
    ).toEqual({});
  });

  it('поле «Причина» — когда выбран параметр оплаты', () => {
    expect(reasonShown({ ...EMPTY_PARAMS_DRAFT, svc: 'pause' }, ['svc', 'fday'])).toBe(false);
    expect(reasonShown({ ...EMPTY_PARAMS_DRAFT, fday: '5' }, ['svc', 'fday'])).toBe(true);
    expect(reasonShown({ ...EMPTY_PARAMS_DRAFT, fday: '5' }, ['svc'])).toBe(false);
  });

  it('значение словами: ставка (задним числом), день оплаты, месяцы', () => {
    const draft = { ...EMPTY_PARAMS_DRAFT, fee: 'set', fday: '15', off: 'on', own: 'rate' };
    const v = {
      fee: { amount: 500_000, period: 'M' as const, from: '2026-11', only: true, fromStart: false },
      off: { month: '2026-11', on: true },
      own: { month: '2026-12', amount: null },
      start: '2026-05-01',
    };
    expect(sp(paramValueText(t, 'fee', draft, '2027-01', [], v, today))).toBe(
      '5 000 сом в месяц с ноября 2026 (задним числом)',
    );
    expect(
      sp(
        paramValueText(
          t,
          'fee',
          draft,
          '2027-01',
          [],
          { fee: { ...v.fee, from: '2027-01' } },
          today,
        ),
      ),
    ).toBe('5 000 сом в месяц с января 2027');
    expect(paramValueText(t, 'fday', draft, '2027-01', [])).toBe('15-е число');
    expect(paramValueText(t, 'start', draft, '2027-01', [], v)).toBe('01.05.2026');
    expect(paramValueText(t, 'off', draft, '2027-01', [], v)).toBe('Поставить: ноябрь 2026');
    // Галочки «Отчёты этого месяца» (доработки 11.12.2026, П1–П3; прототип v209 `cpFeeDefs.off.vTxt`).
    const offWith = (o: object) => ({ ...v, off: { ...v.off, ...o } });
    expect(paramValueText(t, 'off', draft, '2027-01', [], offWith({ reports: false }))).toBe(
      'Поставить: ноябрь 2026, отчёты создаются',
    );
    expect(
      paramValueText(t, 'off', draft, '2027-01', [], offWith({ reports: true, drop: true })),
    ).toBe('Поставить: ноябрь 2026, созданные отчёты без движения удаляются');
    expect(
      paramsValues({ ...EMPTY_PARAMS_DRAFT, off: 'on' }, ['off'], {
        ...emptyFeeDraft('2026-11'),
        offRep: false,
        offDel: true,
      }).off,
    ).toEqual({ month: '2026-11', on: true, reports: false, drop: false });
    expect(paramValueText(t, 'own', draft, '2027-01', [], v)).toBe(
      'Вернуть сумму по ставке: декабрь 2026 — по ставке',
    );
  });

  it('строки «было → станет» и долг контрагента', () => {
    const values = {
      start: '2026-05-01',
      fee: { amount: 500_000, period: 'M' as const, from: '2026-11', only: true, fromStart: false },
      off: { month: '2026-11', on: false },
      own: { month: '2026-12', amount: 300_000 },
    };
    const row = {
      id: E1,
      name: 'ОсОО «Ала-Тоо»',
      params: ['start', 'fee', 'off', 'own'] as ('start' | 'fee' | 'off' | 'own')[],
      start: '2026-07-10',
      tariff: null,
      own: 500_000,
      debt: { before: 12_000_000, after: 9_000_000 },
    };
    expect(rowLines(t, row, values).map(sp)).toEqual([
      'Дата начала обслуживания: 10.07.2026 → 01.05.2026',
      'Стоимость обслуживания: — → 5 000 сом в месяц с ноября 2026',
      'Месяц без обслуживания: ноябрь 2026: обслуживание возвращено',
      'Своя сумма за месяц: декабрь 2026: 5 000 сом → 3 000 сом',
    ]);
    // Месяц без обслуживания с числом отчётов от сервера (доработки 19.12.2026, П1; прототип v209 `feeOffSplit`).
    const offOn = { off: { month: '2026-11', on: true, reports: true, drop: true } };
    const offRow = { ...row, params: ['off'] as 'off'[] };
    expect(rowLines(t, { ...offRow, off: { drop: 2, na: 1 } }, offOn).map(sp)).toEqual([
      'Месяц без обслуживания: ноябрь 2026: без обслуживания, удалится отчётов: 2, «Не требуется»: 1',
    ]);
    expect(rowLines(t, { ...offRow, off: { drop: 0, na: 3 } }, offOn).map(sp)).toEqual([
      'Месяц без обслуживания: ноябрь 2026: без обслуживания, «Не требуется»: 3',
    ]);
    expect(rowLines(t, { ...offRow, off: { drop: 0, na: 0 } }, offOn).map(sp)).toEqual([
      'Месяц без обслуживания: ноябрь 2026: без обслуживания',
    ]);
    // «Не создавать отчёты» снята — числа нет, отчёты создаются.
    expect(
      rowLines(t, offRow, { off: { month: '2026-11', on: true, reports: false } }).map(sp),
    ).toEqual(['Месяц без обслуживания: ноябрь 2026: без обслуживания, отчёты создаются']);
    // Параметр пропущен у контрагента — строки нет.
    expect(rowLines(t, { ...row, params: ['fee'], tariff: 400_000 }, values).map(sp)).toEqual([
      'Стоимость обслуживания: 4 000 сом → 5 000 сом в месяц с ноября 2026',
    ]);
    const debt = rowDebt(row);
    expect([sp(debt!.from), sp(debt!.to)]).toEqual(['120 000,00', '90 000,00']);
    expect(rowDebt({ ...row, debt: undefined })).toBeNull();
  });

  it('«Деньги»: рост, уменьшение, аванс, новый долг, срок досчитанного', () => {
    const m = moneyTexts(t, { grow: 500_000, fall: 0, advance: 0, newDebt: 2, late: true });
    expect({ ...m, grow: sp(m.grow) }).toEqual({
      grow: 'долг вырастет на 5 000 сом',
      fall: null,
      advance: null,
      none: null,
      newDebt: 'Долг появится у 2 контрагентов',
      late: t('cp.params.money.late'),
    });
    const none = moneyTexts(t, { grow: 0, fall: 0, advance: 0, newDebt: 1, late: false });
    expect(none.none).toBe('Долг и аванс не меняются');
    expect(none.newDebt).toBe('Долг появится у 1 контрагента');
    expect(none.late).toBeNull();
  });

  it('«Пропускаются» у параметров оплаты: месяц, отчёт и дата в причине', () => {
    const s = { id: E1, name: 'ИП Асанов' };
    const lines = skippedLines(t, [
      { ...s, param: 'fee', reason: 'has_rate' },
      { ...s, param: 'fee', reason: 'month_early', month: '2026-07' },
      { ...s, param: 'start', reason: 'start_paid', month: '2026-03' },
      { ...s, param: 'start', reason: 'start_report', report: 'ЕН', date: '2026-04-15' },
      { ...s, param: 'start', reason: 'start_limit', month: '2026-03' },
      { ...s, param: 'start', reason: 'start_limit', date: '2026-04-15' },
    ]).lines;
    expect(lines.map(sp)).toEqual([
      'ИП Асанов — Стоимость обслуживания: ставка уже есть',
      'ИП Асанов — Стоимость обслуживания: месяц раньше допустимого: начисления с июля 2026',
      'ИП Асанов — Дата начала обслуживания: Есть оплата обслуживания за март 2026: дата начала должна быть не позже этого месяца',
      'ИП Асанов — Дата начала обслуживания: Отчёт «ЕН» сдан 15.04.2026: дата начала должна быть не позже',
      'ИП Асанов — Дата начала обслуживания: Дата начала должна быть не позже месяца: март 2026',
      'ИП Асанов — Дата начала обслуживания: Дата начала должна быть не позже 15.04.2026',
    ]);
  });
});

describe('«Изменить параметры»: сведения с «Действует с»', () => {
  const options = infoOptions(t, {
    regimes: [
      { code: 'РЕЖ-01', name: 'Общий', fullName: 'Общий налоговый режим', active: true },
      { code: 'РЕЖ-02', name: 'Старый', fullName: '', active: false },
    ],
    benefits: [{ code: 'ЛЬГ-09', name: 'ПВТ', active: true }],
    forms: [{ code: 'ФС-01', name: 'ОсОО', active: true }],
    offices: [
      { code: 'У-1', name: 'Ленинский', gnsCode: '001', active: true },
      { code: 'У-2', name: 'Ошский', gnsCode: null, active: true },
    ],
  });

  it('варианты — действующие значения, режим можно снять; значения уходят кодами', () => {
    expect(options.regime).toEqual([
      ['-', 'Не указан'],
      ['РЕЖ-01', 'Общий налоговый режим'],
    ]);
    expect(options.office.map(([, x]) => x)).toEqual(['001 · Ленинский', 'Ошский']);
    expect(options.size.map(([x]) => x)).toEqual(['small', 'medium', 'large']);
    const draft = { ...EMPTY_PARAMS_DRAFT, regime: '-', size: 'medium', benOn: 'ЛЬГ-09' };
    expect(paramsValues(draft, ['regime', 'size', 'benOn', 'form'])).toEqual({
      regime: '-',
      size: 'medium',
      benOn: 'ЛЬГ-09',
    });
    const text = (since: string | null) =>
      paramValueText(t, 'size', draft, '2026-12', [], {}, '2026-12-26', { options, since });
    expect(text(null)).toBe('Средний');
    expect(text('2027-01')).toBe('Средний, с января 2027');
  });

  it('строки «Было → станет» и причины пропуска', () => {
    const row = {
      id: E1,
      name: 'А',
      params: ['size' as const],
      info: [{ param: 'size' as const, was: 'Малый', now: 'Средний' }],
    };
    expect(rowLines(t, row, { size: 'medium' })).toEqual(['Размер бизнеса: Малый → Средний']);
    const skipped = [
      { id: E1, name: 'А', param: 'office' as const, reason: 'blocked' as const, text: 'Занят' },
      {
        id: E1,
        name: 'Б',
        param: 'size' as const,
        reason: 'since_start' as const,
        month: '2026-09',
      },
    ];
    expect(skippedLines(t, skipped).lines).toEqual([
      'А — Налоговый орган (УГНС): Занят',
      'Б — Размер бизнеса: Не раньше начала обслуживания: сентябрь 2026',
    ]);
  });
});
