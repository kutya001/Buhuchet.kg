import { AI_ACTIONS, AI_SECTIONS, aiRoleAccess, type PermissionId } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import type { Translate } from '../l10n/translate';
import { aiGroupsView, aiOffNote, setAiGroup, setAiRow, type RoleAi } from './ai-view';

const t: Translate = (key, values) => (values ? `${key}:${Object.values(values).join()}` : key);
const ROLE = 'r1';
const ai = (over: Partial<RoleAi> = {}): RoleAi => ({
  access: aiRoleAccess({ aiAccess: {}, aiActs: {} }, ROLE),
  ownerRole: false,
  enabled: true,
  ...over,
});
const view = (a: RoleAi, rights: PermissionId[] = [], query = '') =>
  aiGroupsView({
    ai: a,
    selected: new Set(rights),
    permissionName: (id) => id,
    query,
    toggled: new Set(),
    phone: false,
    t,
  });
const row = (a: RoleAi, id: string, rights: PermissionId[] = []) =>
  view(a, rights)
    .flatMap((g) => g.shown)
    .find((r) => r.id === id)!;

describe('«Доступы ИИ» в правах роли (версия 222, П1)', () => {
  it('сначала: читать — все разделы, кроме «Учёта фирмы», менять — ничего; на ПК группы раскрыты', () => {
    const [read, acts] = view(ai());
    const open = AI_SECTIONS.filter((s) => !s.startsWith('ma_')).length;
    expect([read!.count, read!.total, read!.full]).toEqual([open, AI_SECTIONS.length, false]);
    expect([acts!.count, acts!.total, acts!.full, acts!.open]).toEqual([
      0,
      AI_ACTIONS.length,
      false,
      true,
    ]);
  });

  it('стоимость обслуживания обычной роли не открыть: ни галочкой, ни «Выбрать все»', () => {
    const all = ai({ access: setAiGroup(ai(), 'acts', true) });
    expect(all.access.acts.has('cp_fee')).toBe(false);
    const [, acts] = view(all);
    expect([acts!.full, acts!.count]).toEqual([true, AI_ACTIONS.length - 1]);
    expect(row(all, 'cp_fee')).toMatchObject({ locked: true, why: 'ai.role.owner_only' });
    // Старая запись с этим действием у обычной роли показывается выключенной.
    const forged = ai({ access: { ...all.access, acts: new Set(['cp_fee'] as const) } });
    expect(row(forged, 'cp_fee').on).toBe(false);
    const owner = ai({ ownerRole: true });
    expect(setAiGroup(owner, 'acts', true).acts.has('cp_fee')).toBe(true);
    expect(row(owner, 'cp_fee').locked).toBe(false);
  });

  it('предупреждение меняется вместе с галочками прав и разделов', () => {
    const on = ai({ access: setAiRow(ai().access, 'acts', 'cp_new', true) });
    expect(row(on, 'cp_new').why).toBe('ai.role.no_right:«createCp»');
    expect(row(on, 'cp_new', ['createCp']).why).toBe('');
    const closed = ai({ access: setAiRow(on.access, 'read', 'cps', false) });
    expect(row(closed, 'cp_new', ['createCp']).why).toBe('ai.role.closed_read:ai.sec.cps');
    // У выключенного действия предупреждать не о чем, у владельца все права есть.
    expect(row(ai(), 'cp_new').why).toBe('');
    expect(row({ ...on, ownerRole: true }, 'cp_new').why).toBe('');
  });

  it('когда доступы пока не действуют: ИИ выключен или у роли нет права', () => {
    expect(aiOffNote(ai({ enabled: false }), new Set())).toBe('off');
    expect(aiOffNote(ai(), new Set())).toBe('no_own');
    expect(aiOffNote(ai(), new Set<PermissionId>(['aiOwn']))).toBeNull();
    expect(aiOffNote(ai({ ownerRole: true }), new Set())).toBeNull();
  });

  it('поиск общий с правами: пустая группа не показывается', () => {
    const found = view(ai(), [], 'ai.act.cp_fee');
    expect(found.map((g) => [g.id, g.shown.map((r) => r.id)])).toEqual([['acts', ['cp_fee']]]);
    expect(view(ai(), [], 'такого нет')).toEqual([]);
  });
});
