import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../l10n/texts';
import fixture from './__fixtures__/report-rules.json';
import { dueRuleText, payRuleText, paysText, type PayRule } from './report-types';

// Эталон — прототип (scripts/oracle-report-rules.mjs): все виды отчётов refDB.json и придуманные правила.
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);
const types = fixture.types as {
  code: string;
  rule: PayRule;
  authority: string;
  payments: { name: string; authority: string }[];
  expected: { due: string; pay: string; pays: string };
}[];

describe('Сроки вида отчёта словами — как в прототипе', () => {
  it.each(types.map((x) => [x.code, x] as const))('%s', (_code, x) => {
    expect(dueRuleText(x.rule, t)).toBe(x.expected.due);
    expect(payRuleText(x.rule, t)).toBe(x.expected.pay);
    expect(paysText(x.payments, x.authority)).toBe(x.expected.pays);
  });

  it('эталон проходит все виды отчётов каталога и все ветки правила', () => {
    expect(types.filter((x) => !x.code.startsWith('case-'))).toHaveLength(151);
    expect(new Set(types.map((x) => x.expected.due)).size).toBeGreaterThan(60);
  });
});

describe('«Что уплачивается»', () => {
  it('орган в скобках — когда платежей несколько или получатель другой', () => {
    expect(paysText([{ name: 'НДС', authority: 'ГНС' }], 'ГНС')).toBe('НДС');
    expect(paysText([{ name: 'Взносы', authority: 'Соцфонд' }], 'ГНС')).toBe('Взносы (Соцфонд)');
    expect(
      paysText(
        [
          { name: 'Налог', authority: 'ГНС' },
          { name: 'Взносы', authority: 'Соцфонд' },
        ],
        'ГНС',
      ),
    ).toBe('Налог (ГНС); Взносы (Соцфонд)');
    expect(paysText([], 'ГНС')).toBe('');
  });
});

describe('срок до начала периода словами, месяц −1 (доработки 20.12.2026, налоги, Д2)', () => {
  const rule = (x: Partial<PayRule>): PayRule => ({
    period: 'M',
    dueDay: 31,
    dueAfter: -1,
    dueMonth: null,
    dueFrom: 'start',
    oneOff: false,
    act: 'sub',
    payDay: null,
    payAfter: null,
    payMonth: null,
    paySchedule: null,
    ...x,
  });

  it('31 — «до начала …» с периодом; другое число — «до N-го числа месяца перед периодом» (прототип v213)', () => {
    expect(dueRuleText(rule({}), t)).toBe(
      'до начала месяца, за который платится (последний день предыдущего месяца)',
    );
    expect(dueRuleText(rule({ period: 'Q' }), t)).toBe(
      'до начала квартала (последний день предыдущего месяца)',
    );
    expect(dueRuleText(rule({ period: 'H' }), t)).toBe(
      'до начала полугодия (последний день предыдущего месяца)',
    );
    expect(dueRuleText(rule({ period: 'Y' }), t)).toBe(
      'до начала года (последний день предыдущего месяца)',
    );
    expect(dueRuleText(rule({ dueDay: 25 }), t)).toBe('до 25-го числа месяца перед периодом');
  });

  it('у вида «Уплата» — «оплата до …»; срок оплаты своим правилом — без «оплата»', () => {
    expect(dueRuleText(rule({ act: 'pay' }), t)).toBe(
      'оплата до начала месяца, за который платится (последний день предыдущего месяца)',
    );
    expect(payRuleText(rule({ act: 'both', dueAfter: 0, payDay: 20, payAfter: -1 }), t)).toBe(
      'до 20-го числа месяца перед периодом',
    );
  });

  it('месяц −1 у «от конца периода» не бывает: текст — обычный (запись такого правила не пропускает)', () => {
    expect(dueRuleText(rule({ dueFrom: 'end', dueAfter: 0, dueDay: 20 }), t)).not.toContain(
      'перед периодом',
    );
  });
});
