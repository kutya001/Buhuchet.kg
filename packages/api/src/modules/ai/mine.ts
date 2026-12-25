import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  aiFastOf,
  aiPermissionName,
  aiPlatformSettings,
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
  AI_SECTIONS,
  aiCanWriteSection,
  aiSectionStop,
  aiStop,
  bishkekDate,
  type AiSectionStop,
  type PermissionId,
} from '@buhuchet/domain';
import { AiMine, AiMineMode } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireEmployee } from '../../middleware/access';
import { error } from '../org/profile';
import { connectionOf } from './connections';
import { mcpResource } from './oauth';
import { textsOf } from './run-tool';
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
      featureOn: (f: keyof NonNullable<typeof policy>['features']) => policy?.features[f] ?? false,
    };
    const found = AI_SECTIONS.map((id) => ({
      id,
      canWrite: aiCanWriteSection(id),
      read: aiSectionStop(state, id),
      write: aiSectionStop(state, id, true),
    }));
    const needed = new Set<PermissionId>();
    for (const s of found)
      for (const stop of [s.read, s.write])
        if (stop?.why === 'no_right') needed.add(stop.permission);
    const names = new Map(
      await Promise.all(
        [...needed].map(async (p) => [p as string, await aiPermissionName(deps.db, p)] as const),
      ),
    );
    const text = (stop: AiSectionStop | null, id: string) =>
      stop && sectionStopText(stop, id, t, (p) => names.get(p) ?? p);
    return c.json(
      {
        url: mcpResource(deps),
        stop: stop && t(AI_STOP_KEYS[stop]),
        fast: (policy?.aiFast ?? false) && mode.fast,
        fastAllowed: policy?.aiFast ?? false,
        sections: found.map((s) => ({
          id: s.id,
          canWrite: s.canWrite,
          read: text(s.read, s.id),
          write: text(s.write, s.id),
        })),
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
