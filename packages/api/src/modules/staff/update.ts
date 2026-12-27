import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  endUserSessions,
  getEmployee,
  lockEmployee,
  roleAccess,
  schema,
  updateWithHistory,
  withOrgContext,
  type Tx,
} from '@buhuchet/db';
import {
  displayNameManual,
  RecordChangedError,
  RecordNotFoundError,
  shortName,
  staffActionRefusal,
  type HistoryChange,
  type StaffActor,
} from '@buhuchet/domain';
import { Employee, EmployeeVersionRequest, UpdateEmployeeRequest, Uuid } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { checkDisplayName, checkFullName, checkPhone } from './create';
import { checkNothingHeld } from './handover';
import { endSubstitutionsOfBlocked } from './substitutions';
import { employeeOut, error, refuse, staffActor } from './employees';

const { employees } = schema;

/**
 * Сотрудник для правки: запись заблокирована до конца транзакции, версия совпадает с той, что видел
 * пользователь, — иначе 404 или 409 до проверки правил. Права его роли — для проверки правил.
 */
async function employeeForChange(tx: Tx, id: string, version: number) {
  if (!(await lockEmployee(tx, id))) throw new RecordNotFoundError('employee', id);
  const employee = (await getEmployee(tx, id))!;
  if (employee.version !== version) {
    throw new RecordChangedError('employee', id, employee.version);
  }
  const role = (await roleAccess(tx, employee.role.id))!;
  return { employee, target: { employeeId: id, role } };
}

export const updateEmployeeRoute = createRoute({
  method: 'patch',
  path: '/staff/{id}',
  tags: ['staff'],
  summary: 'Изменить сотрудника: ФИО, отображаемое имя, телефон, роль',
  middleware: [requirePermission('staff')] as const,
  request: {
    params: z.object({ id: Uuid }),
    body: { required: true, content: { 'application/json': { schema: UpdateEmployeeRequest } } },
  },
  responses: {
    200: {
      description: 'Сотрудник после правки',
      content: { 'application/json': { schema: Employee } },
    },
    400: {
      description:
        'Неверные данные, отображаемое имя не 2–40 знаков или уже у другого сотрудника, нет такой роли',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права или правка запрещена правилами ролей', content: error },
    ...versionedSaveResponses,
  },
});

/**
 * Правка сотрудника: ФИО, отображаемое имя и телефон, «Сменить роль» (прототип modules/staff.js,
 * empEditDlg и empActions). Отображаемое имя, не заданное вручную, при новом ФИО меняется вместе с
 * ним, если в запросе его нет (прототип v74 bindShort). Свою роль,
 * роль с правами, которые выдаёт только владелец, и роль шире своей меняет владелец
 * (`staffActionRefusal`). Новая роль действует со следующего запроса сотрудника: права загружаются
 * при каждом запросе.
 */
export function updateEmployeeHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateEmployeeRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const actor = staffActor(c);
    const fullName = body.fullName === undefined ? undefined : checkFullName(body.fullName);
    const updated = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const { employee, target } = await employeeForChange(tx, id, body.version);
      const patch: Partial<typeof employees.$inferInsert> = {};
      const changes: HistoryChange[] = [];
      if (fullName !== undefined && fullName !== employee.fullName) patch.fullName = fullName;
      const newFullName = patch.fullName ?? employee.fullName;
      const followsFullName =
        patch.fullName !== undefined && !displayNameManual(employee.shortName, employee.fullName);
      if (body.shortName !== undefined || followsFullName) {
        const short = await checkDisplayName(
          tx,
          body.shortName ?? shortName(newFullName),
          newFullName,
          id,
          body.shortName !== undefined,
        );
        if (short !== employee.shortName) patch.shortName = short;
      }
      if (body.phone !== undefined) {
        const phone = await checkPhone(tx, body.phone);
        if (phone !== employee.phone) patch.phone = phone;
      }
      if (Object.keys(patch).length > 0) {
        const refusal = staffActionRefusal(actor, target, 'edit');
        if (refusal) refuse(refusal, 'edit');
      }
      if (body.roleId !== undefined && body.roleId !== employee.role.id) {
        const role = await roleAccess(tx, body.roleId);
        if (!role) apiFail(400, 'role_not_found', 'Нет такой роли');
        const refusal = staffActionRefusal(actor, target, 'changeRole', role);
        if (refusal) refuse(refusal, 'changeRole');
        patch.roleId = role.id;
        changes.push({ field: 'roleName', from: employee.role.name, to: role.name });
      }
      await updateWithHistory(tx, {
        table: employees,
        entity: 'employee',
        id,
        version: body.version,
        patch,
        changes,
      });
      return employeeOut(tx, actor, (await getEmployee(tx, id))!);
    });
    return c.json(updated, 200);
  };
}

/** Заблокировать или разблокировать: одна и та же правка `active` с разными правилами. */
async function setActive(
  deps: ApiDeps,
  tx: Tx,
  actor: StaffActor,
  id: string,
  version: number,
  active: boolean,
  me: string,
): Promise<Employee> {
  const { employee, target } = await employeeForChange(tx, id, version);
  const action = active ? 'unblock' : 'block';
  const refusal = staffActionRefusal(actor, target, action);
  if (refusal) refuse(refusal, action);
  if (!active) await checkNothingHeld(deps, tx, id);
  await updateWithHistory(tx, {
    table: employees,
    entity: 'employee',
    id,
    version,
    patch: { active },
  });
  // Заблокированный не входит: сеансы закрываются сразу, а не при следующем запросе.
  if (!active) {
    await endUserSessions(tx, employee.userId);
    await endSubstitutionsOfBlocked(deps, tx, employee, me);
  }
  return employeeOut(tx, actor, (await getEmployee(tx, id))!);
}

const activeRoute = (action: 'block' | 'unblock') =>
  createRoute({
    method: 'post',
    path: `/staff/{id}/${action}`,
    tags: ['staff'],
    summary:
      action === 'block'
        ? 'Заблокировать сотрудника: не входит, сеансы закрыты'
        : 'Разблокировать сотрудника',
    middleware: [requirePermission('staff')] as const,
    request: {
      params: z.object({ id: Uuid }),
      body: { required: true, content: { 'application/json': { schema: EmployeeVersionRequest } } },
    },
    responses: {
      200: {
        description: 'Сотрудник после правки',
        content: { 'application/json': { schema: Employee } },
      },
      401: { description: 'Нет входа', content: error },
      403: {
        description:
          'Нет права, это владелец, вы сами или у сотрудника права, которые выдаёт только владелец',
        content: error,
      },
      ...versionedSaveResponses,
      409: {
        description:
          'Сотрудника изменили (`record_changed`) или при блокировке за ним есть дела (`handover_needed`)',
        content: error,
      },
    },
  });

export const blockEmployeeRoute = activeRoute('block');
export const unblockEmployeeRoute = activeRoute('unblock');

/**
 * «Заблокировать» (прототип modules/staff.js, blockDlg): сотрудник не входит, его сеансы закрыты,
 * история сохраняется. Пока за ним что-то числится — отказ: сначала «Передать дела» (версия 223, П3).
 */
export function blockEmployeeHandler(
  deps: ApiDeps,
): RouteHandler<typeof blockEmployeeRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    const employee = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      setActive(deps, tx, staffActor(c), id, version, false, orgContextOf(c).userId!),
    );
    return c.json(employee, 200);
  };
}

/** «Разблокировать»: сотрудник снова входит своим паролем. */
export function unblockEmployeeHandler(
  deps: ApiDeps,
): RouteHandler<typeof unblockEmployeeRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    const employee = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      setActive(deps, tx, staffActor(c), id, version, true, orgContextOf(c).userId!),
    );
    return c.json(employee, 200);
  };
}
