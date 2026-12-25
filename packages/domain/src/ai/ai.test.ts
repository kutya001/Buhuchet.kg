import { describe, expect, it } from 'vitest';
import type { AccessSubject } from '../roles/access';
import type { PermissionId } from '../roles/permissions';
import {
  aiAccessChanges,
  aiAccessOf,
  aiSectionStop,
  aiStop,
  withAiAccess,
  type AiAccess,
} from './ai';
import {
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

  it('без настройки открыто всё, что есть по правам; изменения — где их бывает', () => {
    expect(aiAccessOf({}, 'r1', 'rep')).toEqual({ read: true, write: true });
    expect(aiAccessOf({}, 'r1', 'cps')).toEqual({ read: true, write: false });
    expect(aiSectionStop(state({}, 'repView'), 'rep')).toBeNull();
    expect(aiSectionStop(state({}), 'tasks')).toBeNull();
  });

  it('своя настройка роли важнее общей; без «Читать» нет и изменений', () => {
    const access: AiAccess = { all: { rep: { r: false, w: true } }, r1: {} };
    expect(aiAccessOf(access, 'r1', 'rep').read).toBe(true);
    expect(aiAccessOf(access, 'r2', 'rep')).toEqual({ read: false, write: false });
    expect(aiAccessOf({ all: {} }, '__proto__', 'rep').read).toBe(true);
  });

  it('первая правка роли начинается с копии общей; «Читать» выключили — изменений нет, выбор помнится', () => {
    const all: AiAccess = { all: { rep: { r: true, w: false } } };
    const next = withAiAccess(all, 'r1', 'fin', 'r', false);
    expect(next).toEqual({
      all: { rep: { r: true, w: false } },
      r1: { rep: { r: true, w: false }, fin: { r: false, w: true } },
    });
    const off = withAiAccess({}, 'all', 'tasks', 'r', false);
    expect(aiAccessOf(off, 'r1', 'tasks')).toEqual({ read: false, write: false });
    expect(aiAccessOf(withAiAccess(off, 'all', 'tasks', 'r', true), 'r1', 'tasks').write).toBe(
      true,
    );
  });

  it('история доступов: только то, что поменялось; роль без своей настройки — как у всех', () => {
    const all: AiAccess = { all: { rep: { r: false, w: true } } };
    expect(aiAccessChanges({}, all)).toEqual([
      { key: 'all', section: 'rep', what: 'r', on: false },
    ]);
    const role = withAiAccess(all, 'r1', 'kpi', 'w', false);
    expect(aiAccessChanges(all, role)).toEqual([
      { key: 'r1', section: 'kpi', what: 'w', on: false },
    ]);
    expect(aiAccessChanges(role, all)).toEqual([{ key: 'r1', reset: true }]);
    expect(aiAccessChanges(all, all)).toEqual([]);
  });

  it('причина названа: модуль, право, владелец', () => {
    expect(aiSectionStop({ ...state({}, 'fee'), featureOn: (x) => x !== 'fee' }, 'fee')).toEqual({
      why: 'feature_off',
    });
    expect(aiSectionStop(state({}), 'rep')).toEqual({ why: 'no_right', permission: 'repView' });
    const closed: AiAccess = { all: { rep: { r: false, w: false } } };
    expect(aiSectionStop(state(closed, 'repView'), 'rep')).toEqual({ why: 'closed' });
    expect(aiSectionStop(state({}, 'cpView'), 'cps', true)).toEqual({ why: 'read_only' });
    expect(aiSectionStop(state({}, 'repView'), 'rep', true)).toEqual({
      why: 'no_right',
      permission: 'changeSum',
    });
    const readOnly: AiAccess = { all: { rep: { r: true, w: false } } };
    expect(aiSectionStop(state(readOnly, 'repView', 'changeSum'), 'rep', true)).toEqual({
      why: 'write_closed',
    });
  });
});

describe('Вход ИИ: куда вернуть код', () => {
  const claude = 'https://claude.ai/api/mcp/auth_callback';
  it.each([
    [claude, true],
    ['https://claude.com/api/mcp/auth_callback', true],
    ['http://localhost:51234/callback', true],
    ['http://127.0.0.1/callback', true],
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

  it('приложение по адресу описания — только с сайта Claude', () => {
    expect(isClaudeClientId('https://claude.ai/oauth/client.json')).toBe(true);
    expect(isClaudeClientId('https://claude.ai/')).toBe(false);
    expect(isClaudeClientId('https://evil.kg/oauth/client.json')).toBe(false);
    expect(isClaudeClientId('https://claude.ai/a/../b')).toBe(false);
  });
});
