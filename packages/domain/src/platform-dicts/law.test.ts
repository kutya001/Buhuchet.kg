import { describe, expect, it } from 'vitest';
import {
  LAW_ACT_KEY_RE,
  LAW_LIMITS,
  lawActEditions,
  lawActProblems,
  lawCanMove,
  lawEditionDate,
  lawEditionText,
  lawHttps,
  lawIoExact,
  lawLabel,
  lawLinkClean,
  lawLinkCode,
  lawLinkProblems,
  lawMarks,
  lawMove,
  type LawActValue,
  type LawLinkValue,
} from './law';

describe('Ссылки на закон: адрес, ключ акта и редакция (прототип v181)', () => {
  it('ссылкой становится только https без пробелов, кавычек и угловых скобок', () => {
    expect(lawHttps(' https://cbd.minjust.gov.kg/3-39/edition/57656/ru?anchor=st_423 ')).toBe(
      'https://cbd.minjust.gov.kg/3-39/edition/57656/ru?anchor=st_423',
    );
    for (const bad of [
      'http://cbd.minjust.gov.kg/3-39',
      'javascript:alert(1)',
      'https://a b',
      'https://a"b',
      "https://a'b",
      'https://a<b>',
      'data:text/html,1',
      '',
      null,
      undefined,
    ])
      expect(lawHttps(bad)).toBeNull();
  });

  it('ключ акта — латиница и цифры с буквы', () => {
    for (const ok of ['nk', 'pkiReg', 'pkm236']) expect(LAW_ACT_KEY_RE.test(ok)).toBe(true);
    for (const bad of ['', '1nk', 'н к', 'nk-1', 'nk_1'])
      expect(LAW_ACT_KEY_RE.test(bad)).toBe(false);
  });

  it('редакция — ДД.ММ.ГГГГ, существующая дата; пусто — без редакции', () => {
    expect(lawEditionDate('06.08.2026')).toBe('2026-08-06');
    expect(lawEditionDate(' ')).toBeNull();
    expect(lawEditionDate(null)).toBeNull();
    expect(lawEditionDate('31.02.2026')).toBeUndefined();
    expect(lawEditionDate('2026-08-06')).toBeUndefined();
    expect(lawEditionText('2026-08-06')).toBe('06.08.2026');
    expect(lawEditionText(null)).toBe('');
  });
});

const RLO = String.fromCharCode(0x202e);
const link = (over: Partial<LawLinkValue> = {}): LawLinkValue => ({
  act: 'nk',
  place: 'ст. 423',
  edition: '2026-08-06',
  url: 'https://cbd.minjust.gov.kg/112340/edition/1700000/ru#st423',
  exact: true,
  opensAt: '',
  verify: false,
  ...over,
});
const act = (over: Partial<LawActValue> = {}): LawActValue => ({
  key: 'nk',
  name: 'Налоговый кодекс Кыргызской Республики',
  shortName: 'Налоговый кодекс',
  edition: '2026-08-06',
  editionLaw: 'Закон КР от 06.08.2026 № 145',
  url: 'https://cbd.minjust.gov.kg/112340/edition/1700000/ru',
  note: '',
  editions: {},
  ...over,
});
const ACTS = new Set(['nk', 'tk']);

describe('Ссылки на закон в Админке: правила окна и загрузки (этап 1, П7–П8)', () => {
  it('ссылка: акт из справочника, место обязательно, редакция — дата, адрес — https', () => {
    expect(lawLinkProblems(link(), ACTS)).toEqual({});
    expect(lawLinkProblems(link({ act: 'xx', place: ' ' }), ACTS)).toEqual({
      act: 'act',
      place: 'place',
    });
    expect(lawLinkProblems(link({ edition: '2026-02-30' }), ACTS)).toEqual({ edition: 'edition' });
    for (const url of ['http://x.kg/a', 'javascript:alert(1)', 'data:text/html,x', 'ftp://x']) {
      expect(lawLinkProblems(link({ url }), ACTS)).toEqual({ url: 'url' });
    }
    expect(lawLinkProblems(link({ url: null }), ACTS)).toEqual({});
  });

  it('знаки смены направления письма и управляющие знаки не принимаются, длина — по пределам', () => {
    expect(lawLinkProblems(link({ place: `ст. ${RLO}324` }), ACTS)).toEqual({ place: 'chars' });
    expect(lawLinkProblems(link({ url: `https://x.kg/${RLO}a` }), ACTS)).toEqual({ url: 'chars' });
    expect(lawLinkProblems(link({ opensAt: `глава\u000125` }), ACTS)).toEqual({ opensAt: 'chars' });
    expect(lawLinkProblems(link({ place: 'с'.repeat(LAW_LIMITS.place + 1) }), ACTS)).toEqual({
      place: 'long',
    });
    expect(
      lawLinkProblems(link({ url: `https://x.kg/${'a'.repeat(LAW_LIMITS.url)}` }), ACTS),
    ).toEqual({ url: 'long' });
  });

  it('«Куда откроется» заполнено — ссылка не на саму статью; пробелы по краям убираются', () => {
    expect(lawLinkClean(link({ opensAt: ' глава 25 ', exact: true }))).toMatchObject({
      opensAt: 'глава 25',
      exact: false,
    });
    expect(lawLinkClean(link({ url: '  ', edition: '' }))).toMatchObject({
      url: null,
      edition: null,
    });
  });

  it('акт: ключ — латиница и цифры, новый ключ не занят, названия обязательны', () => {
    const keys = new Set(['nk']);
    expect(lawActProblems(act({ key: 'tk' }), { isNew: true, keys })).toEqual({});
    expect(lawActProblems(act(), { isNew: true, keys })).toEqual({ key: 'key_taken' });
    expect(lawActProblems(act(), { isNew: false, keys })).toEqual({});
    expect(lawActProblems(act({ key: '' }), { isNew: true, keys }).key).toBe('key_empty');
    expect(lawActProblems(act({ key: '1nk' }), { isNew: true, keys }).key).toBe('key_bad');
    expect(lawActProblems(act({ shortName: ' ', name: '' }), { isNew: false, keys })).toEqual({
      shortName: 'short',
      name: 'name',
    });
    expect(
      lawActProblems(act({ url: 'http://x.kg', note: `строка\nвторая${RLO}` }), {
        isNew: false,
        keys,
      }),
    ).toEqual({ url: 'url', note: 'chars' });
    expect(lawActProblems(act({ note: 'строка\nвторая\tтаб' }), { isNew: false, keys })).toEqual(
      {},
    );
  });

  it('перевод на текущую редакцию: номер редакции в адресе меняется, якорь остаётся (прототип lawMove)', () => {
    const a = act({ url: 'https://cbd.minjust.gov.kg/112340/edition/1800000/ru' });
    const old = link({ edition: '2025-01-01' });
    expect(lawMove(old, a, 'начало акта')).toEqual({
      ...old,
      edition: '2026-08-06',
      url: 'https://cbd.minjust.gov.kg/112340/edition/1800000/ru#st423',
    });
    // Другой адрес — адрес акта, «начало акта» и «сверить».
    expect(lawMove(link({ url: 'https://other.kg/x', edition: null }), a, 'начало акта')).toEqual(
      link({
        edition: '2026-08-06',
        url: 'https://cbd.minjust.gov.kg/112340/edition/1800000/ru',
        exact: false,
        opensAt: 'начало акта',
        verify: true,
      }),
    );
    // Без редакции или https-адреса у акта перевода нет.
    expect(lawCanMove(act({ url: null }))).toBe(false);
    expect(lawMove(old, act({ edition: null }), 'начало акта')).toBeNull();
  });

  it('перевод редакции разбирает адрес как регулярное выражение прототипа и быстро на длинном адресе', () => {
    const proto = (l: string, a: string): string | null => {
      const m = /^(.*\/edition\/)(\d+)(\/.*)?$/.exec(a);
      const n = /^(.*\/edition\/)(\d+)(\/.*)$/.exec(l);
      return m && n && m[1] === n[1] ? `${n[1]}${m[2]}${n[3]}` : null;
    };
    const acts = [
      'https://x.kg/1/edition/9',
      'https://x.kg/1/edition/9/ru',
      'https://x.kg/1/edition/9/edition/8/ru',
      'https://x.kg/1/edition/x/ru',
      'https://x.kg/1/edition//ru',
    ];
    const links = [
      'https://x.kg/1/edition/5/ru#st1',
      'https://x.kg/1/edition/5',
      'https://x.kg/1/edition/9/edition/5/kg',
      'https://x.kg/1/edition/5/edition/x/ru',
      'https://x.kg/2/edition/5/ru',
    ];
    for (const a of acts)
      for (const u of links) {
        const got = lawMove(link({ url: u }), act({ url: a }), 'начало акта');
        const want = proto(u, a);
        expect(got?.url).toBe(want ?? a);
      }
    // Адрес из повторов «/edition/0/» — разбор линейный, без зависания (CodeQL).
    const long = `https://x.kg${'/edition/0'.repeat(20000)}x`;
    const started = performance.now();
    expect(lawMove(link({ url: long }), act({ url: long }), 'начало акта')?.url).toBe(long);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('номер редакции запоминается по адресу акта', () => {
    expect(
      lawActEditions({ '01.01.2025': 1 }, '2026-08-06', 'https://x.kg/a/edition/1700000/ru'),
    ).toEqual({ '01.01.2025': 1, '06.08.2026': 1700000 });
    expect(lawActEditions({}, '2026-08-06', 'https://x.kg/a')).toEqual({});
  });

  it('подпись и пометки ссылки (прототип lawLabel, lawMarks)', () => {
    const ed = (d: string) => `ред. ${d}`;
    expect(lawLabel(link(), 'Налоговый кодекс', ed)).toBe(
      'Налоговый кодекс, ст. 423 · ред. 06.08.2026',
    );
    expect(lawLabel(link({ edition: null, place: '' }), undefined, ed)).toBe('nk');
    expect(lawMarks(link({ url: null, verify: true }))).toEqual([
      { kind: 'no_url' },
      { kind: 'verify' },
    ]);
    expect(lawMarks(link({ exact: false, opensAt: 'глава 25' }))).toEqual([
      { kind: 'opens', at: 'глава 25' },
    ]);
  });

  it('код строки файла ссылок: «код записи#номер», номер от 1 до 99', () => {
    expect(lawLinkCode('НАЛ-01#2')).toEqual({ record: 'НАЛ-01', n: 2 });
    expect(lawLinkCode('a#b#12')).toEqual({ record: 'a#b', n: 12 });
    expect(lawLinkCode('nds#0')).toBeNull();
    expect(lawLinkCode('nds#100')).toBeNull();
    expect(lawLinkCode('nds')).toBeNull();
  });

  it('«ведёт на саму статью» при загрузке из Excel (прототип DX.lawlinks.upd/add)', () => {
    // Новая ссылка: «Куда откроется» пусто — на статью, заполнено — нет.
    expect(lawIoExact(undefined, { opensAt: '' })).toBe(true);
    expect(lawIoExact(undefined, { opensAt: 'глава 25' })).toBe(false);
    // Стёрли «Куда откроется» у ссылки, где оно было, — снова на статью.
    expect(lawIoExact({ opensAt: 'глава 25', exact: false }, { opensAt: '' })).toBe(true);
    // Пустое и было: признак прежний.
    expect(lawIoExact({ opensAt: '', exact: false }, { opensAt: '' })).toBe(false);
    expect(lawIoExact({ opensAt: '', exact: true }, { opensAt: '' })).toBe(true);
  });
});
