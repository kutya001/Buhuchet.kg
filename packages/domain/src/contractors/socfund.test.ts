import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../l10n/texts';
import fixture from './__fixtures__/socfund.json';
import type { ContractorKind } from './rules';
import {
  penaltyText,
  socfundAuto,
  socfundAutoTexts,
  socfundBadWhy,
  socfundCapAt,
  socfundCapHint,
  socfundCapNext,
  socfundCaps,
  socfundCapSom,
  socfundCapText,
  socfundCashHint,
  socfundConfirmText,
  socfundDecide,
  socfundFlagsHistoryText,
  socfundFlagsOf,
  socfundManualMismatch,
  socfundNeeded,
  socfundPayerName,
  socfundRatesText,
  socfundShort,
  socfundState,
  socfundTariffHistoryText,
  socfundTitle,
  socfundTypeNote,
  SOCFUND_BY_REPORT,
  type SocfundChoice,
  type SocfundDict,
  type SocfundInput,
  type SocfundSubject,
  type SocfundTariffId,
} from './socfund';

// Эталон — прототип (scripts/oracle-socfund.mjs): пункты приёмки ТЗ 38 и 39, все демо-контрагенты
// и придуманные на каждую ветку правила, сохранение формы и подсказка о пене.
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);
// «Сегодня» эталона: у тарифов эталона одна строка предела с 01.01.2026 — следующей нет.
const TODAY = '2026-12-20';

const dict: SocfundDict = {
  // Эталон снят до v213 (одиночный `cap`): прежняя запись — одна строка списка `caps` (прототип sfCaps).
  tariffs: fixture.dict.tariffs.map(({ cap, ...x }) => ({
    ...x,
    id: x.id as SocfundTariffId,
    caps: cap ? [cap] : [],
  })),
  status: fixture.dict.status,
  statusNames: new Map(fixture.dict.statusNames as [string, string][]),
  exceptions: fixture.dict.exceptions,
  gkedNames: new Map(fixture.dict.gkedNames as [string, string][]),
  index: new Map(fixture.dict.index.map((x) => [x.code, x])),
  reportTypes: fixture.dict.reportTypes,
  cashHint: fixture.dict.cashHint,
};

type Case = (typeof fixture.cases)[number];
const subjectOf = (s: Case['subject']): SocfundSubject => ({
  ...s,
  kind: s.kind as ContractorKind,
  flags: socfundFlagsOf(s.flags),
});
const choiceOf = (c: Case['current']): SocfundChoice | null =>
  c.tariff ? { id: c.tariff as SocfundTariffId, manual: c.manual, reason: c.reason || null } : null;

describe('Тариф Соцфонда по условиям — как в прототипе', () => {
  it.each(fixture.cases)('$name', ({ subject, current, expected }) => {
    const s = subjectOf(subject);
    expect(socfundNeeded(s, dict)).toBe(expected.needed);
    const auto = socfundAuto(s, dict);
    if (!expected.auto) {
      expect(auto).toBeNull();
    } else {
      expect(auto?.tariff ?? null).toBe(expected.auto.t);
      expect(socfundAutoTexts(auto!, dict, t)).toEqual({
        why: expected.auto.why,
        miss: expected.auto.miss,
        warn: expected.auto.warn,
      });
    }
    const st = socfundState(s, choiceOf(current), dict);
    if (!expected.state) {
      expect(st).toBeNull();
      return;
    }
    expect({ bad: st!.bad, none: st!.none, ask: st!.ask }).toEqual({
      bad: expected.state.bad,
      none: expected.state.none,
      ask: expected.state.ask,
    });
    expect(socfundBadWhy(st!, dict, t)).toBe(expected.state.why);
    // Пояснение к STI-161 в «Подборе отчётов» (прототип sfTypeNote).
    const tariff = (id: SocfundTariffId | null | undefined) =>
      dict.tariffs.find((x) => x.id === id) ?? null;
    const note = socfundTypeNote(tariff(st!.choice?.id), tariff(st!.auto.tariff), t, TODAY);
    expect(note.title + note.text).toBe(expected.typeNote);
    // Прототип v82 sfCashWarn: юрлицу с наличной зарплатой — подсказка про ТК КР, на тариф не влияет.
    expect(socfundCashHint(s, dict, t)).toBe(expected.cashHint);
    expect(note.warn).toBe(!st!.choice && !st!.auto.tariff);
  });

  it('подсказка о наличной зарплате без текста в справочнике — текст прототипа (SF_CASH_HINT)', () => {
    const c = fixture.cases.find((x) => x.name === 'зарплата только наличными')!;
    expect(socfundCashHint(subjectOf(c.subject), { ...dict, cashHint: '' }, t)).toBe(
      fixture.cashHintDefault,
    );
  });

  it('п. А-5 (решение заказчика): без основания «Есть наёмные сотрудники», но с действующим STI-161 тариф нужен, как в прототипе', () => {
    expect(SOCFUND_BY_REPORT).toBe(true);
    const c = fixture.cases.find((x) => x.name === 'без основания, но со STI-161')!;
    expect(socfundNeeded(subjectOf(c.subject), dict)).toBe(true);
    expect(c.expected.needed).toBe(true);
  });
});

describe('Сохранение признаков и тарифа — как в прототипе', () => {
  it.each(fixture.saves.map((x, i) => ({ ...x, i, name: fixture.cases[x.case]!.name })))(
    '$i: $name',
    ({ case: k, input, expected }) => {
      const c = fixture.cases[k]!;
      const s = subjectOf(c.subject);
      const choice = choiceOf(c.current);
      // Выбор, которого не трогали, в запрос не приходит.
      const req: SocfundInput = {
        flags: socfundFlagsOf(input.flags),
        reason: input.reason,
        ...(input.touched ? { tariff: (input.tariff as SocfundTariffId | null) ?? null } : {}),
      };
      const draft = { ...s, flags: req.flags };
      expect(socfundManualMismatch(draft, req, dict)).toBe(expected.manBad);
      const out = socfundDecide(s, choice, req, dict);
      expect(out.choice?.id ?? null).toBe(expected.sfT);
      expect(out.choice?.manual ?? false).toBe(expected.sfMan);
      expect(out.choice?.reason ?? '').toBe(expected.sfWhy);
      // Статус СПиНО идёт за тарифом, когда тариф меняется (прототип sfSet).
      const spino = out.changed ? out.choice?.id === 'spino' : s.benefits.includes('ЛЬГ-29');
      expect(spino).toBe(expected.spino);

      // История: признаки (если изменились) и тариф (если сменился или выбран вручную).
      const log: string[] = [];
      if (JSON.stringify(out.flags) !== JSON.stringify(s.flags)) {
        log.push(socfundFlagsHistoryText(out.flags, t));
      }
      if (out.changed) {
        const line = socfundTariffHistoryText(choice, out.choice, dict, t);
        if (line) log.push(line);
      }
      expect(log).toEqual(expected.log);
    },
  );

  it('без изменения выбора и признаков ничего не меняется', () => {
    const c = fixture.cases[0]!;
    const s = subjectOf(c.subject);
    const out = socfundDecide(s, choiceOf(c.current), { flags: s.flags }, dict);
    expect(out.changed).toBe(false);
    expect(out.choice).toEqual(choiceOf(c.current));
  });

  it('ручной выбор вопреки условиям — текст подтверждения с причиной', () => {
    const c = fixture.cases.find((x) => x.name === 'п. 39: резидент ПКИ')!;
    const s = subjectOf(c.subject);
    expect(socfundConfirmText(s, null, { flags: s.flags, tariff: 'spino' }, dict, t)).toBe(
      '«СПиНО» расходится с условиями: Статус «Резидент ПКИ». Сохранить ручной выбор? В истории контрагента запишется, кто и почему его поставил.',
    );
    const none = fixture.cases.find((x) => x.name === 'нет подтверждения ГНС и реестра')!;
    const n = subjectOf(none.subject);
    expect(socfundConfirmText(n, null, { flags: n.flags, tariff: 'spino' }, dict, t)).toBe(
      '«СПиНО» расходится с условиями: не указано: реестр работников, подтверждение ГНС. Сохранить ручной выбор? В истории контрагента запишется, кто и почему его поставил.',
    );
  });
});

describe('Названия, ставки и предельная база тарифа', () => {
  it.each(fixture.titles)('$id', ({ id, title, short, rates, cap }) => {
    const x = dict.tariffs.find((y) => y.id === id)!;
    expect(socfundTitle(x, dict)).toBe(title);
    expect(socfundShort(x)).toBe(short);
    expect(socfundRatesText(x, t)).toBe(rates);
    expect(socfundCapText(x, t, { date: TODAY })).toBe(cap);
    // Подсказка карточки отчёта (прототип v213 report-card.js): только у тарифа с предельной базой.
    expect(socfundCapHint(x, t, TODAY)).toBe(
      cap
        ? `Взносы не начисляются на часть зарплаты выше предельной базы (${cap}) — предел периода отчёта`
        : '',
    );
  });
});

describe('Предельная база по датам (доработки 20.12.2026, налоги, Д1 п. 2; прототип v213 sfCapAt, sfCapTxt)', () => {
  const spino = dict.tariffs.find((x) => x.id === 'spino')!;
  // Строки нарочно не по порядку: прототип сортирует по дате начала (sfCaps).
  const x = {
    ...spino,
    caps: [
      { since: '01.01.2027', base: '849 860 сом', amount: '104 107,85 сом', note: 'с 2027 года' },
      { since: '01.01.2026', base: '720 940 сом', amount: '88 315,15 сом' },
    ],
  };

  it('предел — последняя строка, чья дата наступила; месяц «ГГГГ-ММ» — его первое число', () => {
    expect(socfundCapAt(x, '2026-12')?.base).toBe('720 940 сом');
    expect(socfundCapAt(x, '2026-12-31')?.base).toBe('720 940 сом');
    expect(socfundCapAt(x, '2027-01')?.base).toBe('849 860 сом');
    expect(socfundCapAt(x, '2027-01-01')?.base).toBe('849 860 сом');
    expect(socfundCapSom(socfundCapAt(x, '2027-03'))).toBe(849860);
  });

  it('раньше первой строки предела нет — его ввели с 01.01.2026', () => {
    expect(socfundCapAt(x, '2025-12')).toBeNull();
    expect(socfundCapText(x, t, { date: '2025-12-01' })).toBe('');
    expect(socfundCapHint(x, t, '2025-12-01')).toBe('');
    expect(socfundCapSom(null)).toBe(0);
  });

  it('«Подбор отчётов»: сегодня и следующая строка, пока её дата не наступила', () => {
    expect(socfundCapText(x, t, { date: '2026-12-20', next: true })).toBe(
      'база не выше 720 940 сом в месяц на работника, взносы не больше 88 315,15 сом в месяц на работника, с 01.01.2026; с 01.01.2027 — 849 860 сом',
    );
    expect(socfundCapText(x, t, { date: '2027-01-05', next: true })).toBe(
      'база не выше 849 860 сом в месяц на работника, взносы не больше 104 107,85 сом в месяц на работника, с 01.01.2027',
    );
    expect(socfundCapNext(x, '2026-12-20')?.since).toBe('01.01.2027');
    expect(socfundCapNext(x, '2027-01-01')).toBeNull();
    expect(socfundTypeNote(x, null, t, '2026-12-20').text).toContain(
      '; с 01.01.2027 — 849 860 сом',
    );
  });

  it('карточка отчёта — предел периода отчёта, без следующей строки', () => {
    expect(socfundCapHint(x, t, '2027-01-01')).toBe(
      'Взносы не начисляются на часть зарплаты выше предельной базы (база не выше 849 860 сом в месяц на работника, взносы не больше 104 107,85 сом в месяц на работника, с 01.01.2027) — предел периода отчёта',
    );
  });

  it('тариф без предела и без тарифа — пусто', () => {
    expect(socfundCaps(null)).toEqual([]);
    expect(socfundCapAt({ caps: [] }, '2026-12')).toBeNull();
  });
});

describe('Плательщик без пояснения в скобках (прототип sfRatesTxt, `/\\s*\\(.*\\)$/`)', () => {
  // Эталон — само выражение прототипа: правка без регулярного выражения обязана давать тот же ответ.
  const proto = (payer: string) => payer.replace(/\s*\(.*\)$/, '');

  it.each([
    'Работодатель (за работника)',
    'Работодатель',
    'ИП (сам) за себя',
    '(x)',
    'Работник  \t(из зарплаты)',
    'А (б) (в)',
    'А (б\nв)',
    'А (б\nв (г)',
    'А\n(б)',
    'А (б',
    'А б)',
    '',
  ])('%j', (payer) => {
    expect(socfundPayerName(payer)).toBe(proto(payer));
  });

  it('длинная строка пробелов разбирается сразу (CodeQL: выражение работало квадратично)', () => {
    const payer = `А${' '.repeat(200_000)}б`;
    expect(socfundPayerName(payer)).toBe(payer);
  });
});

describe('Подсказка о пене — как в прототипе', () => {
  it.each(fixture.penalties.map((x, i) => ({ ...x, i })))('$i', ({ report, expected }) => {
    const p = fixture.dict.penalties.find((x) => x.type === report.reportTypeCode) ?? null;
    expect(penaltyText(report, p, fixture.today, t)).toEqual(expected);
  });
});
