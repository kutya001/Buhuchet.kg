import { defaultUiTexts } from '@buhuchet/domain';
import type { AdminOrganization } from '@buhuchet/shared';
import type { ActionItem } from '@buhuchet/ui';
import { describe, expect, it, vi } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { orgHeadActions, orgMenu } from './orgs-menu';

// Меню организации в Админке (прототип admin/accounts-orgs.js, renderOrgs): «Заблокировать» у
// активной, «Разблокировать» у заблокированной, демо-организацию стенда не блокируют.

const t = makeTranslate(defaultUiTexts());

const org = (over: Partial<AdminOrganization> = {}) =>
  ({
    id: '00000000-0000-4000-8000-000000000001',
    name: 'ОсОО «Альфа»',
    active: true,
    isDemo: false,
    version: 2,
    ...over,
  }) as AdminOrganization;

const run = () => ({ block: vi.fn(), unblock: vi.fn() });

describe('меню организации в Админке', () => {
  it('активная: «Заблокировать» красным, запускает вопрос о блокировке', () => {
    const r = run();
    const [item] = orgMenu({ t, run: r })(org()) as ActionItem[];
    expect(item).toMatchObject({ id: 'block', label: 'Заблокировать', danger: true });
    expect(item!.disabled).toBeFalsy();
    item!.run();
    expect(r.block).toHaveBeenCalledWith(expect.objectContaining({ name: 'ОсОО «Альфа»' }));
  });

  it('заблокированная: «Разблокировать»', () => {
    const r = run();
    const [item] = orgMenu({ t, run: r })(org({ active: false })) as ActionItem[];
    expect(item).toMatchObject({ id: 'unblock', label: 'Разблокировать' });
    item!.run();
    expect(r.unblock).toHaveBeenCalledOnce();
  });

  it('демо-организация стенда: «Заблокировать» недоступно с причиной', () => {
    const [item] = orgMenu({ t, run: run() })(org({ isDemo: true })) as ActionItem[];
    expect(item).toMatchObject({
      id: 'block',
      disabled: true,
      reason: 'Демо-организация стенда',
    });
  });

  it('меню строки списка: первым «Открыть карточку» и черта; в шапке карточки — пункты без них', () => {
    const open = vi.fn();
    const entries = orgMenu({ t, run: { ...run(), open } })(org());
    expect(entries.map((e) => e.id)).toEqual(['card', 'sep-card', 'block']);
    (entries[0] as ActionItem).run();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ name: 'ОсОО «Альфа»' }));
    expect(entries[0]).toMatchObject({ label: 'Открыть карточку', icon: 'building' });
    expect(orgHeadActions(entries.slice(1)).map((e) => e.id)).toEqual(['block']);
  });

  it('«ИНН и форма» — последним пунктом, у активной и заблокированной (прототип v114 orgActions)', () => {
    const innForm = vi.fn();
    const active = orgMenu({ t, run: { ...run(), innForm } })(org());
    expect(active.map((e) => e.id)).toEqual(['block', 'inn-form']);
    expect(active[1]).toMatchObject({ label: 'ИНН и форма', icon: 'edit' });
    (active[1] as ActionItem).run();
    expect(innForm).toHaveBeenCalledWith(expect.objectContaining({ name: 'ОсОО «Альфа»' }));
    const blocked = orgMenu({ t, run: { ...run(), innForm } })(org({ active: false }));
    expect(blocked.map((e) => e.id)).toEqual(['unblock', 'inn-form']);
  });

  it('«Сменить владельца» — после «ИНН и форма», и у заблокированной; у демо недоступен с причиной', () => {
    const owner = vi.fn();
    const menu = orgMenu({ t, run: { ...run(), innForm: vi.fn(), owner } });
    const items = menu(org({ active: false })) as ActionItem[];
    expect(items.map((e) => e.id)).toEqual(['unblock', 'inn-form', 'owner']);
    expect(items[2]).toMatchObject({ label: 'Сменить владельца', disabled: false });
    items[2]!.run();
    expect(owner).toHaveBeenCalledWith(expect.objectContaining({ name: 'ОсОО «Альфа»' }));
    expect((menu(org({ isDemo: true })) as ActionItem[])[2]).toMatchObject({
      disabled: true,
      reason: 'У демо-организации владелец не меняется',
    });
  });
});
