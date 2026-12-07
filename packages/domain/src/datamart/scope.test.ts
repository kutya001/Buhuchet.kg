import { describe, expect, it } from 'vitest';
import type { AccessSubject } from '../roles/access';
import type { PermissionId, Scope, ScopeGroupId } from '../roles/permissions';
import {
  DM_ALSO_SCOPED,
  dmContractorColumn,
  dmCountQuery,
  dmOwnScope,
  dmScopeQuery,
} from './scope';

// Область «Свои контрагенты» в «Выводе» — прототип v155 `dmRun` (блок 2, пункт 6; этап 2, П4).

const subject = (
  permissions: PermissionId[],
  scopes: Partial<Record<ScopeGroupId, Scope>> = {},
  isOwner = false,
): AccessSubject => ({ employeeId: 'e1', isOwner, permissions: new Set(permissions), scopes });

const A = '0b4a3c52-8d0e-4c2f-9a51-1f2e3d4c5b6a';
const B = 'F1E2D3C4-B5A6-4978-8695-A4B3C2D1E0F9';

describe('dmContractorColumn', () => {
  it('первый столбец с отметкой «Контрагент» или вида cp; иначе null', () => {
    expect(
      dmContractorColumn([
        { code: 'name', type: 'text', contractor: false },
        { code: 'contractor_id', type: 'cp', contractor: true },
      ]),
    ).toBe('contractor_id');
    expect(dmContractorColumn([{ code: 'cp', type: 'cp' }])).toBe('cp');
    expect(dmContractorColumn([{ code: 'who', type: 'text', contractor: true }])).toBe('who');
    expect(dmContractorColumn([{ code: 'n', type: 'num', contractor: false }])).toBeNull();
    expect(dmContractorColumn([{ type: 'cp' }, null, 'x'])).toBeNull();
    expect(dmContractorColumn(null)).toBeNull();
  });
});

describe('dmOwnScope', () => {
  it('нужен отбор, только когда в группе прав модуля шаблона — «Свои»', () => {
    const own = subject(['cpView', 'repView'], { cps: 'own', reports: 'all' });
    const cp = [{ code: 'contractor_id', type: 'cp' }];
    expect(dmOwnScope('cps', own, cp)).toBe(true);
    expect(dmOwnScope('reports', own, cp)).toBe(false);
    // Без области в роли — «Свои» (как у списков).
    expect(dmOwnScope('fin', own, cp)).toBe(true);
    // Шаблон Админки — без отбора.
    expect(dmOwnScope(null, own, cp)).toBe(false);
    // Владелец и «Видеть всех контрагентов» — без отбора.
    expect(dmOwnScope('cps', subject([], {}, true), cp)).toBe(false);
    expect(dmOwnScope('cps', subject(['cpView', 'viewAll'], { cps: 'own' }), cp)).toBe(false);
  });

  it('модуль без области («Сотрудники»): со столбцом «Контрагент» — по области «Контрагентов», без него — без отбора', () => {
    const cp = [{ code: 'contractor_id', type: 'cp' }];
    const own = subject(['cpView', 'staffView'], { cps: 'own' });
    expect(dmOwnScope('staff', own, cp)).toBe(true);
    expect(dmOwnScope('staff', own, [{ code: 'emp', type: 'text' }])).toBe(false);
    expect(dmOwnScope('staff', subject(['cpView', 'staffView'], { cps: 'all' }), cp)).toBe(false);
    expect(dmOwnScope('staff', subject(['staffView', 'viewAll'], { cps: 'own' }), cp)).toBe(false);
    expect(dmOwnScope('staff', subject([], {}, true), cp)).toBe(false);
  });

  it('«Выручка по контрагентам» (п. К-28): «Свои» в «Проектах контрагентов» — тоже отбор, у другого шаблона модуля — нет', () => {
    const cp = [{ code: 'contractor_id', type: 'cp' }];
    const projOwn = subject(['cpView', 'fee', 'projView'], { cps: 'all', projects: 'own' });
    expect(DM_ALSO_SCOPED.revenue).toEqual(['projects']);
    expect(dmOwnScope('cps', projOwn, cp, 'revenue')).toBe(true);
    expect(dmOwnScope('cps', projOwn, cp, 'debtors')).toBe(false);
    expect(dmOwnScope('cps', projOwn, cp)).toBe(false);
    // Обе группы «Все», владелец и «Видеть всех контрагентов» — без отбора.
    const all = subject(['cpView', 'fee'], { cps: 'all', projects: 'all' });
    expect(dmOwnScope('cps', all, cp, 'revenue')).toBe(false);
    expect(dmOwnScope('cps', subject([], {}, true), cp, 'revenue')).toBe(false);
    const viewAll = subject(['cpView', 'fee', 'viewAll'], { cps: 'own', projects: 'own' });
    expect(dmOwnScope('cps', viewAll, cp, 'revenue')).toBe(false);
    // Без столбца «Контрагент» отбирать нечем — такой шаблон при «Свои» в «Проектах» не виден
    // (`dmTemplateSeen`, access.test.ts).
    expect(dmOwnScope('cps', projOwn, [{ code: 'n', type: 'num' }], 'revenue')).toBe(false);
  });

  it('«Проекты и разовые услуги» (п. К-28): «Свои» в «Финансовых операциях» — тоже отбор (разовые услуги — по их области)', () => {
    const cp = [{ code: 'contractor_id', type: 'cp' }];
    const finOwn = subject(['projView'], { projects: 'all', fin: 'own' });
    expect(DM_ALSO_SCOPED['projects-services']).toEqual(['fin']);
    expect(dmOwnScope('projects', finOwn, cp, 'projects-services')).toBe(true);
    expect(dmOwnScope('projects', finOwn, cp)).toBe(false);
    const all = subject(['projView'], { projects: 'all', fin: 'all' });
    expect(dmOwnScope('projects', all, cp, 'projects-services')).toBe(false);
  });
});

describe('dmScopeQuery', () => {
  it('результат шаблона — подзапрос, остаются строки своих контрагентов (сравнение текстом)', () => {
    expect(dmScopeQuery('select 1 as contractor_id', 'contractor_id', [A, B])).toBe(
      `SELECT * FROM (\nselect 1 as contractor_id\n) dm_s WHERE (dm_s."contractor_id")::text = ANY ('{${A},${B.toLowerCase()}}'::text[])`,
    );
  });

  it('пустой список — ни одной строки; кавычки в имени столбца удваиваются', () => {
    expect(dmScopeQuery('q', 'a"b', [])).toBe(
      `SELECT * FROM (\nq\n) dm_s WHERE (dm_s."a""b")::text = ANY ('{}'::text[])`,
    );
  });

  it('номер контрагента — только UUID: иначе ошибка, в текст ничего не попадает', () => {
    expect(() => dmScopeQuery('q', 'c', ["x'}'::text[]) or true --"])).toThrow(RangeError);
  });
});

describe('«всего строк» внешнего адреса (аудит 06.12.2026, Н-43)', () => {
  it('подсчёт — подзапросом до предела +1; комментарий в конце шаблона скобку не закрывает', () => {
    expect(dmCountQuery('SELECT 1 -- конец', 50_000)).toBe(
      'SELECT count(*) AS n FROM (SELECT 1 FROM (\nSELECT 1 -- конец\n) dm_c LIMIT 50001) dm_n',
    );
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(() => dmCountQuery('SELECT 1', bad)).toThrow();
  });
});
