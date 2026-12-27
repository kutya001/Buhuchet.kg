import { describe, expect, it } from 'vitest';
import { productionCalendar } from '../platform-dicts/calendar';
import {
  dueBenefitsAt,
  firstPeriodFrom,
  infoAt,
  infoJournal,
  insidePeriod,
  planReminderFrom,
  sinceMode,
  sinceProblem,
  type ContractorInfo,
  type ContractorInfoValues,
  type InfoRow,
} from './info-changes';

const NOW: ContractorInfo = {
  regimeCode: 'Б',
  regime2Code: null,
  formCode: 'ФС-01',
  taxOfficeCode: null,
  bizSize: 'small',
  benefits: [],
};
const row = (
  id: number,
  month: string,
  fields: ContractorInfoValues,
  by: string | null = 'x',
): InfoRow => ({
  id,
  month: `${month}-01`,
  fields,
  by,
  at: new Date('2026-10-18T06:00:00Z'),
});

describe('«Действует с»: месяц, период и журнал сведений', () => {
  it('сейчас, с будущего, с прошлого; не раньше начала обслуживания и не дальше двух лет', () => {
    expect(sinceMode(null, '2026-10')).toBe('now');
    expect(sinceMode('2026-10', '2026-10')).toBe('now');
    expect(sinceMode('2026-11', '2026-10')).toBe('plan');
    expect(sinceMode('2026-09', '2026-10')).toBe('past');
    expect(sinceProblem('2026-02', '2026-10', '2026-03-15')).toBe('before_start');
    expect(sinceProblem('2026-03', '2026-10', '2026-03-15')).toBeNull();
    expect(sinceProblem('2028-10', '2026-10', '2026-03-15')).toBeNull();
    expect(sinceProblem('2028-11', '2026-10', '2026-03-15')).toBe('too_far');
    // Обслуживание начнётся позже: «сейчас» можно, другой месяц до начала — нет.
    expect(sinceProblem('2026-10', '2026-10', '2027-01-01')).toBeNull();
  });

  it('перемена внутри квартала и года: отчёт периода остаётся прежним, новый вид — со следующего', () => {
    expect(insidePeriod('M', '2026-11')).toBeNull();
    expect(insidePeriod('Q', '2026-10')).toBeNull();
    expect(insidePeriod('Q', '2026-11')).toEqual({ period: 'Q', start: '2026-10-01' });
    expect(insidePeriod('Y', '2027-01')).toBeNull();
    expect(insidePeriod('Y', '2026-02')).toEqual({ period: 'Y', start: '2026-01-01' });
    expect(firstPeriodFrom('M', '2026-11')).toBe('2026-11-01');
    expect(firstPeriodFrom('Q', '2026-10')).toBe('2026-10-01');
    expect(firstPeriodFrom('Q', '2026-11')).toBe('2027-01-01');
    expect(firstPeriodFrom('Y', '2026-02')).toBe('2027-01-01');
  });

  it('сведения месяца: первая запись — и до неё, поздняя запись с раннего месяца отменяет следующие', () => {
    const rows = [
      row(1, '2026-01', { regimeCode: 'А' }),
      row(2, '2026-10', { regimeCode: 'В' }),
      row(3, '2026-08', { regimeCode: 'Б' }),
    ];
    const at = (m: string) => infoAt(rows, NOW, m).regimeCode;
    expect(['2025-12', '2026-07', '2026-08', '2026-10', '2026-12'].map(at)).toEqual([
      'А',
      'А',
      'Б',
      'Б',
      'Б',
    ]);
    // Чего в журнале нет — как сейчас.
    expect(infoAt(rows, NOW, '2026-07').formCode).toBe('ФС-01');
    expect(infoJournal(rows)).toEqual([
      expect.objectContaining({
        month: '2026-08',
        kind: 'regime',
        was: expect.objectContaining({ regimeCode: 'А' }),
        now: expect.objectContaining({ regimeCode: 'Б' }),
      }),
    ]);
  });

  it('льготы для срока: перемена «сейчас» касается всех отчётов, с месяца — только отчётов с него', () => {
    const [none, one] = [[], [{ code: 'ЛЬГ-01', from: null, to: null }]];
    expect(
      dueBenefitsAt([row(1, '2026-01', { benefits: none }), row(2, '2026-10', { benefits: one })]),
    ).toBeNull();
    const dated = dueBenefitsAt([
      row(1, '2026-01', { benefits: none }),
      row(2, '2026-08', { benefits: one }),
    ])!;
    expect(dated('2026-07', one)).toEqual(none);
    expect(dated('2026-08', one)).toEqual(one);
  });
});

describe('Напоминание о перемене', () => {
  it('за три рабочих дня: выходные и праздники не считаются', () => {
    // 01.02.2027 — понедельник: рабочие дни до него — пт, чт, ср; в праздник 28-го — на день раньше.
    expect(planReminderFrom(productionCalendar([]), '2027-02')).toBe('2027-01-27');
    const holiday = productionCalendar([{ day: '2027-01-28', kind: 'holiday', name: 'Праздник' }]);
    expect(planReminderFrom(holiday, '2027-02')).toBe('2027-01-26');
  });
});
