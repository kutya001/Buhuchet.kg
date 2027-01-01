import { describe, expect, it } from 'vitest';
import type { AccessSubject } from '../roles/access';
import { FEATURES, type Feature, type PermissionId } from '../roles/permissions';
import { ADMIN_MENU_MODULES, MENU_MODULE_IDS, MENU_MODULES, menuModules } from './modules';

const all = Object.fromEntries(FEATURES.map((f) => [f, true])) as Record<Feature, boolean>;
const without = (...off: Feature[]) => ({
  ...all,
  ...Object.fromEntries(off.map((f) => [f, false])),
});
const owner: AccessSubject = {
  employeeId: 'e1',
  isOwner: true,
  permissions: new Set(),
  scopes: {},
};
const role = (...permissions: PermissionId[]): AccessSubject => ({
  employeeId: 'e2',
  isOwner: false,
  permissions: new Set(permissions),
  scopes: {},
});

describe('модули в меню — как mods() прототипа', () => {
  it('владелец при всех функциях видит все модули по порядку', () => {
    expect(menuModules(owner, all)).toEqual([
      'home',
      'cps',
      'reports',
      'fin',
      'projects',
      'kpi',
      'tasks',
      'files',
      'dm',
      'ma',
      'staff',
      'dicts',
      'org',
      'kb',
    ]);
  });

  it('выключенный в учётной политике модуль пропадает и у владельца', () => {
    const modules = menuModules(owner, without('projects', 'indicators', 'tasks', 'files'));
    expect(modules).not.toContain('projects');
    expect(modules).not.toContain('kpi');
    expect(modules).not.toContain('tasks');
    expect(modules).not.toContain('files');
    expect(modules).toContain('fin');
  });

  it('без права просмотра модуль скрыт; «Главная», «Справочники», «Моя организация», «База знаний» — у всех', () => {
    expect(menuModules(role(), all)).toEqual(['home', 'tasks', 'dicts', 'org', 'kb']);
    // «Витрина данных» — только с правом «Смотреть витрину данных» (ТЗ «Витрина данных», «Права и
    // вывод»: сотрудник без права не видит модуль); функции учётной политики у неё нет.
    expect(menuModules(role('dmView'), without(...FEATURES))).toEqual([
      'home',
      'dm',
      'dicts',
      'org',
      'kb',
    ]);
    expect(menuModules(role('cpView', 'repView', 'projView'), all)).toEqual([
      'home',
      'cps',
      'reports',
      'projects',
      'tasks',
      'dicts',
      'org',
      'kb',
    ]);
  });

  it('«Управленческий учёт» — с «Видеть деньги и отчёты фирмы» или «Видеть зарплату всех» и при включённой функции', () => {
    expect(menuModules(role('maView'), all)).toContain('ma');
    expect(menuModules(role('payView'), all)).toContain('ma');
    expect(menuModules(role('payRun', 'maEdit', 'maClose'), all)).not.toContain('ma');
    expect(menuModules(owner, without('mgmt'))).not.toContain('ma');
  });

  it('«Финансовые операции» — только когда в них есть что делать', () => {
    expect(menuModules(role('finView'), all)).not.toContain('fin');
    expect(menuModules(role('finView', 'money'), all)).toContain('fin');
    expect(menuModules(role('finView', 'money'), without('taxpay'))).not.toContain('fin');
    expect(menuModules(role('finView', 'cpView', 'fee'), without('taxpay'))).toContain('fin');
    expect(menuModules(role('finView', 'cpView', 'fee'), without('taxpay', 'fee'))).not.toContain(
      'fin',
    );
    expect(
      menuModules(role('finView', 'projView', 'projects'), without('taxpay', 'fee')),
    ).toContain('fin');
    expect(menuModules(owner, without('finops'))).not.toContain('fin');
  });
});

describe('модули Админки и общий список модулей', () => {
  it('модули Админки — по порядку прототипа (ADM)', () => {
    expect(ADMIN_MENU_MODULES).toEqual([
      'accounts',
      'orgs',
      'reqs',
      'afiles',
      'dm',
      'pdicts',
      'l10n',
      'kb',
      'kbadm',
      'tdocs',
      'runs',
      'ai',
      'tg',
    ]);
  });

  it('общий список без повторов: «База знаний» и «Витрина данных» есть и у организации, и в Админке', () => {
    expect(MENU_MODULE_IDS.filter((id) => id === 'kb')).toHaveLength(1);
    expect(MENU_MODULE_IDS.filter((id) => id === 'dm')).toHaveLength(1);
    expect(MENU_MODULE_IDS).toEqual([
      ...MENU_MODULES.map((m) => m.id),
      'accounts',
      'orgs',
      'reqs',
      'afiles',
      'pdicts',
      'l10n',
      'kbadm',
      'tdocs',
      'runs',
      'ai',
      'tg',
    ]);
  });
});
