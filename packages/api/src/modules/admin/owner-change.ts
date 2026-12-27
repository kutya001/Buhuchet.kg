import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import { hashPassword } from '@buhuchet/adapters/password';
import { newTemporaryPassword } from '@buhuchet/adapters/tokens';
import {
  closeOwnerAccess,
  createEmployee,
  employeeWork,
  endUserSessions,
  lockDmLinks,
  lockDmTokens,
  lockEmployee,
  orgRoleOptions,
  ownerChangeOrg,
  ownerChangePeople,
  hasTemporaryPassword,
  ownerIssued,
  setOrgHead,
  setTemporaryPassword,
  phoneCodeList,
  revokeDmLink,
  revokeDmToken,
  roleAccess,
  schema,
  telegramChat,
  transferEmployeeWork,
  uniqueViolation,
  updateWithHistory,
  withOrgContext,
  writeHistory,
  type OwnerIssued,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  displayName,
  isValidLogin,
  normalizeLogin,
  ownerChangeHistoryText,
  RecordChangedError,
  RecordNotFoundError,
} from '@buhuchet/domain';
import {
  ApiError,
  OwnerChanged,
  OwnerChangeInfo,
  OwnerChangeRequest,
  Uuid,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';
import { checkPhone } from '../staff/create';
import { endSubstitutionsOfBlocked } from '../staff/substitutions';
import { putBell } from '../telegram/bell';
import { botText, sendNow } from '../telegram/bot';

/*
 * Админка → «Организации» → «Сменить владельца» (доработки 25.12.2026, В1–В11; прототип
 * admin/owner-change.js). Единственное место, где меняется роль владельца: действия «Сотрудников» её не
 * трогают (`staffActionRefusal`). Только администратор платформы; у демо-организации — нельзя. Организация
 * может быть заблокирована или без подписки: смена от этого не зависит.
 */

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы или запрос с другого сайта', content: error },
} as const;

const DEMO = 'У демо-организации владелец не меняется';

export const ownerChangeInfoRoute = createRoute({
  method: 'get',
  path: '/admin/organizations/{id}/owner',
  tags: ['admin'],
  summary: 'Данные окна «Сменить владельца»',
  middleware: [requirePlatformAdmin] as const,
  request: { params: z.object({ id: Uuid }) },
  responses: {
    200: {
      description: 'Нынешний владелец, сотрудники, роли и что перейдёт новому',
      content: { 'application/json': { schema: OwnerChangeInfo } },
    },
    ...denied,
    404: { description: 'Такой организации нет', content: error },
    409: { description: 'Демо-организация (`owner_demo_org`)', content: error },
  },
});

export const changeOwnerRoute = createRoute({
  method: 'post',
  path: '/admin/organizations/{id}/owner',
  tags: ['admin'],
  summary: 'Сменить владельца организации',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: z.object({ id: Uuid }),
    body: { required: true, content: { 'application/json': { schema: OwnerChangeRequest } } },
  },
  responses: {
    200: {
      description:
        'Владелец сменён; временный пароль нового человека или сотрудника без своего пароля показывается один раз. Сеансы и подключения ИИ прежнего и нового владельца закрыты',
      content: { 'application/json': { schema: OwnerChanged } },
    },
    400: {
      description: 'Неверные данные, логин занят, нет такой роли',
      content: error,
    },
    ...denied,
    ...versionedSaveResponses,
    409: {
      description:
        'Организация, владелец или сотрудник изменились (`record_changed`); демо-организация (`owner_demo_org`)',
      content: error,
    },
  },
});

export function ownerChangeInfoHandler(
  deps: ApiDeps,
): RouteHandler<typeof ownerChangeInfoRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const now = deps.clock.now();
    const ctx = { orgId: id, userId: c.get('session')!.userId };
    const info = await withOrgContext(deps.db, ctx, async (tx) => {
      const org = await ownerChangeOrg(tx, id);
      if (!org) throw new RecordNotFoundError('organization', id);
      if (org.isDemo) apiFail(409, 'owner_demo_org', DEMO);
      const people = await ownerChangePeople(tx);
      const owner = people.find((p) => p.isOwner);
      if (!owner) throw new RecordNotFoundError('employee', id);
      const issued = await ownerIssued(tx, owner.userId, { now, today: bishkekDate(now) });
      return {
        org,
        owner,
        staff: people.filter((p) => p.active && !p.isOwner),
        roles: await orgRoleOptions(tx),
        held: await employeeWork(tx, owner.employeeId, bishkekDate(now)),
        issued: { tokens: issued.tokens.length, links: issued.links.length },
        phoneCodes: await phoneCodeList(tx),
      };
    });
    return c.json(OwnerChangeInfo.parse(info), 200);
  };
}

export function changeOwnerHandler(deps: ApiDeps): RouteHandler<typeof changeOwnerRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = { orgId: id, userId: c.get('session')!.userId };
    const now = deps.clock.now();
    const login = body.next.kind === 'new' ? normalizeLogin(body.next.login) : null;
    if (login !== null && !isValidLogin(login)) {
      apiFail(400, 'invalid_login', 'Латиница, цифры, точка, дефис; от 3 символов');
    }
    // Хеш — до транзакции; сотруднику со своим паролем он не понадобится.
    const temporaryPassword = newTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    try {
      const done = await withOrgContext(deps.db, ctx, (tx) =>
        changeOwner(deps, tx, id, body, { now, login, passwordHash, me: ctx.userId }),
      );
      await notifyOwnerChanged(deps, ctx, done, now);
      return c.json(
        {
          fullName: done.next.fullName,
          login: done.next.login,
          temporaryPassword: done.passwordIssued ? temporaryPassword : null,
        },
        200,
      );
    } catch (err) {
      if (uniqueViolation(err) === 'users_login_unique') {
        apiFail(400, 'login_taken', 'Такой логин уже занят на платформе');
      }
      throw err;
    }
  };
}

interface Changed {
  orgName: string;
  previousUserId: string;
  next: { fullName: string; login: string };
  /** Владельцем стал сотрудник — ему тоже сообщение; новому человеку писать ещё некуда. */
  nextUserId: string | null;
  /** Новому владельцу выдан временный пароль. */
  passwordIssued: boolean;
}

/** Вся смена — одной транзакцией: или всё, или ничего; владелец всё время ровно один (В8). */
async function changeOwner(
  deps: ApiDeps,
  tx: Tx,
  orgId: string,
  body: OwnerChangeRequest,
  o: { now: Date; login: string | null; passwordHash: string; me: string },
): Promise<Changed> {
  // Строка организации — первой: две смены идут по очереди, вторая увидит уже другого владельца.
  const org = await ownerChangeOrg(tx, orgId, { lock: true });
  if (!org) throw new RecordNotFoundError('organization', orgId);
  if (org.isDemo) apiFail(409, 'owner_demo_org', DEMO);
  if (org.version !== body.orgVersion) {
    throw new RecordChangedError('organization', orgId, org.version);
  }
  const wanted = [
    body.owner.employeeId,
    ...(body.next.kind === 'employee' ? [body.next.employeeId] : []),
  ];
  for (const id of [...wanted].sort()) await lockEmployee(tx, id);
  const people = await ownerChangePeople(tx);
  const fresh = (ref: { employeeId: string; version: number }, owner: boolean) => {
    const p = people.find((x) => x.employeeId === ref.employeeId);
    if (!p) throw new RecordNotFoundError('employee', ref.employeeId);
    if (p.version !== ref.version || p.isOwner !== owner || (!owner && !p.active)) {
      throw new RecordChangedError('employee', p.employeeId, p.version);
    }
    return p;
  };
  const previous = fresh(body.owner, true);
  const staff = body.next.kind === 'employee' ? fresh(body.next, false) : null;
  const role = await roleAccess(tx, body.previous.roleId);
  if (!role || role.isOwner) apiFail(400, 'role_not_found', 'Нет такой роли');
  const off = body.previous.mode === 'off';

  // Доступы — до отключения: причина закрытия подключений ИИ должна быть «Сменился владелец».
  const closed = { sessions: 0, ai: 0, proposals: 0 };
  for (const p of staff ? [previous, staff] : [previous]) {
    const access = await closeOwnerAccess(tx, p.userId);
    closed.sessions += await endUserSessions(tx, p.userId, 'owner_changed');
    closed.ai += access.ai;
    closed.proposals += access.proposals;
  }
  // Временный пароль сотрудника видел тот, кто его выдал, — обычно сам прежний владелец: с ним он вошёл
  // бы под новым. Такой пароль меняется, новый увидит только администратор.
  const reissue = staff !== null && (await hasTemporaryPassword(tx, staff.userId));
  if (reissue)
    await setTemporaryPassword(tx, { userId: staff.userId, passwordHash: o.passwordHash });

  await lockDmTokens(tx, orgId);
  await lockDmLinks(tx, orgId);
  const issued = await ownerIssued(tx, previous.userId, { now: o.now, today: bishkekDate(o.now) });
  if (issued.tokens.length !== body.issued.tokens || issued.links.length !== body.issued.links) {
    throw new RecordChangedError('organization', orgId, org.version);
  }
  const revoked: OwnerIssued = body.revokeIssued ? issued : { tokens: [], links: [] };
  await revokeIssued(tx, revoked);

  let next: { employeeId: string; fullName: string; login: string };
  if (body.next.kind === 'new') {
    const fullName = body.next.fullName.replace(/\s+/g, ' ');
    const employeeId = await createEmployee(tx, {
      fullName,
      shortName: displayName(undefined, fullName),
      login: o.login!,
      passwordHash: o.passwordHash,
      phone: await checkPhone(tx, body.next.phone),
      role: { id: previous.roleId, name: previous.role },
    });
    next = { employeeId, fullName, login: o.login! };
  } else {
    next = staff!;
  }

  const today = bishkekDate(o.now);
  const held = off ? await employeeWork(tx, previous.employeeId, today) : null;
  if (held) await transferEmployeeWork(tx, previous.employeeId, next.employeeId, today);

  const reason = ownerChangeHistoryText({
    from: previous,
    to: next,
    reason: body.reason.replace(/\s+/g, ' '),
    mode: body.previous.mode,
    roleName: role.name,
    held,
    ...closed,
    tokens: revoked.tokens.length,
    links: revoked.links.length,
  });
  await updateWithHistory(tx, {
    table: schema.employees,
    entity: 'employee',
    id: previous.employeeId,
    version: previous.version,
    patch: { roleId: role.id, ...(off ? { active: false } : {}) },
    changes: [{ field: 'roleName', from: previous.role, to: role.name }],
    reason,
  });
  if (off) {
    await endSubstitutionsOfBlocked(
      deps,
      tx,
      {
        id: previous.employeeId,
        userId: previous.userId,
        shortName: displayName(undefined, previous.fullName),
      },
      o.me,
    );
  }
  if (staff) {
    await updateWithHistory(tx, {
      table: schema.employees,
      entity: 'employee',
      id: staff.employeeId,
      version: staff.version,
      patch: { roleId: previous.roleId },
      changes: [{ field: 'roleName', from: staff.role, to: previous.role }],
      reason: `${reason}. Прежняя роль: ${staff.role}`,
    });
  } else {
    await writeHistory(tx, {
      entity: 'employee',
      entityId: next.employeeId,
      action: 'update',
      changes: [],
      reason,
    });
  }
  await writeHistory(tx, {
    entity: 'organization',
    entityId: orgId,
    action: 'update',
    changes: [{ field: 'ownerLogin', from: previous.login, to: next.login }],
    reason,
  });
  if (body.setHead) {
    await setOrgHead(tx, orgId, org.head, next.fullName);
  }
  return {
    orgName: org.name,
    previousUserId: previous.userId,
    next: { fullName: next.fullName, login: next.login },
    nextUserId: staff?.userId ?? null,
    passwordIssued: !staff || reissue,
  };
}

/** «Отозвать токены и ссылки, выданные прежним владельцем» — каждый с записью в свою историю. */
async function revokeIssued(tx: Tx, issued: OwnerIssued): Promise<void> {
  const why = 'Отозван при смене владельца организации';
  for (const k of issued.tokens) {
    await revokeDmToken(tx, k.id);
    await writeHistory(tx, {
      entity: 'dm_token',
      entityId: k.id,
      action: 'dm_revoke',
      changes: [
        { field: 'name', to: k.name },
        { field: 'prefix', to: k.prefix },
      ],
      reason: why,
    });
  }
  for (const k of issued.links) {
    await revokeDmLink(tx, k.id);
    await writeHistory(tx, {
      entity: 'dm_link',
      entityId: k.id,
      action: 'dm_revoke',
      contractorId: k.contractorId,
      changes: [{ field: 'name', to: k.name }],
      reason: why,
    });
  }
}

/**
 * Сообщения после смены (В9): прежнему владельцу — всегда, это защита от смены обманом; новому — если он был
 * сотрудником. Telegram и колокольчик. Смена уже записана: сбой сообщения — в журнал сервера, а не ошибка.
 */
async function notifyOwnerChanged(
  deps: ApiDeps,
  ctx: { orgId: string; userId: string },
  done: Changed,
  now: Date,
): Promise<void> {
  const to = [
    { userId: done.previousUserId, key: 'tgOwnerOld' as const },
    ...(done.nextUserId ? [{ userId: done.nextUserId, key: 'tgOwnerNew' as const }] : []),
  ];
  for (const { userId, key } of to) {
    try {
      const text = await botText(deps, key, {
        организация: done.orgName,
        новый: done.next.fullName,
      });
      await withOrgContext(deps.db, ctx, (tx) =>
        putBell(
          tx,
          [
            {
              userId,
              kind: 'other',
              event: 'owner_changed',
              text,
              eventKey: `owner_changed:${now.toISOString()}`,
            },
          ],
          now,
        ),
      );
      const chat = await telegramChat(deps.db, userId);
      if (chat) {
        await sendNow(
          deps,
          chat.chatId,
          text,
          'owner_changed',
          {},
          { userId, kind: 'owner_changed' },
        );
      }
    } catch (err) {
      deps.logger.error({ err, userId }, 'смена владельца: сообщение не отправлено');
    }
  }
}
