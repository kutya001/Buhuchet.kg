import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  aiFastOf,
  aiPlatformSettings,
  aiWrittenSince,
  getOrgPolicy,
  listAiConnections,
  lockEmployee,
  lockOrgSettings,
  schema,
  updateWithHistory,
  waitingAiProposals,
  withOrgContext,
} from '@buhuchet/db';
import {
  AI_ACTION_RULES,
  AI_ACTIONS,
  AI_DAY_LIMIT,
  AI_SECTIONS,
  aiActionStop,
  aiSectionStop,
  aiStop,
  bishkekDate,
  type AiAction,
  type AiActionStop,
  type PermissionId,
} from '@buhuchet/domain';
import { AiMine, AiMineMode } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireEmployee } from '../../middleware/access';
import { error } from '../org/profile';
import { connectionOf } from './connections';
import { isTestStand, mcpResource } from './oauth';
import { aiDayStart } from './proposals';
import { permissionNames, textsOf } from './run-tool';
import { AI_STOP_KEYS, sectionStopText } from './tool';

/*
 * «Мой профиль» → «Мой ИИ» (доработки 25.12.2026, П3; прототип v221 `aiMyDlg`): мои подключения, что ждёт
 * моего ответа, режим изменений и что доступно моему ИИ — теми же правилами, что и ответ инструмента.
 */

const tags = ['ai'];

export const mineRoute = createRoute({
  method: 'get',
  path: '/ai/mine',
  tags,
  summary: '«Мой ИИ»: подключения, режим изменений и что доступно моему ИИ',
  middleware: [requireEmployee] as const,
  responses: {
    200: { description: 'Мой ИИ', content: { 'application/json': { schema: AiMine } } },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

export const mineHandler =
  (deps: ApiDeps): RouteHandler<typeof mineRoute, AppEnv> =>
  async (c) => {
    const { userId } = c.get('session')!;
    const { subject, roleId } = c.get('access')!;
    const ctx = orgContextOf(c);
    const [platform, t, own] = await Promise.all([
      aiPlatformSettings(deps.db),
      textsOf(deps),
      withOrgContext(deps.db, ctx, async (tx) => ({
        policy: await getOrgPolicy(tx, ctx.orgId),
        mode: await aiFastOf(tx, subject.employeeId),
        waiting: await waitingAiProposals(tx, deps.clock.now()),
        connections: await listAiConnections(tx, { userId }),
        written: await aiWrittenSince(tx, aiDayStart(bishkekDate(deps.clock.now()))),
      })),
    ]);
    const { policy, mode } = own;
    // Закрытую подписку раньше остановил общий сторож.
    const stop = aiStop({
      platformOn: platform.enabled,
      subClosed: false,
      orgOn: policy?.aiEnabled ?? false,
      subject,
    });
    const state = {
      subject,
      roleId,
      access: policy?.aiAccess ?? {},
      acts: policy?.aiActs ?? {},
      featureOn: (f: keyof NonNullable<typeof policy>['features']) => policy?.features[f] ?? false,
    };
    const found = AI_SECTIONS.map((id) => ({
      id,
      stop: aiSectionStop(state, id),
    }));
    const acts = AI_ACTIONS.map((id) => ({
      id,
      section: AI_ACTION_RULES[id].section,
      stop: aiActionStop(state, id),
    }));
    const needed = new Set<PermissionId>();
    for (const { stop } of [...found, ...acts]) {
      if (stop?.why === 'no_right') needed.add(stop.permission);
      if (stop?.why === 'act_right') stop.permissions.forEach((p) => needed.add(p));
    }
    const names = await permissionNames(deps.db, needed);
    const text = (stop: AiActionStop | null, section: string, act?: AiAction) =>
      stop && sectionStopText(stop, section, t, names, act);
    return c.json(
      {
        url: mcpResource(deps),
        test: isTestStand(deps),
        stop: stop && t(AI_STOP_KEYS[stop]),
        fast: (policy?.aiFast ?? false) && mode.fast,
        fastAllowed: policy?.aiFast ?? false,
        sections: found.map((s) => ({
          id: s.id,
          read: text(s.stop, s.id),
        })),
        acts: acts.map((a) => ({
          id: a.id,
          why: text(a.stop, a.section, a.id),
          closed: a.stop?.why === 'act_closed',
        })),
        today: { written: own.written, max: policy?.aiDayLimit ?? AI_DAY_LIMIT },
        waiting: own.waiting.map((p) => ({
          id: p.id,
          kind: p.kind,
          title: p.title,
          send: p.state === 'text',
          till: bishkekDate(p.expiresAt),
        })),
        connections: own.connections.map((r) => connectionOf(r, userId)),
      },
      200,
    );
  };

export const modeRoute = createRoute({
  method: 'put',
  path: '/ai/mine/mode',
  tags,
  summary: '«Режим изменений» моего ИИ: «Просить подтверждение» или «Делать сразу»',
  middleware: [requireEmployee] as const,
  request: { body: { required: true, content: { 'application/json': { schema: AiMineMode } } } },
  responses: {
    200: { description: 'Режим сохранён', content: { 'application/json': { schema: AiMineMode } } },
    400: { description: 'Неверные данные', content: error },
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Подключение ИИ выключено, нет права или владелец не разрешил «Делать сразу»',
      content: error,
    },
  },
});

export const modeHandler =
  (deps: ApiDeps): RouteHandler<typeof modeRoute, AppEnv> =>
  async (c) => {
    const { fast } = c.req.valid('json');
    const { subject } = c.get('access')!;
    const ctx = orgContextOf(c);
    const platform = await aiPlatformSettings(deps.db);
    await withOrgContext(deps.db, ctx, async (tx) => {
      // Настройки — первыми: запрет владельца в ту же секунду снимет режим и у этого сотрудника.
      await lockOrgSettings(tx, ctx.orgId);
      const policy = await getOrgPolicy(tx, ctx.orgId);
      const stop = aiStop({
        platformOn: platform.enabled,
        subClosed: false,
        orgOn: policy?.aiEnabled ?? false,
        subject,
      });
      // Вернуть себе «Просить подтверждение» можно всегда, и когда ИИ выключен.
      if (fast && (stop || !policy?.aiFast)) {
        apiFail(403, 'ai_fast', 'Владелец организации не разрешил этот режим');
      }
      await lockEmployee(tx, subject.employeeId);
      const mode = await aiFastOf(tx, subject.employeeId);
      if (mode.fast === fast) return;
      await updateWithHistory(tx, {
        table: schema.employees,
        entity: 'employee',
        id: subject.employeeId,
        version: mode.version,
        patch: { aiFast: fast },
      });
    });
    return c.json({ fast }, 200);
  };
