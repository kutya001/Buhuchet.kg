import { describe, expect, it } from 'vitest';
import {
  substitutionHistory,
  substitutionOpen,
  substitutionProblem,
  substitutionProblemText,
  substitutionStage,
  type SubstitutionFacts,
} from './substitution';

/* Доработки 26.12.2026, П4: кто кого и когда может замещать (прототип modules/deputy.js, depErr, depStTxt). */
const A = { id: 'a', shortName: 'Асанов А.' };
const B = { id: 'b', shortName: 'Бакиров Б.' };
const C = { id: 'c', shortName: 'Ким В.' };
const TODAY = '2026-11-10';
const row = (absent: typeof A, substitute: typeof A, from: string, to: string, p = {}) =>
  ({ absent, substitute, from, to, status: 'active', ...p }) as SubstitutionFacts;
const check = (o: {
  absent?: typeof A;
  substitute?: typeof A & { active?: boolean };
  from?: string;
  to?: string;
  others?: SubstitutionFacts[];
}) => {
  const p = substitutionProblem(
    {
      absent: o.absent ?? A,
      substitute: { active: true, ...(o.substitute ?? B) },
      from: o.from ?? TODAY,
      to: o.to ?? '2026-11-24',
    },
    o.others ?? [],
    TODAY,
  );
  return p && substitutionProblemText(p);
};

describe('замещение на время отпуска (П4)', () => {
  it('даты: последний день не раньше первого и ещё не прошёл; начать можно и задним числом', () => {
    expect(check({ from: '2026-11-24', to: '2026-11-20' })).toBe('Раньше начала');
    expect(check({ from: '2026-11-01', to: '2026-11-09' })).toBe('Этот день уже прошёл');
    expect(check({ from: '2026-11-01', to: TODAY })).toBeNull();
  });

  it('заместитель — другой действующий сотрудник', () => {
    expect(check({ substitute: A })).toBe('Заместитель — другой сотрудник');
    expect(check({ substitute: { ...B, active: false } })).toBe('Сотрудник заблокирован');
  });

  it('у одного человека на одну дату один заместитель, цепочек нет', () => {
    const taken = row(A, C, '2026-11-24', '2026-11-30');
    expect(check({ others: [taken] })).toBe(
      'На эти дни уже назначен Ким В.: 24.11.2026 – 30.11.2026',
    );
    expect(check({ others: [{ ...taken, status: 'proposed' }] })).toMatch(
      /^На эти дни уже предложен/,
    );
    expect(check({ to: '2026-11-23', others: [taken] })).toBeNull();
    expect(check({ others: [{ ...taken, status: 'ended' }] })).toBeNull();
    expect(check({ others: [row(B, C, '2026-11-15', '2026-11-16')] })).toBe(
      'Бакиров Б. сам отсутствует в эти дни: 15.11.2026 – 16.11.2026',
    );
    expect(check({ others: [row(C, A, '2026-11-15', '2026-11-16')] })).toBe(
      'Асанов А. в эти дни замещает Ким В.: сначала завершите то замещение',
    );
  });

  it('один сотрудник может замещать нескольких', () => {
    expect(check({ others: [row(C, B, '2026-11-10', '2026-11-30')] })).toBeNull();
  });

  it('метка: ждёт, начнётся, сейчас, завершён, отклонён — последний день ещё идёт', () => {
    const x = row(A, B, '2026-11-12', '2026-11-14');
    expect(substitutionStage(x, '2026-11-11')).toBe('soon');
    expect(substitutionStage(x, '2026-11-14')).toBe('now');
    expect(substitutionStage(x, '2026-11-15')).toBe('ended');
    expect(substitutionStage({ ...x, status: 'proposed' }, '2026-11-14')).toBe('waiting');
    expect(substitutionStage({ ...x, status: 'proposed' }, '2026-11-15')).toBe('declined');
    expect(substitutionStage({ ...x, status: 'declined' }, '2026-11-11')).toBe('declined');
    expect(substitutionOpen(x, '2026-11-14')).toBe(true);
    expect(substitutionOpen(x, '2026-11-15')).toBe(false);
  });

  it('строка истории — как в прототипе', () => {
    const x = row(A, B, '2026-11-12', '2026-11-14');
    expect(substitutionHistory('assigned', x, 'отпуск')).toBe(
      'Назначен заместитель: Бакиров Б. вместо Асанов А., 12.11.2026 – 14.11.2026 (отпуск)',
    );
    expect(substitutionHistory('declined', x, 'он в отпуске')).toBe(
      'Замещение отклонено: Бакиров Б. вместо Асанов А., 12.11.2026 – 14.11.2026. Причина: он в отпуске',
    );
  });
});
