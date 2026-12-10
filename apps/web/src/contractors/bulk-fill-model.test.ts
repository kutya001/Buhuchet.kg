import { defaultUiTexts, type PermissionId } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  fillColsOn,
  fillCols,
  fillCurrentText,
  fillKeyboard,
  fillLines,
  fillNeed,
  fillParseRow,
  fillServerErrors,
  fillSkippedLines,
  fillState,
  type FillCurrentRow,
} from './bulk-fill-model';

// Окно «Заполнить по списку» (доработки 10.12.2026, блок 1, пункт 3; прототип v202 `cpFillDlg`): разбор ячеек,
// серые текущие значения, неверные ячейки с причиной, причина, строки шага 2.

const t = makeTranslate(defaultUiTexts());
const today = '2026-12-10';
const codes = [{ code: '996', mask: 'XXX XXX XXX' }];
const only =
  (...ps: PermissionId[]) =>
  (p: PermissionId) =>
    ps.includes(p);
/** Суммы и даты пишутся с неразрывными пробелами — в ожиданиях обычные. */
const sp = (s: string | undefined) => s?.replace(/[\u00a0\u202f]/g, ' ');
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

/** Контрагент окна: заведён 01.10.2026, начало — 01.03.2026 (раньше заведения), ставка 10 000 с ноября. */
const row = (n: number, patch: Partial<FillCurrentRow> = {}): FillCurrentRow => ({
  id: ID(n),
  name: `ОсОО «${n}»`,
  inn: `0000000000000${n}`,
  archived: false,
  oneOff: false,
  start: '2026-03-01',
  phone: '+996555100200',
  head: 'Асанов А.',
  contact: '',
  note: '',
  contractNo: '12',
  contractDate: '2026-03-01',
  fee: {
    tariffs: [{ amount: 1_000_000, period: 'M', from: '2026-11' }],
    feeDay: 5,
    createdOn: '2026-10-01',
    fromStart: false,
  },
  ...patch,
});
const all = new Set(fillCols(true));
const o = { pre: false, today, codes };

describe('«Заполнить по списку»: столбцы', () => {
  it('столбцов оплаты нет у того, кто плату не видит; заранее — сумма и месяц, если на них есть права', () => {
    expect(fillCols(false)).toEqual(['start', 'phone', 'head', 'contact', 'cno', 'cdate', 'note']);
    expect(fillCols(true).slice(0, 4)).toEqual(['fee', 'per', 'from', 'fday']);
    expect([...fillColsOn(fillCols(true), () => true)]).toEqual(['fee', 'from']);
    expect([...fillColsOn(fillCols(true), only('fee', 'createCp'))]).toEqual([]);
  });

  it('без своих прав столбец закрыт с «Нужно право «…»»; клавиатура телефона — по столбцу', () => {
    expect(fillNeed(t, 'fee', only('fee'))).toBe('Нужно право «Менять журнал тарифов»');
    expect(fillNeed(t, 'fday', only('cpView'))).toMatch(/^Нужно право «.+», «.+»$/);
    expect(fillNeed(t, 'note', only('createCp'))).toBeNull();
    expect(fillKeyboard('fee')).toBe('decimal');
    expect(fillKeyboard('start')).toBe('numeric');
    expect(fillKeyboard('phone')).toBe('text');
  });

  it('серым — текущие значения; месяц заранее: со ставкой — текущий, без ставки — первый месяц начислений', () => {
    const r = row(1);
    expect(sp(fillCurrentText(t, 'fee', r, o))).toBe('10 000');
    expect(fillCurrentText(t, 'per', r, o)).toBe('в месяц');
    expect(fillCurrentText(t, 'from', r, o)).toBe('12.2026');
    expect(fillCurrentText(t, 'fday', r, o)).toBe('5');
    expect(fillCurrentText(t, 'start', r, o)).toBe('01.03.2026');
    expect(sp(fillCurrentText(t, 'phone', r, o))).toBe('+996 555 100 200');
    expect(fillCurrentText(t, 'cno', r, o)).toBe('12');
    expect(fillCurrentText(t, 'cdate', r, { ...o })).toBe('01.03.2026');
    const bare = row(2, { fee: { ...row(2).fee!, tariffs: [] } });
    expect(fillCurrentText(t, 'fee', bare, o)).toBe('');
    expect(fillCurrentText(t, 'from', bare, o)).toBe('10.2026');
    expect(fillCurrentText(t, 'from', bare, { ...o, pre: true })).toBe('03.2026');
  });
});

describe('«Заполнить по списку»: разбор ячеек', () => {
  it('сумма с пробелами и запятой, периодичность и месяц словами; не указанные — текущая ставка и месяц заранее', () => {
    expect(fillParseRow(t, row(1), { fee: '12 500,50' }, all, o)).toEqual({
      values: { fee: { amount: 1_250_050, period: 'M', from: '2026-12' } },
      err: {},
    });
    expect(
      fillParseRow(t, row(1), { fee: '120000', per: 'в год', from: 'январь 2027' }, all, o).values,
    ).toEqual({ fee: { amount: 12_000_000, period: 'Y', from: '2027-01' } });
  });

  it('буква вместо суммы, минус, периодичность и месяц без суммы — причина в ячейке', () => {
    expect(fillParseRow(t, row(1), { fee: '5к' }, all, o).err).toEqual({ fee: 'Не число' });
    expect(fillParseRow(t, row(1), { fee: '−300' }, all, o).err).toEqual({
      fee: 'Сумма меньше нуля',
    });
    expect(fillParseRow(t, row(1), { per: 'в год' }, all, o).err).toEqual({
      per: 'Укажите стоимость в этой строке',
    });
    expect(fillParseRow(t, row(1), { from: '11.2026' }, all, o).err).toEqual({
      from: 'Укажите стоимость в этой строке',
    });
    expect(fillParseRow(t, row(1), { fee: '1', per: 'иногда', from: '13.2026' }, all, o)).toEqual({
      values: {},
      err: { per: 'Введите «в месяц» или «в год»', from: 'Месяц в виде 11.2026' },
    });
  });

  it('день, даты, телефон, номер договора; неотмеченный столбец не считается', () => {
    const p = fillParseRow(
      t,
      row(1),
      {
        fday: '29',
        start: '31.02.2026',
        phone: '0555 123 456',
        cno: '№ 15-А',
        cdate: '2026-11-12',
        head: 'Бекова Б.',
      },
      all,
      o,
    );
    expect(p.err).toEqual({ fday: 'Число от 1 до 28', start: 'Дата в виде 12.11.2026' });
    expect(p.values).toEqual({
      phone: '+996555123456',
      contractNo: '15-А',
      contractDate: '2026-11-12',
      head: 'Бекова Б.',
    });
    expect(fillParseRow(t, row(1), { phone: '12345' }, all, o).err).toEqual({
      phone: 'Номер телефона: 9 цифр после +996 или номер с кодом страны',
    });
    expect(fillParseRow(t, row(1), { note: 'x'.repeat(2001) }, all, o).err).toEqual({
      note: 'Не длиннее 2000 знаков',
    });
    // Пределы продукта (docs/deviations.md п. О-168): сумма больше предела, год даты начала раньше 2000.
    expect(fillParseRow(t, row(1), { fee: '10 000 000 001' }, all, o).err).toEqual({
      fee: 'Слишком большая сумма',
    });
    const y = fillState(t, [row(1)], { [row(1).id]: { start: '01.01.1999' } }, all, {
      ...o,
      server: new Map(),
    });
    expect(y.errors.get(row(1).id)).toEqual({ start: 'Проверьте год' });
    expect(fillParseRow(t, row(1), { head: 'Бекова Б.' }, new Set(['fee']), o)).toEqual({
      values: {},
      err: {},
    });
  });

  it('у архивного ячейки не меняются, у разового — столбцы оплаты и дата начала', () => {
    expect(fillParseRow(t, row(1, { archived: true }), { fee: 'х', head: 'Б' }, all, o)).toEqual({
      values: {},
      err: {},
    });
    expect(
      fillParseRow(t, row(1, { oneOff: true }), { fee: 'х', start: 'х', head: 'Б' }, all, o),
    ).toEqual({ values: { head: 'Б' }, err: {} });
  });
});

describe('«Заполнить по списку»: окно целиком', () => {
  it('месяц раньше допустимого — с подсказкой про галочку; с галочкой — проходит и нужна причина', () => {
    const rows = [row(1, { fee: { ...row(1).fee!, tariffs: [] } }), row(2)];
    const raw = { [ID(1)]: { fee: '5000', from: '05.2026' }, [ID(2)]: { fee: '11000' } };
    const s = fillState(t, rows, raw, all, { ...o, server: new Map() });
    expect(s.errors.get(ID(1))).toEqual({
      from: 'Раньше допустимого: не раньше октября 2026 (или отметьте «Начислить и за месяцы до заведения»)',
    });
    expect(s.bad).toBe(1);
    expect(s.rows).toEqual([
      { id: ID(2), fee: { amount: 1_100_000, period: 'M', from: '2026-12' } },
    ]);
    // Ставка с текущего месяца — начисление «задним числом»: причина обязательна.
    expect(s.reasonNeeded).toBe(true);
    const p = fillState(t, rows, raw, all, { ...o, pre: true, server: new Map() });
    expect(p.bad).toBe(0);
    expect(p.rows.map((r) => r.id)).toEqual([ID(1), ID(2)]);
  });

  it('будущая ставка новой записью и текст — без причины; значение уже такое — не изменение', () => {
    const s = fillState(
      t,
      [row(1), row(2)],
      { [ID(1)]: { fee: '10000', from: '01.2027' }, [ID(2)]: { head: 'Асанов А.' } },
      all,
      { ...o, server: new Map() },
    );
    expect(s.reasonNeeded).toBe(false);
    expect(s.plan.change.size).toBe(1);
    expect(s.plan.skipped).toEqual([{ id: ID(2), reason: 'same' }]);
  });

  it('ответ сервера держится в ячейке, пока её не исправят; дата договора позже сегодня — неверна', () => {
    const server = fillServerErrors(
      t,
      [row(1)],
      [{ id: ID(1), col: 'start', code: 'start_limit', date: '2026-04-15' }],
      false,
    );
    expect(server.get(`${ID(1)}|start`)).toBe('Дата начала должна быть не позже 15.04.2026');
    const s = fillState(
      t,
      [row(1)],
      { [ID(1)]: { start: '01.05.2026', cdate: '01.01.2027' } },
      all,
      { ...o, server },
    );
    expect(s.errors.get(ID(1))).toEqual({
      start: 'Дата начала должна быть не позже 15.04.2026',
      cdate: 'Позже сегодняшней даты',
    });
    expect(s.rows).toEqual([]);
    // Столбец сняли — ответа сервера по нему нет.
    const off = fillState(t, [row(1)], {}, new Set(['fee']), { ...o, server });
    expect(off.bad).toBe(0);
  });

  it('ответ сервера про оплату и сданный отчёт — текстами окна «Изменить параметры»', () => {
    const m = fillServerErrors(
      t,
      [row(1)],
      [
        { id: ID(1), col: 'start', code: 'start_paid', month: '2026-04' },
        { id: ID(1), col: 'from', code: 'month_early', month: '2026-10' },
      ],
      false,
    );
    expect(m.get(`${ID(1)}|start`)).toBe(
      'Есть оплата обслуживания за апрель 2026: дата начала должна быть не позже этого месяца',
    );
    expect(m.get(`${ID(1)}|from`)).toMatch(/^Раньше допустимого: не раньше октября 2026 \(или/);
  });
});

describe('«Заполнить по списку»: шаг «Проверьте, что изменится»', () => {
  it('строки «было → станет»: новая ставка задним числом, правка ставки месяца, поля', () => {
    const lines = fillLines(
      t,
      [
        { k: 'tariff', amount: 500_000, period: 'M', from: '2026-11', was: null },
        {
          k: 'tariff',
          amount: 1_200_000,
          period: 'M',
          from: '2027-01',
          was: { amount: 1_000_000, period: 'M' },
        },
        { k: 'fday', from: 5, to: 10 },
        { k: 'start', from: '2026-03-01', to: '2026-02-01' },
        { k: 'phone', from: '', to: '+996555123456' },
        { k: 'contractDate', from: null, to: '2026-11-12' },
        { k: 'note', from: 'старое', to: 'новое' },
      ],
      o,
    ).map(sp);
    expect(lines).toEqual([
      'новая ставка 5 000 сом в месяц с ноября 2026 (задним числом)',
      'ставка с января 2027: 10 000 сом → 12 000 сом в месяц',
      'день оплаты обслуживания: 5 → 10',
      'дата начала обслуживания: 01.03.2026 → 01.02.2026',
      'телефон: — → +996 555 123 456',
      'дата договора: — → 12.11.2026',
      'примечание: старое → новое',
    ]);
  });

  it('«Пропускаются»: архив и разовый — «параметры не меняются», остальные — «пустые ячейки…»', () => {
    const s = fillSkippedLines(t, [
      { id: ID(1), name: 'А', reason: 'archived' },
      { id: ID(2), name: 'Б', reason: 'one_off' },
      { id: ID(3), name: 'В', reason: 'same' },
    ]);
    expect(s).toEqual({
      lines: [
        'А — в архиве: параметры не меняются',
        'Б — разовый контрагент: параметры не меняются',
        'В — пустые ячейки или значения уже такие',
      ],
      more: 0,
    });
  });
});
