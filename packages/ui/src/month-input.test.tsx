import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  clampMonth,
  monthFromSelect,
  monthFromYear,
  MonthInput,
  monthOutside,
  MonthSelects,
  monthValue,
  monthYears,
  parseMonth,
} from './month-input';

// Поле месяца (аудит 06.12, Н-31): обычное поле браузера или «Месяц» и «Год» списками.

describe('поле месяца — правила', () => {
  it('разбор и сборка значения', () => {
    expect(parseMonth('2026-05')).toEqual([2026, 5]);
    expect(parseMonth('2026-13')).toBeNull();
    expect(parseMonth('')).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
    expect(monthValue(2026, 5)).toBe('2026-05');
    expect(monthValue(2026, 12)).toBe('2026-12');
  });

  it('годы: от min до max, без границ — 10 назад и 5 вперёд, выбранный год всегда в списке', () => {
    expect(monthYears('', '2025-03', '2027-01', 2026)).toEqual([2025, 2026, 2027]);
    expect(monthYears('2026-05', undefined, undefined, 2000)).toHaveLength(16);
    expect(monthYears('2026-05', undefined, undefined, 2000)[0]).toBe(2016);
    expect(monthYears('2030-01', '2025-01', '2027-12', 2026)).toEqual([
      2025, 2026, 2027, 2028, 2029, 2030,
    ]);
  });

  it('месяцы вне границ недоступны, выбранный за границей подтягивается к ней', () => {
    expect(monthOutside(2026, 2, '2026-03', undefined)).toBe(true);
    expect(monthOutside(2026, 3, '2026-03', undefined)).toBe(false);
    expect(monthOutside(2026, 12, undefined, '2026-11')).toBe(true);
    expect(clampMonth('2026-02', '2026-03', undefined)).toBe('2026-03');
    expect(clampMonth('2027-02', undefined, '2026-11')).toBe('2026-11');
    expect(clampMonth('2026-05', '2026-03', '2026-11')).toBe('2026-05');
  });

  it('выбор в списках: «—» — пусто, месяц подтягивается к границе, год без месяца ждёт месяца', () => {
    expect(monthFromSelect(2026, '', undefined, undefined)).toBe('');
    expect(monthFromSelect(2026, '5', undefined, undefined)).toBe('2026-05');
    expect(monthFromSelect(2026, '2', '2026-03', undefined)).toBe('2026-03');
    expect(monthFromSelect(2026, '13', undefined, undefined)).toBe('');
    expect(monthFromYear(2027, '2026-05', undefined, undefined)).toBe('2027-05');
    expect(monthFromYear(2027, '2026-12', undefined, '2027-06')).toBe('2027-06');
    expect(monthFromYear(2027, '', undefined, undefined)).toBeNull();
  });
});

describe('поле месяца — разметка', () => {
  it('сервер рисует обычное поле месяца с границами и атрибутами', () => {
    const html = renderToStaticMarkup(
      <MonthInput
        id="m"
        value="2026-05"
        min="2026-01"
        max="2026-12"
        className="inp"
        data-x=""
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('type="month"');
    expect(html).toContain('value="2026-05"');
    expect(html).toContain('min="2026-01"');
    expect(html).toContain('max="2026-12"');
    expect(html).toContain('id="m"');
    expect(html).toContain('data-x=""');
  });
});

describe('поле месяца — запасные списки (Firefox и Safari на ПК)', () => {
  const labels = {
    months: [
      'Январь',
      'Февраль',
      'Март',
      'Апрель',
      'Май',
      'Июнь',
      'Июль',
      'Август',
      'Сентябрь',
      'Октябрь',
      'Ноябрь',
      'Декабрь',
    ],
    month: 'Месяц',
    year: 'Год',
  };
  const options = (html: string, label: string) => {
    const select = new RegExp(`<select[^>]*aria-label="${label}"[^>]*>(.*?)</select>`).exec(html);
    return [...(select?.[1] ?? '').matchAll(/<option([^>]*)>([^<]*)<\/option>/g)].map((m) => ({
      text: m[2],
      off: m[1]!.includes('disabled'),
      on: m[1]!.includes('selected'),
    }));
  };

  it('два списка с подписями, выбранные месяц и год, месяцы за границами недоступны', () => {
    const html = renderToStaticMarkup(
      <MonthSelects
        labels={labels}
        id="m"
        data-x=""
        className="inp"
        value="2026-05"
        min="2026-03"
        max="2027-02"
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('data-month-input=""');
    expect(html).not.toContain('type="month"');
    expect(html).toContain('id="m"');
    expect(html).toContain('data-x=""');
    const months = options(html, 'Месяц');
    expect(months[0]).toMatchObject({ text: '—', off: false });
    expect(months.find((m) => m.on)?.text).toBe('Май');
    expect(months.filter((m) => m.off).map((m) => m.text)).toEqual(['Январь', 'Февраль']);
    const years = options(html, 'Год');
    expect(years.map((y) => y.text)).toEqual(['2026', '2027']);
    expect(years.find((y) => y.on)?.text).toBe('2026');
  });

  it('обязательное поле с месяцем — без «—»; пустое — «—» выбран, год — первый допустимый', () => {
    const required = renderToStaticMarkup(
      <MonthSelects labels={labels} required value="2026-05" onChange={() => undefined} />,
    );
    expect(options(required, 'Месяц')[0]?.text).toBe('Январь');
    const empty = renderToStaticMarkup(
      <MonthSelects labels={labels} value="" min="2030-04" onChange={() => undefined} />,
    );
    expect(options(empty, 'Месяц')[0]).toMatchObject({ text: '—', on: true });
    expect(options(empty, 'Год').find((y) => y.on)?.text).toBe('2030');
  });
});
