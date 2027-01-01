import { describe, expect, it } from 'vitest';
import type { AccessSubject } from '../roles/access';
import type { PermissionId } from '../roles/permissions';
import { AI_ACTION_RULES, AI_ACTIONS, aiActionStop, aiActsChanges, type AiActs } from './actions';
import {
  aiAccessChanges,
  aiReadOpen,
  aiSectionStop,
  aiStop,
  withAiAccess,
  type AiAccess,
} from './ai';
import {
  aiVendorOf,
  clientIdMatchesRedirect,
  isAllowedRedirect,
  isClaudeClientId,
  isLoopbackRedirect,
  redirectHost,
  redirectMatches,
} from './oauth';

const subject = (...permissions: PermissionId[]): AccessSubject => ({
  employeeId: 'e1',
  isOwner: false,
  permissions: new Set(permissions),
  scopes: {},
});

describe('Подключение ИИ: когда отвечает (прототип aiWhy)', () => {
  const ok = { platformOn: true, subClosed: false, orgOn: true, subject: subject('aiOwn') };
  it.each([
    [{}, null],
    [{ platformOn: false, orgOn: false }, 'platform_off'],
    [{ subClosed: true, orgOn: false }, 'sub_closed'],
    [{ orgOn: false }, 'org_off'],
    [{ subject: subject('repView') }, 'no_right'],
    [{ subject: { ...subject(), isOwner: true } }, null],
  ])('%o → %s', (over, stop) => {
    expect(aiStop({ ...ok, ...over })).toBe(stop);
  });
});

describe('Подключение ИИ: разделы доступов (прототип aiSecWhy, aiAccOf)', () => {
  const state = (access: AiAccess, ...permissions: PermissionId[]) => ({
    subject: subject(...permissions),
    roleId: 'r1',
    access,
    featureOn: () => true,
  });

  it('без настройки открыто всё, что есть по правам', () => {
    expect(aiReadOpen({}, 'r1', 'rep')).toBe(true);
    expect(aiSectionStop(state({}, 'repView'), 'rep')).toBeNull();
    expect(aiSectionStop(state({}), 'tasks')).toBeNull();
  });

  it('своя настройка роли важнее общей', () => {
    const access: AiAccess = { all: { rep: { r: false } }, r1: {} };
    expect(aiReadOpen(access, 'r1', 'rep')).toBe(true);
    expect(aiReadOpen(access, 'r2', 'rep')).toBe(false);
    expect(aiReadOpen({ all: {} }, '__proto__', 'rep')).toBe(true);
  });

  it('первая правка роли начинается с копии общей', () => {
    const all: AiAccess = { all: { rep: { r: false } } };
    expect(withAiAccess(all, 'r1', 'fin', false)).toEqual({
      all: { rep: { r: false } },
      r1: { rep: { r: false }, fin: { r: false } },
    });
  });

  it('история доступов: только то, что поменялось; роль без своей настройки — как у всех', () => {
    const all: AiAccess = { all: { rep: { r: false } } };
    expect(aiAccessChanges({}, all)).toEqual([
      { key: 'all', section: 'rep', what: 'r', on: false },
    ]);
    const role = withAiAccess(all, 'r1', 'kpi', false);
    expect(aiAccessChanges(all, role)).toEqual([
      { key: 'r1', section: 'kpi', what: 'r', on: false },
    ]);
    expect(aiAccessChanges(role, all)).toEqual([{ key: 'r1', reset: true }]);
    expect(aiAccessChanges(all, all)).toEqual([]);
  });

  it('причина названа: модуль, право, владелец', () => {
    expect(aiSectionStop({ ...state({}, 'fee'), featureOn: (x) => x !== 'fee' }, 'fee')).toEqual({
      why: 'feature_off',
    });
    expect(aiSectionStop(state({}), 'rep')).toEqual({ why: 'no_right', permission: 'repView' });
    const closed: AiAccess = { all: { rep: { r: false } } };
    expect(aiSectionStop(state(closed, 'repView'), 'rep')).toEqual({ why: 'closed' });
  });
});

describe('«Что ИИ может менять»: действия (П13, П14)', () => {
  const state = (acts: AiActs, ...permissions: PermissionId[]) => ({
    subject: subject(...permissions),
    roleId: 'r1',
    access: {} as AiAccess,
    acts,
    featureOn: () => true,
  });

  it('сначала закрыто всё, у владельца тоже', () => {
    const owner = { ...state({}), subject: { ...subject(), isOwner: true } };
    // «Учёт фирмы» закрыт и на чтение, пока владелец не откроет раздел (доработки 01.01.2027, П14).
    for (const act of AI_ACTIONS) {
      const why = act.startsWith('ma_') ? 'closed' : 'act_closed';
      expect(aiActionStop(owner, act), act).toEqual({ why });
    }
    const open = { ...owner, access: { all: { ma_m: { r: true }, ma_p: { r: true } } } };
    for (const act of AI_ACTIONS) expect(aiActionStop(open, act)).toEqual({ why: 'act_closed' });
  });

  it('«Учёт фирмы»: зарплата — только с «Видеть зарплату», действия — с «Зарплатой»', () => {
    const access: AiAccess = { all: { ma_m: { r: true }, ma_p: { r: true }, ma_r: { r: true } } };
    const acts: AiActs = { ma_exp: ['r1'], ma_calc: ['r1'], ma_ok: ['r1'], ma_out: ['r1'] };
    const who = (...p: PermissionId[]) => ({ ...state(acts, ...p), access });
    expect(aiSectionStop(who('maView'), 'ma_m')).toBeNull();
    expect(aiSectionStop(who('maView'), 'ma_p')).toMatchObject({ why: 'no_right' });
    expect(aiActionStop(who('maView'), 'ma_exp')).toMatchObject({ why: 'act_right' });
    expect(aiActionStop(who('maView', 'maEdit'), 'ma_exp')).toBeNull();
    for (const act of ['ma_calc', 'ma_ok', 'ma_out'] as const) {
      expect(aiActionStop(who('maView', 'payView'), act), act).toMatchObject({
        why: 'act_right',
      });
      expect(aiActionStop(who('maView', 'payView', 'payRun'), act), act).toBeNull();
    }
  });

  it('нужны оба условия: действие открыто роли и есть обычное право', () => {
    const acts: AiActs = { cp_new: ['r1'], rep_done: ['r2'] };
    expect(aiActionStop(state(acts, 'cpView', 'createCp'), 'cp_new')).toBeNull();
    expect(aiActionStop(state(acts, 'cpView'), 'cp_new')).toEqual({
      why: 'act_right',
      permissions: ['createCp'],
    });
    expect(aiActionStop(state(acts, 'repView', 'changeStatus'), 'rep_done')).toEqual({
      why: 'act_closed',
    });
  });

  it('ответственного меняет любое из двух прав', () => {
    const acts: AiActs = { cp_resp: ['r1'] };
    expect(aiActionStop(state(acts, 'cpView', 'repView', 'assign'), 'cp_resp')).toBeNull();
    expect(aiActionStop(state(acts, 'cpView', 'createCp'), 'cp_resp')).toBeNull();
    expect(aiActionStop(state(acts, 'cpView', 'cpPause'), 'cp_resp')).toEqual({
      why: 'act_right',
      permissions: ['createCp', 'assign'],
    });
  });

  it('стоимость обслуживания — только владелец, даже если действие открыли другой роли', () => {
    const acts: AiActs = { cp_fee: ['r1'] };
    const own = state(acts, 'fee', 'tariff');
    expect(aiActionStop(own, 'cp_fee')).toEqual({ why: 'act_owner' });
    const owner = { ...own, subject: { ...subject(), isOwner: true } };
    expect(aiActionStop(owner, 'cp_fee')).toBeNull();
    expect(aiActionStop({ ...owner, acts: {} }, 'cp_fee')).toEqual({ why: 'act_closed' });
    expect(aiActionStop({ ...owner, featureOn: () => false }, 'cp_fee')).toEqual({
      why: 'feature_off',
    });
  });

  it('комментарий к видимой задаче отдельного права не требует', () => {
    expect(aiActionStop(state({ comments: ['r1'] }), 'comments')).toBeNull();
  });

  it('раздел «Читать» закрыт — его действия тоже', () => {
    const closed = {
      ...state({ rep_sum: ['r1'] }, 'repView', 'changeSum'),
      access: { all: { rep: { r: false } } },
    };
    expect(aiActionStop(closed, 'rep_sum')).toEqual({ why: 'closed' });
  });

  it('важные действия всегда ждут «Принять», сообщение — своими шагами', () => {
    const of = (confirm: string) =>
      AI_ACTIONS.filter((a) => AI_ACTION_RULES[a].confirm === confirm);
    expect(of('accept')).toEqual([
      'cp_new',
      'cp_tax',
      'cp_types',
      'cp_pause',
      'cp_fee',
      'rep_done',
      'rep_none',
      'rep_due',
      'rep_make',
      'ma_exp',
      'ma_pay',
      'ma_move',
      'ma_prem',
      'ma_ok',
      'ma_out',
    ]);
    expect(of('steps')).toEqual(['message']);
  });

  it('история: действие, роли было и стало; порядок ролей не считается', () => {
    expect(
      aiActsChanges(
        { cp_new: ['r1'], kpi: ['r1', 'r2'], tasks: ['r1'] },
        { cp_new: ['r1', 'r2'], kpi: ['r2', 'r1'] },
      ),
    ).toEqual([
      { act: 'cp_new', from: ['r1'], to: ['r1', 'r2'] },
      { act: 'tasks', from: ['r1'], to: [] },
    ]);
  });
});

describe('Вход ИИ: куда вернуть код', () => {
  const claude = 'https://claude.ai/api/mcp/auth_callback';
  it.each([
    [claude, true],
    ['https://claude.com/api/mcp/auth_callback', true],
    ['http://localhost:51234/callback', true],
    ['http://127.0.0.1/callback', true],
    ['https://chatgpt.com/connector_platform_oauth_redirect', true],
    ['https://chatgpt.com/connector/oauth/Ab_12-x', true],
    ['https://chatgpt.com/connector/oauth/', false],
    ['https://chatgpt.com/connector/oauth/a/b', false],
    ['https://chatgpt.com/connector/oauth/a?x=1', false],
    ['https://chatgpt.com/connector/oauth/../../g', false],
    ['https://chatgpt.com/connector/oauth/%2e%2e', false],
    ['https://chatgpt.com/connector_platform_oauth_redirect?x=1', false],
    ['https://chatgpt.com/share/1', false],
    ['http://chatgpt.com/connector_platform_oauth_redirect', false],
    ['https://chatgpt.com.evil.kg/connector_platform_oauth_redirect', false],
    ['https://chatgpt.com@evil.kg/connector_platform_oauth_redirect', false],
    ['https://claude.ai.evil.kg/api/mcp/auth_callback', false],
    ['https://claude.ai/api/mcp/auth_callback?x=1', false],
    ['https://claude.ai@evil.kg/api/mcp/auth_callback', false],
    ['http://localhost.evil.kg/callback', false],
    ['http://user@localhost/callback', false],
    ['http://localhost/callback#x', false],
    ['https://localhost/callback', false],
    ['javascript:alert(1)', false],
    ['не адрес', false],
  ])('%s → %s', (uri, ok) => {
    expect(isAllowedRedirect(uri)).toBe(ok);
  });

  it('у своего компьютера порт любой, путь — тот же', () => {
    const registered = ['http://localhost/callback'];
    expect(redirectMatches(registered, 'http://localhost:51234/callback')).toBe(true);
    expect(redirectMatches(registered, 'http://localhost:51234/other')).toBe(false);
    expect(redirectMatches(registered, 'http://127.0.0.1:51234/callback')).toBe(false);
    expect(redirectMatches([claude], claude)).toBe(true);
    expect(redirectMatches(registered, claude)).toBe(false);
    expect(redirectHost('http://localhost:51234/callback')).toBe('localhost:51234');
    expect(isLoopbackRedirect(claude)).toBe(false);
  });

  it('приложение по адресу описания просит код только себе', () => {
    const own = 'https://chatgpt.com/oauth/Ab_12/client.json';
    const all = 'https://chatgpt.com/oauth/client.json';
    const stable = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const back = (id: string) => `https://chatgpt.com/connector/oauth/${id}`;
    const home = 'http://localhost:5/callback';
    const claudeId = 'https://claude.ai/oauth/client.json';
    for (const [id, uri, ok] of [
      [own, back('Ab_12'), true],
      [own, back('other'), false],
      [own, stable, true],
      [all, stable, true],
      [all, back('Ab_12'), true],
      [all, claude, false],
      [all, home, false],
      [claudeId, claude, true],
      [claudeId, home, true],
      [claudeId, stable, false],
      ['https://chatgpt.com/client.json', stable, false],
      ['https://chatgpt.com/oauth/a/b/client.json', stable, false],
      ['https://evil.kg/oauth/client.json', stable, false],
    ] as const) {
      expect(clientIdMatchesRedirect(id, uri), `${id} → ${uri}`).toBe(ok);
    }
    expect([claude, home, stable, back('x')].map(aiVendorOf)).toEqual([
      'Claude',
      'Claude',
      'ChatGPT',
      'ChatGPT',
    ]);
  });

  it('приложение Claude по адресу описания — только с сайта Claude', () => {
    expect(isClaudeClientId('https://claude.ai/oauth/client.json')).toBe(true);
    expect(isClaudeClientId('https://claude.ai/')).toBe(false);
    expect(isClaudeClientId('https://evil.kg/oauth/client.json')).toBe(false);
    expect(isClaudeClientId('https://claude.ai/a/../b')).toBe(false);
  });
});
