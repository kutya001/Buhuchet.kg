import { describe, expect, it } from 'vitest';
import { effectivePermissions } from './access';
import { PERMISSION_IDS, SCOPE_GROUPS } from './permissions';
import {
  OWNER_ROLE_NAME,
  normalizeRolePermissions,
  normalizeScopes,
  rolesForNewOrganization,
  type RoleTemplate,
} from './templates';

/** Шаблоны ролей платформы (refDB.json → roleTemplates). */
const TEMPLATES: RoleTemplate[] = [
  {
    code: 'chief',
    name: 'Главный бухгалтер',
    permissions: [
      'cpView',
      'createCp',
      'cpImport',
      'cpPause',
      'fee',
      'tariff',
      'cpPage',
      'repView',
      'assign',
      'repDue',
      'changeStatus',
      'changeSum',
      'repConfirm',
      'finView',
      'money',
      'bonus',
      'projView',
      'projects',
      'kpiView',
      'kpiEdit',
      'kpiImport',
      'indSetup',
      'indCheck',
      'tasksCreate',
      'tasksAll',
      'tasksConfirm',
      'filesView',
      'filesUpload',
      'filesDelete',
      'staffView',
      'staffStats',
      'dicts',
      'kbLevels',
      'viewAll',
      'export',
    ],
    scopes: { cps: 'all', reports: 'all', fin: 'all', projects: 'all', kpi: 'all', files: 'all' },
  },
  {
    code: 'acc',
    name: 'Бухгалтер',
    permissions: [
      'cpView',
      'repView',
      'finView',
      'projView',
      'kpiView',
      'filesView',
      'createCp',
      'changeStatus',
      'changeSum',
      'money',
      'kpiEdit',
      'kpiImport',
      'filesUpload',
      'export',
    ],
    scopes: { cps: 'own', reports: 'own', fin: 'own', projects: 'own', kpi: 'own', files: 'own' },
  },
];

describe('rolesForNewOrganization', () => {
  const roles = rolesForNewOrganization(TEMPLATES);

  it('владелец и копии шаблонов «Главный бухгалтер» и «Бухгалтер»', () => {
    expect(roles.map((r) => [r.name, r.isOwner, r.templateCode])).toEqual([
      [OWNER_ROLE_NAME, true, null],
      ['Главный бухгалтер', false, 'chief'],
      ['Бухгалтер', false, 'acc'],
    ]);
  });

  it('владелец имеет все 53 прав', () => {
    const owner = roles[0]!;
    const all = effectivePermissions({
      employeeId: 'e1',
      isOwner: owner.isOwner,
      permissions: new Set(owner.permissions),
      scopes: owner.scopes,
    });
    expect(all).toHaveLength(53);
  });

  it('главный бухгалтер — всё, кроме прав владельца, «Сотрудников и ролей», отката, архива, массовых изменений, «Управлять папками», «Витрины данных», сайта организации, своего ИИ и «Управленческого учёта»; «Все»', () => {
    const chief = roles[1]!;
    // «Витрина данных» в стандартных ролях — только у владельца (прототип v155), «Массово изменять
    // параметры контрагентов» — тоже (прототип v189: шаблоны ролей его не дают); права сайта организации
    // (прототип v212) шаблоны ролей тоже не дают.
    expect(PERMISSION_IDS.filter((p) => !chief.permissions.includes(p))).toEqual([
      'cpArchive',
      'cpBulk',
      'siteAppeals',
      'archiveRest',
      'filesFolders',
      'dmView',
      'dmTokens',
      'dmLinks',
      // «Управленческий учёт» (v229): деньги фирмы и зарплату сотрудникам открывает владелец.
      'maView',
      'maEdit',
      'maClose',
      'payView',
      'payRun',
      'staff',
      'org',
      'siteEdit',
      'rollback',
      'aiOwn',
    ]);
    expect(Object.values(chief.scopes)).toEqual(SCOPE_GROUPS.map(() => 'all'));
  });

  it('бухгалтер — права шаблона и «Свои» во всех группах', () => {
    const acc = roles[2]!;
    // ТЗ: просмотр всех модулей, кроме «Сотрудников», и восемь прав действий.
    expect(acc.permissions).toEqual([
      'cpView',
      'createCp',
      'repView',
      'changeStatus',
      'changeSum',
      'finView',
      'money',
      'projView',
      'kpiView',
      'kpiEdit',
      'kpiImport',
      'filesView',
      'filesUpload',
      'export',
    ]);
    expect(Object.values(acc.scopes)).toEqual(SCOPE_GROUPS.map(() => 'own'));
  });
});

describe('нормализация шаблона', () => {
  it('неизвестные права и «только у владельца» не переносятся, порядок — как в каталоге', () => {
    expect(normalizeRolePermissions(['export', 'org', 'nope', 'cpView'])).toEqual([
      'cpView',
      'export',
    ]);
  });

  it('область: недостающие и неверные значения — «Свои»', () => {
    expect(normalizeScopes({ cps: 'all', reports: 'everything', zzz: 'all' })).toEqual({
      cps: 'all',
      reports: 'own',
      fin: 'own',
      projects: 'own',
      kpi: 'own',
      files: 'own',
    });
    expect(normalizeScopes(undefined).cps).toBe('own');
  });
});
