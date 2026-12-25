import { describe, expect, it } from 'vitest';
import type { AiAction } from './actions';
import type { AiSection } from './ai';
import { aiActForRole, aiRoleAccess, sameAiRole, withAiRole, type AiRoleStore } from './role';

describe('доступы ИИ в правах роли (версия 222, П1)', () => {
  const store: AiRoleStore = {
    aiAccess: { all: { fin: { r: false } }, r2: { rep: { r: false } } },
    aiActs: { rep_sum: ['r1', 'r2'], cp_new: ['r2'] },
  };
  const of = (read: AiSection[], acts: AiAction[]) => ({
    read: new Set(read),
    acts: new Set(acts),
  });

  it('прежние настройки видны у роли: общая для всех и своя', () => {
    const r1 = aiRoleAccess(store, 'r1');
    expect(r1.read.has('fin')).toBe(false);
    expect(r1.read.has('rep')).toBe(true);
    expect([...r1.acts]).toEqual(['rep_sum']);
    const r2 = aiRoleAccess(store, 'r2');
    expect(r2.read.has('fin')).toBe(true);
    expect(r2.read.has('rep')).toBe(false);
  });

  it('меняется только одна роль и только то, что поменяли в окне', () => {
    const was = aiRoleAccess(store, 'r1');
    const now = {
      read: new Set([...was.read].filter((s) => s !== 'kpi')),
      acts: new Set<AiAction>(['cp_new']),
    };
    expect(sameAiRole(was, now)).toBe(false);
    // Пока окно было открыто, другой роли открыли «Создать задачу».
    const fresh = { ...store, aiActs: { ...store.aiActs, tasks: ['r2'] } };
    const next = withAiRole(fresh, 'r1', was, now);
    expect(next.aiAccess).toEqual({
      ...store.aiAccess,
      r1: { fin: { r: false }, kpi: { r: false } },
    });
    expect(next.aiActs).toEqual({ rep_sum: ['r2'], cp_new: ['r2', 'r1'], tasks: ['r2'] });
  });

  it('ничего не поменяли — сохранять нечего; закрыли последней роли — «Никому»', () => {
    const was = aiRoleAccess(store, 'r2');
    expect(withAiRole(store, 'r2', was, was)).toEqual({});
    const next = withAiRole(store, 'r2', was, { read: was.read, acts: new Set(['rep_sum']) });
    expect(next).toEqual({ aiActs: { rep_sum: ['r1', 'r2'] } });
  });

  it('стоимость обслуживания открывается только роли владельца', () => {
    expect(aiActForRole('cp_fee', false)).toBe(false);
    expect(aiActForRole('cp_fee', true)).toBe(true);
    expect(aiActForRole('cp_new', false)).toBe(true);
    expect(sameAiRole(of(['rep'], []), of(['rep'], []))).toBe(true);
  });
});
