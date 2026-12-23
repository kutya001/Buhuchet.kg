import { describe, expect, it } from 'vitest';
import refDB from '../../../../spec/data/refDB.json';
import orders from './__fixtures__/calendar-orders.json';
import fixture from './__fixtures__/calendar-year.json';
import { calendarKindOf, calendarYear, isCancelledHoliday, type CalendarEntry } from './calendar';
import {
  applyCalendarFile,
  calendarFileChanges,
  parseCalendarFile,
  type CalendarFile,
} from './calendar-file';
import {
  calendarCount,
  calendarEditKindOf,
  calendarEntryChanges,
  calendarLiveSource,
  calendarMonths,
  calendarPut,
  calendarPutProblems,
  calendarRangeDays,
  calendarSpecialDays,
  calendarSum,
  calendarView,
  calendarYearDays,
  isoWeekNumber,
  type CalendarEditKind,
  type CalendarMark,
  type CalendarNorm,
  type CalendarState,
  type CalendarYearInfo,
} from './calendar-year';

/*
 * Эталон — прототип v215 (scripts/oracle-calendar-year.mjs): refDB.json и тексты приказов Министерства
 * труда на 2026 и 2027 годы.
 */

interface ProtoYear {
  y: number;
  no?: string;
  date?: string;
  rep?: string;
  file?: string;
  note?: string;
  marks: Record<string, CalendarMark>;
  norm?: CalendarNorm | null;
  avg?: CalendarYearInfo['averages'];
  own?: number;
}
interface ProtoState {
  h: Record<string, string>;
  w: string[];
  y: ProtoYear[];
}

const byDay = (a: CalendarEntry, b: CalendarEntry) => (a.day < b.day ? -1 : 1);

function stateOf({ h, w, y }: ProtoState): CalendarState {
  return {
    entries: [
      ...Object.entries(h).map(([day, name]) => ({ day, kind: calendarKindOf(name, false), name })),
      ...w.map((day) => ({ day, kind: 'workday' as const, name: '' })),
    ].sort(byDay),
    years: y
      .map((x) => ({
        year: x.y,
        orderNo: x.no ?? '',
        orderDate: x.date || null,
        replaces: x.rep ?? '',
        fileName: x.file ?? '',
        note: x.note ?? '',
        marks: x.marks,
        norm: x.norm ?? null,
        averages: x.avg ?? null,
        loaded: !x.own,
      }))
      .sort((a, b) => a.year - b.year),
  };
}

const ref = refDB as unknown as {
  holidays: Record<string, string>;
  workingSaturdays: string[];
  calYears: ProtoYear[];
};
const start = stateOf({ h: ref.holidays, w: ref.workingSaturdays, y: ref.calYears });
const view = calendarView(start);
const orderText = (year: number) => orders[String(year) as keyof typeof orders];
const parsed = (year: number): CalendarFile => {
  const result = parseCalendarFile(orderText(year));
  if (!result.ok) throw new Error(result.error.code);
  return result.file;
};

describe('год по дням и норма — как в прототипе', () => {
  it.each(fixture.years)('$year: вид каждого дня, норма и особые дни', (y) => {
    expect(calendarYearDays(y.year).map(view.kind).join(' ')).toBe(y.kinds);
    expect(calendarMonths(view, y.year, true)).toEqual(y.order);
    expect(calendarMonths(view, y.year, false)).toEqual(y.live);
    const special = calendarSpecialDays(view, y.year);
    expect(special.map((x) => [x.date, x.kind])).toEqual(y.special.map(([d, k]) => [d, k]));
    special.forEach((x, i) => x.name && expect(x.name).toBe(y.special[i]![2]));
  });

  it('итоги года — из приказов: 249 дней и 1 992 часа, 248 дней и 1 978 часов', () => {
    const y26 = calendarSum(calendarMonths(view, 2026, true));
    const y27 = calendarSum(calendarMonths(view, 2027, true));
    expect([y26.d5, y26.h40, y27.d5, y27.h40]).toEqual([249, 1992, 248, 1978]);
  });

  it('дни между датами: праздник, сокращённый день и выходные', () => {
    // 30.04.2026 сокращённый, 1–9 мая праздники, 10.05 воскресенье.
    const r = calendarCount(calendarRangeDays('2026-04-30', 12), calendarLiveSource(view, false));
    expect(r).toMatchObject({ cal: 12, d5: 2, h: 9, w5: 1, h40: 15, sh: 1 });
  });

  it('неделя года — по ISO', () => {
    expect(
      ['2026-01-01', '2026-12-31', '2027-01-01', '2027-01-04', '2024-12-30'].map(isoWeekNumber),
    ).toEqual([1, 53, 53, 1, 1]);
  });
});

describe('«Изменить день календаря»', () => {
  it.each(fixture.puts)('$d → $k — записи и отметки как в прототипе', (x) => {
    const after = calendarPut(start, x.d, x.k as CalendarEditKind, x.n);
    expect(after).toEqual(stateOf(x as unknown as ProtoState));
  });

  it('праздник «каждый год» отменяется только на эту дату', () => {
    const after = calendarPut(start, '2027-03-08', 'std', '');
    expect(calendarView(after).kind('2027-03-08')).toBe('std');
    expect(calendarView(after).kind('2026-03-08')).toBe('hol');
    expect(after.entries.filter(isCancelledHoliday).map((e) => e.day)).toEqual(['2027-03-08']);
    // В списке дней года отменённого праздника нет, а возврат праздника убирает запись об отмене.
    expect(calendarYear(after.entries, 2027).some((d) => d.date === '2027-03-08')).toBe(false);
    const name = 'Международный женский день';
    expect(calendarPut(after, '2027-03-08', 'hol', name)).toEqual(start);
  });

  it('что записать в базу: добавленные, изменённые и удалённые дни', () => {
    const after = calendarPut(
      calendarPut(start, '2027-03-10', 'hol', 'Орозо айт'),
      '2027-01-27',
      'std',
      '',
    );
    const next = calendarPut(after, '2027-10-09', 'work', '');
    const changes = calendarEntryChanges(start, next);
    expect(changes.changed.map((e) => [e.day, e.name])).toEqual([['2027-03-10', 'Орозо айт']]);
    expect(changes.removed.map((e) => e.day)).toEqual(['2027-01-27']);
    expect(changes.added).toEqual([{ day: '2027-10-09', kind: 'workday', name: '' }]);
  });

  it('проверки: год, суббота, название', () => {
    const check = (date: string, kind: CalendarEditKind, name = '') =>
      calendarPutProblems({ date, kind, name }, [2026, 2027]);
    expect(check('2028-01-10', 'std')).toEqual(['date_year']);
    expect(check('2027-02-30', 'std')).toEqual(['date_year']);
    expect(check('2027-03-01', 'work')).toEqual(['not_saturday']);
    expect(check('2027-03-01', 'hol', ' ')).toEqual(['name_required']);
    expect(check('2027-03-06', 'work')).toEqual([]);
  });

  it('у выходного по дню недели окно открывается по отметке', () => {
    expect(calendarEditKindOf(view, '2026-03-07')).toBe('short');
    expect(calendarEditKindOf(view, '2026-11-07')).toBe('sth');
    expect(calendarEditKindOf(view, '2026-11-14')).toBe('std');
  });
});

describe('«Загрузить файл года»', () => {
  it.each(fixture.orders)(
    'приказ на $year год разбирается как в прототипе',
    ({ year, parsed: p }) => {
      const file = parsed(year);
      const proto = p as unknown as {
        no?: string;
        date?: string;
        rep?: string;
        avg: unknown;
        norm: unknown;
        note?: string;
        warn: string[];
        state: Record<string, string>;
        hol: Record<string, string>;
        short: Record<string, string>;
        off: Record<string, string>;
        calc: unknown;
      };
      expect(file).toMatchObject({
        year,
        orderNo: proto.no ?? '',
        orderDate: proto.date ?? null,
        replaces: proto.rep ?? '',
        averages: proto.avg,
        norm: proto.norm,
        note: proto.note ?? '',
        state: proto.state,
        holidays: proto.hol,
        decided: proto.off,
        counted: proto.calc,
      });
      expect([...file.short].sort()).toEqual(Object.keys(proto.short).sort());
      expect(file.warnings).toHaveLength(proto.warn.length);
    },
  );

  it.each(fixture.orders)('$year: отличия от календаря и запись года — как в прототипе', (o) => {
    let state = calendarPut(start, `${o.year}-06-10`, 'off', 'Выходной вручную');
    state = calendarPut(state, `${o.year}-05-01`, 'std', '');
    state = calendarPut(state, o.year === 2026 ? '2026-10-10' : '2027-10-09', 'work', '');
    const file = parsed(o.year);
    expect(calendarFileChanges(state, file)).toEqual(
      o.diff.map((x) => ({
        date: x.d,
        from: x.from,
        to: x.to,
        // У рабочей субботы имени в записи нет — подпись вида показывает экран.
        name: x.from === 'work' ? '' : x.n,
        soft: 'soft' in x,
      })),
    );
    expect(applyCalendarFile(state, file, 'приказ.pdf')).toEqual(
      stateOf(o.after as unknown as ProtoState),
    );
  });

  it('повторная загрузка того же файла ничего не меняет', () => {
    const file = parsed(2027);
    const once = applyCalendarFile(start, file, 'a.pdf');
    expect(calendarFileChanges(once, file)).toEqual([]);
    expect(applyCalendarFile(once, file, 'a.pdf')).toEqual(once);
  });

  it('праздник «каждый год», которого нет в приказе, в этом году — рабочий день', () => {
    const file = parsed(2027);
    const { '2027-08-31': _gone, ...holidays } = file.holidays;
    const after = calendarView(applyCalendarFile(start, { ...file, holidays }, ''));
    expect([after.kind('2027-08-31'), after.kind('2026-08-31')]).toEqual(['sth', 'hol']);
    // Орозо айт в приказ не входит и остаётся.
    expect(after.kind('2027-03-10')).toBe('hol');
  });

  it('не тот файл: скан, другой документ, нет праздников', () => {
    const error = (text: string) => {
      const r = parseCalendarFile(text);
      return r.ok ? null : r.error;
    };
    expect(error(' ')).toEqual({ code: 'scan' });
    expect(error('Договор аренды. '.repeat(40))).toEqual({ code: 'not_calendar' });
    expect(error('Производственный календарь на 2027 год')).toEqual({
      code: 'no_holidays',
      year: 2027,
    });
  });

  it('длинный ряд цифр и чисел через запятую не подвешивает разбор и не меняет его', () => {
    const noise = `${'1'.repeat(5000)}
${'1,'.repeat(40_000)}
${'11-'.repeat(20_000)}`;
    const result = parseCalendarFile(`${orderText(2027)}
${noise}`);
    expect(result).toEqual(parseCalendarFile(orderText(2027)));
  });

  it('предупреждения: нет сокращённых дней и нормы, слова о переносе, расхождение дней', () => {
    const text = orderText(2027);
    const codes = (raw: string) => {
      const r = parseCalendarFile(raw);
      return r.ok ? r.file.warnings.map((w) => w.code) : [];
    };
    expect(
      codes(
        text.replace(
          /Предпраздничные[\s\S]*?8 ноября\./,
          'Предпраздничные сокращённые дни: нет. Приложение',
        ),
      ),
    ).toContain('no_short');
    expect(codes(`${text}\nВыходной день 8 марта переносится на 9 марта.`)).toContain('transfers');
    expect(codes(text.replace(/Норма рабочего времени (на|в) 2027/g, 'Таблица'))).toContain(
      'no_norm',
    );
    const less = parseCalendarFile(text.replace(/31\s+августа\s+[–-]\s+День/g, 'День'));
    expect(less.ok && less.file.warnings).toContainEqual({
      code: 'days_mismatch',
      months: [{ month: 8, list: 22, table: 21 }],
    });
  });
});
