import { describe, expect, it } from 'vitest';
import refDB from '../../../../spec/data/refDB.json';
import {
  bikAccountMismatch,
  bikCheck,
  bikFind,
  bikLine,
  bikKindOf,
  bikMark,
  bikProblems,
  bikSearch,
  bikStatusOf,
  type BikEntry,
  type BikKind,
  type BikStatus,
  type BikValue,
} from './bik';
import { requisiteProblems } from './requisites';

/*
 * «БИК банков» (аудит 06.12.2026, Н-73). Эталон — прототип v107–v108 core/bik.js (`bikCheck`, `bikSearch`,
 * `bikLine`, `bikAccWarn`) на refDB.json → dictionaries.bik: ответы получены запуском функций прототипа.
 */

type RawBik = {
  bik: string;
  swift: string;
  type: string;
  name: string;
  addr: string;
  status: string;
  succ: string;
  bank: string;
};
type RawBank = { code: string; name: string; bikCode?: string | null; active?: boolean };

const dicts = refDB.dictionaries as unknown as {
  bik: { items: RawBik[] };
  banks: { items: RawBank[] };
};

const LIST: BikEntry[] = dicts.bik.items.map((x) => ({
  bik: x.bik,
  swift: x.swift,
  kind: x.type as BikKind,
  name: x.name,
  address: x.addr,
  status: x.status as BikStatus,
  successor: x.succ || null,
  bankCode: x.bank || null,
}));
const BANKS = dicts.banks.items.map((b) => ({
  code: b.code,
  name: b.name,
  bikCode: b.bikCode || null,
  byPhone: false,
  active: true,
}));
const CODES = [{ cc: 'KG', code: '996', mask: 'XXX XXX XXX', active: true }];

describe('поиск БИК — как прототип v108 bikSearch', () => {
  it.each([
    ['бакай ош', 3, ['124017', '124027', '124024']],
    ['«Бакай»-Ош', 3, ['124017', '124027', '124024']],
    ['мбанк', 28, ['103001', '137001', '145001', '103002', '103004']],
    ['каракол элдик', 1, ['129013']],
    ['109', 23, ['109001', '109002', '109003', '109004', '109005']],
    ['оптима', 23, ['109001', '109002', '109003', '109004', '109005']],
    ['zzz', 0, []],
    ['', 0, []],
  ])('«%s» → %i, первые — %j', (query, total, first) => {
    const found = bikSearch(LIST, BANKS, query);
    expect(found.total).toBe(total);
    expect(found.rows.slice(0, 5).map((x) => x.bik)).toEqual(first);
  });

  it('закрытые БИК не предлагаются, строк — не больше предела', () => {
    const closed = LIST.find((x) => x.status === 'Закрыт')!;
    expect(bikSearch(LIST, BANKS, closed.bik).rows).toEqual([]);
    expect(bikSearch(LIST, BANKS, '1', 10).rows).toHaveLength(10);
  });
});

describe('проверка БИК — как прототип v107 bikCheck', () => {
  it('пусто и не 6 цифр — ошибка поля', () => {
    expect(bikCheck(LIST, BANKS, '').error).toBe('bik_required');
    expect(bikCheck(LIST, BANKS, '12345').error).toBe('bik_invalid');
    expect(bikCheck(LIST, BANKS, '12345a').error).toBe('bik_invalid');
  });

  it('филиал банка — провайдер по ссылке записи, без ошибок', () => {
    const r = bikCheck(LIST, BANKS, '109018');
    expect(r).toMatchObject({ error: null, warning: null, successor: null });
    expect(r.entry?.bik).toBe('109018');
    expect(r.provider?.code).toBe('БНК-14');
    expect(bikLine(LIST, r.entry!)).toBe(
      'ОАО "Оптима Банк" · Бишкекский Центральный ФОАО "Оптима Банк" · г.Бишкек, ул. Киевская, 104/1',
    );
  });

  it('НБКР — без провайдера: банк выбирается вручную', () => {
    const r = bikCheck(LIST, BANKS, '101001');
    expect(r.entry?.kind).toBe('НБКР');
    expect(r.provider).toBeNull();
    expect(r.error).toBeNull();
  });

  it('БИК не из справочника — предупреждение, сохранить можно', () => {
    expect(bikCheck(LIST, BANKS, '999999')).toMatchObject({
      entry: null,
      error: null,
      warning: 'bik_unknown',
    });
  });

  it('закрытый БИК — «БИК закрыт», преемник — только если он есть в справочнике', () => {
    expect(bikCheck(LIST, BANKS, '103003')).toMatchObject({
      error: 'bik_closed',
      successor: null,
    });
    const head = LIST.find((x) => x.bik === '109001')!;
    const withNext: BikEntry[] = [
      ...LIST,
      { ...head, bik: '109999', status: 'Закрыт', successor: '109001' },
      { ...head, bik: '109998', status: 'Закрыт', successor: '000000' },
    ];
    expect(bikCheck(withNext, BANKS, '109999')).toMatchObject({
      error: 'bik_closed',
      successor: '109001',
    });
    expect(bikCheck(withNext, BANKS, '109998').successor).toBeNull();
  });

  it('ограничения и приостановка — предупреждение', () => {
    const head = LIST.find((x) => x.bik === '109001')!;
    const list: BikEntry[] = [
      ...LIST,
      { ...head, bik: '109997', status: 'Введены ограничения' },
      { ...head, bik: '109996', status: 'Приостановлен' },
    ];
    expect(bikCheck(list, BANKS, '109997').warning).toBe('bik_restricted');
    expect(bikCheck(list, BANKS, '109996').warning).toBe('bik_restricted');
  });

  it('провайдер без ссылки записи — по «Коду банка в БИК»', () => {
    const entry = { ...LIST.find((x) => x.bik === '109018')!, bankCode: null };
    expect(bikCheck([entry], BANKS, '109018').provider?.code).toBe('БНК-14');
  });
});

describe('счёт другого банка, отметки карточки', () => {
  it('первые три цифры счёта не совпадают с кодом банка в БИК (прототип bikAccWarn)', () => {
    expect(bikAccountMismatch('109018', '1091820000884107')).toBe(false);
    expect(bikAccountMismatch('109018', '1241820000884107')).toBe(true);
    expect(bikAccountMismatch('109018', '12')).toBe(false);
    expect(bikAccountMismatch('1090', '1241820000884107')).toBe(false);
  });

  it('«БИК закрыт» и «БИК не из справочника» (прототип v176 orgAccCards)', () => {
    expect(bikMark(LIST, '103003')).toBe('closed');
    expect(bikMark(LIST, '999999')).toBe('unknown');
    expect(bikMark(LIST, '109018')).toBeNull();
    expect(bikMark(LIST, null)).toBeNull();
    expect(bikFind(LIST, ' 109 018 ')?.bik).toBe('109018');
  });
});

describe('реквизит организации со справочником БИК (сервер и форма)', () => {
  const base = {
    kind: 'acc' as const,
    accountNo: '1091820000884107',
    phone: null,
    phoneBanks: [],
  };
  it('закрытый БИК не сохраняется, банк не того БИК — ошибка у банка', () => {
    expect(
      requisiteProblems(
        { ...base, bankCode: 'БНК-13', bik: '103003' },
        'org',
        BANKS,
        CODES,
        [],
        LIST,
      ),
    ).toEqual([{ problem: 'bik_closed', field: 'bik' }]);
    expect(
      requisiteProblems(
        { ...base, bankCode: 'БНК-02', bik: '109018' },
        'org',
        BANKS,
        CODES,
        [],
        LIST,
      ),
    ).toEqual([{ problem: 'bik_bank', field: 'bankCode' }]);
    expect(
      requisiteProblems(
        { ...base, bankCode: 'БНК-14', bik: '109018' },
        'org',
        BANKS,
        CODES,
        [],
        LIST,
      ),
    ).toEqual([]);
  });

  it('БИК не из справочника и без провайдера — любой действующий банк', () => {
    for (const bik of ['999999', '101001']) {
      expect(
        requisiteProblems({ ...base, bankCode: 'БНК-02', bik }, 'org', BANKS, CODES, [], LIST),
      ).toEqual([]);
    }
  });

  it('без справочника — только вид БИК, как раньше', () => {
    expect(
      requisiteProblems({ ...base, bankCode: 'БНК-02', bik: '103003' }, 'org', BANKS, CODES),
    ).toEqual([]);
  });
});

describe('Админка «БИК банков»: окно БИК (доработки 19.12.2026, П5; прототип v107 bikDlg)', () => {
  const all = [{ bik: '124001' }, { bik: '124002' }];
  const value: BikValue = {
    bik: '124003',
    swift: '',
    kind: 'Филиал банка',
    name: 'Филиал',
    address: '',
    status: 'Активный',
    successor: '',
    bankCode: '',
    note: '',
  };

  it('новый БИК — 6 цифр и ещё нет; наименование обязательно', () => {
    expect(bikProblems(value, { all, isNew: true })).toEqual({});
    expect(bikProblems({ ...value, bik: '12a' }, { all, isNew: true })).toEqual({ bik: 'format' });
    expect(bikProblems({ ...value, bik: '124001' }, { all, isNew: true })).toEqual({
      bik: 'taken',
    });
    // У правки БИК не меняется — не проверяется.
    expect(bikProblems({ ...value, bik: '124001' }, { all, isNew: false })).toEqual({});
    expect(bikProblems({ ...value, name: '  ' }, { all, isNew: true })).toEqual({
      name: 'required',
    });
  });

  it('БИК преемника — 6 цифр, не сам БИК, есть в справочнике; банк — из провайдеров', () => {
    const at = (successor: string) => bikProblems({ ...value, successor }, { all, isNew: true });
    expect(at('124001')).toEqual({});
    expect(at('1240')).toEqual({ successor: 'format' });
    expect(at('124003')).toEqual({ successor: 'self' });
    expect(at('124009')).toEqual({ successor: 'unknown' });
    const banks = new Set(['БНК-01']);
    expect(bikProblems({ ...value, bankCode: 'БНК-02' }, { all, isNew: true, banks })).toEqual({
      bankCode: 'bank',
    });
    expect(bikProblems({ ...value, swift: 'X'.repeat(12) }, { all, isNew: true })).toEqual({
      swift: 'too_long',
    });
  });

  it('тип и статус из файла — словом или кодом НБКР', () => {
    expect(bikKindOf('3')).toBe('Филиал банка');
    expect(bikKindOf('цк кр')).toBe('ЦК КР');
    expect(bikKindOf('5')).toBeNull();
    expect(bikStatusOf('0')).toBe('Закрыт');
    expect(bikStatusOf('')).toBe('');
    expect(bikStatusOf('введены ограничения')).toBe('Введены ограничения');
    expect(bikStatusOf('?')).toBeNull();
  });
});
