import {
  FEATURES,
  HELP_PLACES,
  HELP_TABS,
  helpMap,
  helpTabStop,
  MENU_MODULES,
  PERMISSION_IDS,
  type Feature,
  type HelpAccess,
  type PermissionId,
} from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { MODULES, parseAppPath, visibleTabs, type ShellAccess } from './modules';

/**
 * Карта экранов, по которой ИИ отвечает «где это» (доработки 25.12.2026, П10), и меню оболочки — одно и то
 * же: новая вкладка меню без строки в `HELP_TABS` роняет этот тест.
 */

interface Case {
  name: string;
  permissions: readonly PermissionId[];
  off?: readonly Feature[];
  owner?: boolean;
  reportConfirm?: boolean;
}

const CASES: readonly Case[] = [
  { name: 'владелец, всё включено', permissions: PERMISSION_IDS, owner: true },
  { name: 'без прав', permissions: [] },
  { name: 'всё выключено', permissions: PERMISSION_IDS, off: FEATURES, reportConfirm: false },
  // По одному праву и по одной выключенной функции: условие каждой вкладки проверяется отдельно.
  ...PERMISSION_IDS.map((p) => ({ name: `только ${p}`, permissions: [p] })),
  ...PERMISSION_IDS.map((p) => ({
    name: `без ${p}`,
    permissions: PERMISSION_IDS.filter((x) => x !== p),
  })),
  ...FEATURES.map((f) => ({ name: `выключено ${f}`, permissions: PERMISSION_IDS, off: [f] })),
];

function accessOf(c: Case): { shell: ShellAccess; help: HelpAccess } {
  const can = (p: PermissionId) => c.permissions.includes(p);
  const feature = (f: Feature) => !c.off?.includes(f);
  const reportConfirm = c.reportConfirm ?? true;
  return {
    help: { isOwner: c.owner === true, reportConfirm, can, feature },
    shell: {
      admin: false,
      reportConfirm,
      payFirst: false,
      inWork: true,
      partPay: false,
      can,
      feature,
      owner: c.owner === true,
      // «Подписка» есть у владельца обычной организации.
      subscription: { status: 'active' } as ShellAccess['subscription'],
    },
  };
}

describe('карта экранов для ИИ и меню', () => {
  it('вкладки и их названия — те же, что в меню, по порядку', () => {
    // Вкладки, которые есть только в Админке («Журнал запросов» Витрины), сотруднику не показываются.
    const { shell } = accessOf(CASES[0]!);
    for (const { id } of MENU_MODULES) {
      expect(
        HELP_TABS[id].map((t) => [t.id, t.label ?? `tab.${id}.${t.id}`]),
        id,
      ).toEqual(visibleTabs(id, shell).map((t) => [t.id, t.label]));
    }
  });

  it.each(CASES.map((c) => [c.name, c] as const))('видимость вкладок — %s', (_name, c) => {
    const { shell, help } = accessOf(c);
    for (const { id } of MENU_MODULES) {
      expect(
        HELP_TABS[id].filter((t) => !helpTabStop(t, help)).map((t) => t.id),
        id,
      ).toEqual(visibleTabs(id, shell).map((t) => t.id));
    }
  });

  it('у каждой строки карты адрес существующего экрана', () => {
    const { help } = accessOf(CASES[0]!);
    for (const spot of helpMap(help)) {
      const url = new URL(spot.path, 'https://x.kg');
      const route = parseAppPath(url.pathname);
      const tabs = (MODULES[spot.module].tabs ?? []).map((t) => t.id);
      expect(route.moduleId, spot.path).toBe(spot.module);
      if (route.tabId) expect(tabs, spot.path).toContain(route.tabId);
      expect(spot.stop, spot.path).toBeNull();
    }
    expect(new Set(HELP_PLACES.map((p) => p.id)).size).toBe(HELP_PLACES.length);
  });
});
