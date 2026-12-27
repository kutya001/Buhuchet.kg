import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  changeSubstitution,
  closeSubstitutions,
  confirmSubstitution,
  getEmployee,
  getSubstitution,
  handoverTargets,
  insertSubstitution,
  lockEmployees,
  overlapCandidates,
  substitutionApprovers,
  substitutionsOf,
  withOrgContext,
  writeHistory,
  type SubstitutionRow,
  type Tx,
} from '@buhuchet/db';
import {
  formatDateRu,
  hasPermission,
  RecordChangedError,
  RecordNotFoundError,
  SUBSTITUTION_ENDED_EARLY,
  substitutionHistory,
  substitutionOpen,
  substitutionPeriod,
  substitutionProblem,
  substitutionProblemText,
  type IsoDate,
  type SubstitutionFacts,
} from '@buhuchet/domain';
import {
  ChangeSubstitutionRequest,
  CreateSubstitutionRequest,
  DeclineSubstitutionRequest,
  Substitutions,
  SubstitutionVersionRequest,
  Uuid,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { todayOf } from '../contractors/common';
import { noticeStaff, type StaffNotice } from '../telegram/staff-notice';
import { error } from './employees';

/*
 * Заместитель на время отпуска (версия 223, П4; прототип modules/deputy.js). Назначает, подтверждает,
 * меняет и завершает право «Сотрудники и роли»; сам сотрудник — только предлагает на свои дни и отзывает
 * своё предложение. Что видит заместитель, решают даты при каждом запросе (`actingFor`), а не эти методы.
 */

const params = z.object({ id: Uuid });
/** Чья карточка открыта: в ответ — её блок «Замещение». */
const query = z.object({ of: Uuid.optional() });
const answer = {
  description: 'Замещения сотрудника и кого можно выбрать',
  content: { 'application/json': { schema: Substitutions } },
};
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права «Сотрудники и роли», и это не вы сами', content: error },
  404: { description: 'Нет такого сотрудника или замещения', content: error },
};
const refused = {
  400: {
    description:
      '`substitution`: даты не подходят, сотрудник заблокирован, отсутствует сам или уже есть заместитель',
    content: error,
  },
  409: {
    description:
      'Замещение изменили (`record_changed`) или оно уже закончено либо ещё не подтверждено (`substitution_state`)',
    content: error,
  },
};
const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true as const,
  content: { 'application/json': { schema } },
});

export const substitutionsRoute = createRoute({
  method: 'get',
  path: '/staff/{id}/substitutions',
  tags: ['staff'],
  summary: 'Блок «Замещение»: своё или с правом «Сотрудники и роли»',
  request: { params },
  responses: { 200: answer, ...denied },
});

export const createSubstitutionRoute = createRoute({
  method: 'post',
  path: '/staff/{id}/substitutions',
  tags: ['staff'],
  summary: 'Назначить заместителя; `propose` — предложить на свои дни',
  request: { params, body: jsonBody(CreateSubstitutionRequest) },
  responses: { 200: answer, ...denied, 400: refused[400] },
});

export const changeSubstitutionRoute = createRoute({
  method: 'put',
  path: '/staff/substitutions/{id}',
  tags: ['staff'],
  summary: 'Изменить срок назначенного замещения',
  middleware: [requirePermission('staff')] as const,
  request: { params, query, body: jsonBody(ChangeSubstitutionRequest) },
  responses: { 200: answer, ...denied, ...refused },
});

export const confirmSubstitutionRoute = createRoute({
  method: 'post',
  path: '/staff/substitutions/{id}/confirm',
  tags: ['staff'],
  summary: 'Подтвердить предложенное замещение',
  middleware: [requirePermission('staff')] as const,
  request: { params, query, body: jsonBody(SubstitutionVersionRequest) },
  responses: { 200: answer, ...denied, ...refused },
});

export const declineSubstitutionRoute = createRoute({
  method: 'post',
  path: '/staff/substitutions/{id}/decline',
  tags: ['staff'],
  summary: 'Отклонить предложенное замещение с причиной',
  middleware: [requirePermission('staff')] as const,
  request: { params, query, body: jsonBody(DeclineSubstitutionRequest) },
  responses: { 200: answer, ...denied, ...refused },
});

export const endSubstitutionRoute = createRoute({
  method: 'post',
  path: '/staff/substitutions/{id}/end',
  tags: ['staff'],
  summary: 'Завершить раньше срока; своё предложение — отозвать',
  request: { params, query, body: jsonBody(SubstitutionVersionRequest) },
  responses: { 200: answer, ...denied, ...refused },
});

const canManage = (c: Context<AppEnv>) => hasPermission(c.get('access')!.subject, 'staff');
const isSelf = (c: Context<AppEnv>, id: string) => c.get('access')!.subject.employeeId === id;
const forbidden = (): never => apiFail(403, 'forbidden', 'Недостаточно прав');

async function view(tx: Tx, employeeId: string): Promise<Substitutions> {
  const rows = await substitutionsOf(tx, employeeId);
  return Substitutions.parse({ rows, candidates: await handoverTargets(tx, employeeId) });
}

/** Одна и та же строка — в историю обоих сотрудников. */
export async function substitutionLog(tx: Tx, x: SubstitutionFacts, text: string): Promise<void> {
  await writeHistory(
    tx,
    ...[x.absent.id, x.substitute.id].map((entityId) => ({
      entity: 'employee' as const,
      entityId,
      action: 'update' as const,
      changes: [],
      reason: text,
    })),
  );
}

type NoticeKey = 'tgDepOn' | 'tgDepOff' | 'tgDepAsk' | 'tgDepRej';

/** Сообщения о замещении: каждому, кроме того, кто нажал. */
export async function tellSubstitution(
  deps: ApiDeps,
  tx: Tx,
  o: {
    id: string;
    template: NoticeKey;
    x: SubstitutionFacts;
    to: readonly string[];
    me: string;
    reason?: string;
    /** Открыть карточку сотрудника (кто подтверждает); остальным — «Мой профиль». */
    card?: string;
  },
): Promise<void> {
  const at = deps.clock.now().getTime();
  const notices = [...new Set(o.to)]
    .filter((userId) => userId !== o.me)
    .map((userId): StaffNotice => ({
      userId,
      kind: 'stand_in',
      template: o.template,
      values: {
        сотрудник: o.x.absent.shortName,
        заместитель: o.x.substitute.shortName,
        с: formatDateRu(o.x.from),
        по: formatDateRu(o.x.to),
        причина: o.reason ?? '',
      },
      eventKey: `stand_in:${o.id}:${o.template}:${at}`,
      target: o.card ? { kind: 'employee', id: o.card } : { kind: 'profile', id: 'me' },
    }));
  await noticeStaff(deps, tx, notices);
}

/** Проверка дат и пересечений под замком обоих сотрудников; отказ — у поля окна. */
async function checked(
  tx: Tx,
  v: { absentId: string; substituteId: string; from: IsoDate; to: IsoDate },
  except: string | null,
  today: IsoDate,
) {
  const people = await lockEmployees(tx, [v.absentId, v.substituteId]);
  const absent = people.get(v.absentId);
  const substitute = people.get(v.substituteId);
  if (!absent) throw new RecordNotFoundError('employee', v.absentId);
  if (!substitute) {
    apiFail(400, 'substitution', 'Выберите сотрудника', {
      field: 'substituteId',
      variant: 'who',
    });
  }
  if (!absent.active)
    apiFail(400, 'substitution', 'Сотрудник заблокирован', {
      field: 'from',
      variant: 'blocked',
    });
  const problem = substitutionProblem(
    {
      absent: { id: v.absentId, shortName: absent.shortName },
      substitute: { id: v.substituteId, ...substitute },
      from: v.from,
      to: v.to,
    },
    await overlapCandidates(tx, [v.absentId, v.substituteId], except),
    today,
  );
  if (problem) {
    apiFail(400, 'substitution', substitutionProblemText(problem), {
      ...problem,
      variant: problem.code === 'taken' && problem.proposed ? 'proposed' : problem.code,
    });
  }
  return {
    absent: { id: v.absentId, ...absent },
    substitute: { id: v.substituteId, ...substitute },
  };
}

/** Замещение под замком: та же версия и ещё открыто в нужном состоянии. */
async function openRow(
  tx: Tx,
  id: string,
  version: number,
  today: IsoDate,
  status?: SubstitutionRow['status'],
): Promise<SubstitutionRow> {
  const x = await getSubstitution(tx, id);
  if (!x) throw new RecordNotFoundError('substitution', id);
  if (x.version !== version) throw new RecordChangedError('substitution', id, x.version);
  if (!substitutionOpen(x, today) || (status && x.status !== status)) {
    apiFail(409, 'substitution_state', 'Замещение уже закончено или изменено: обновите страницу');
  }
  return x;
}

export function substitutionsHandler(
  deps: ApiDeps,
): RouteHandler<typeof substitutionsRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    if (!canManage(c) && !isSelf(c, id)) forbidden();
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      if (!(await getEmployee(tx, id))) throw new RecordNotFoundError('employee', id);
      return view(tx, id);
    });
    return c.json(body, 200);
  };
}

export function createSubstitutionHandler(
  deps: ApiDeps,
): RouteHandler<typeof createSubstitutionRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { substituteId, from, to, note, propose } = c.req.valid('json');
    if (propose ? !isSelf(c, id) : !canManage(c)) forbidden();
    const { userId } = orgContextOf(c);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const p = await checked(tx, { absentId: id, substituteId, from, to }, null, todayOf(deps));
      const x: SubstitutionFacts = { ...p, from, to, status: propose ? 'proposed' : 'active' };
      const sid = await insertSubstitution(tx, {
        absentId: id,
        substituteId,
        from,
        to,
        note,
        proposed: propose,
      });
      await substitutionLog(tx, x, substitutionHistory(propose ? 'proposed' : 'assigned', x, note));
      await tellSubstitution(deps, tx, {
        id: sid,
        x,
        me: userId!,
        ...(propose
          ? { template: 'tgDepAsk', to: await substitutionApprovers(tx), card: id }
          : { template: 'tgDepOn', to: [p.substitute.userId, p.absent.userId] }),
      });
      return view(tx, id);
    });
    return c.json(body, 200);
  };
}

/**
 * Чью карточку отдать после действия: открыта могла быть карточка любого из двоих. Карточка заместителя —
 * только с правом «Сотрудники и роли»: у него бывают и другие замещения, с примечаниями.
 */
const viewOf = (c: Context<AppEnv>, tx: Tx, x: SubstitutionRow, of: string | undefined) =>
  view(tx, of === x.substitute.id && canManage(c) ? x.substitute.id : x.absent.id);

export function changeSubstitutionHandler(
  deps: ApiDeps,
): RouteHandler<typeof changeSubstitutionRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { from, to, note, version } = c.req.valid('json');
    const { userId } = orgContextOf(c);
    const today = todayOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const was = await openRow(tx, id, version, today, 'active');
      const ids = { absentId: was.absent.id, substituteId: was.substitute.id };
      const p = await checked(tx, { ...ids, from, to }, id, today);
      await changeSubstitution(tx, id, { from, to, note });
      const x: SubstitutionFacts = { ...p, from, to, status: 'active' };
      await substitutionLog(
        tx,
        x,
        `Срок замещения: ${substitutionPeriod(was)} → ${substitutionPeriod(x)} (${x.substitute.shortName} замещает ${x.absent.shortName})`,
      );
      await tellSubstitution(deps, tx, {
        id,
        template: 'tgDepOn',
        x,
        to: [p.substitute.userId, p.absent.userId],
        me: userId!,
      });
      return viewOf(c, tx, was, c.req.valid('query').of);
    });
    return c.json(body, 200);
  };
}

export function confirmSubstitutionHandler(
  deps: ApiDeps,
): RouteHandler<typeof confirmSubstitutionRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    const { userId } = orgContextOf(c);
    const today = todayOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const x = await openRow(tx, id, version, today, 'proposed');
      const ids = { absentId: x.absent.id, substituteId: x.substitute.id };
      const p = await checked(tx, { ...ids, from: x.from, to: x.to }, id, today);
      await confirmSubstitution(tx, id);
      await substitutionLog(tx, x, substitutionHistory('confirmed', x));
      await tellSubstitution(deps, tx, {
        id,
        template: 'tgDepOn',
        x,
        to: [p.substitute.userId, p.absent.userId],
        me: userId!,
      });
      return viewOf(c, tx, x, c.req.valid('query').of);
    });
    return c.json(body, 200);
  };
}

export function declineSubstitutionHandler(
  deps: ApiDeps,
): RouteHandler<typeof declineSubstitutionRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, reason } = c.req.valid('json');
    const { userId } = orgContextOf(c);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const x = await openRow(tx, id, version, todayOf(deps), 'proposed');
      const people = await lockEmployees(tx, [x.absent.id]);
      await closeSubstitutions(tx, [id], { status: 'declined', reason });
      await substitutionLog(tx, x, substitutionHistory('declined', x, reason));
      await tellSubstitution(deps, tx, {
        id,
        template: 'tgDepRej',
        x,
        to: [people.get(x.absent.id)!.userId],
        me: userId!,
        reason,
      });
      return viewOf(c, tx, x, c.req.valid('query').of);
    });
    return c.json(body, 200);
  };
}

export function endSubstitutionHandler(
  deps: ApiDeps,
): RouteHandler<typeof endSubstitutionRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    const { userId } = orgContextOf(c);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const seen = await getSubstitution(tx, id);
      // Чужого замещения сотрудник без права не видит — для него его нет.
      const own = !!seen && isSelf(c, seen.absent.id);
      if (!canManage(c) && !own) throw new RecordNotFoundError('substitution', id);
      const x = await openRow(tx, id, version, todayOf(deps));
      const recalled = x.status === 'proposed';
      if (!recalled && !canManage(c)) forbidden();
      const reason = recalled ? 'Отозвано' : SUBSTITUTION_ENDED_EARLY;
      await closeSubstitutions(tx, [id], { status: 'ended', reason });
      await substitutionLog(
        tx,
        x,
        recalled ? substitutionHistory('recalled', x) : substitutionHistory('ended', x, reason),
      );
      if (!recalled) {
        const people = await lockEmployees(tx, [x.absent.id, x.substitute.id]);
        await tellSubstitution(deps, tx, {
          id,
          template: 'tgDepOff',
          x,
          to: [...people.values()].map((p) => p.userId),
          me: userId!,
          reason,
        });
      }
      return viewOf(c, tx, x, c.req.valid('query').of);
    });
    return c.json(body, 200);
  };
}

/**
 * Сотрудника заблокировали: его замещения с обеих сторон заканчиваются, назначивший и второй сотрудник
 * узнают (прототип `depBlocked`). В транзакции блокировки.
 */
export async function endSubstitutionsOfBlocked(
  deps: ApiDeps,
  tx: Tx,
  blocked: { id: string; userId: string; shortName: string },
  me: string,
): Promise<void> {
  const today = todayOf(deps);
  const open = (await overlapCandidates(tx, [blocked.id], null)).filter((x) =>
    substitutionOpen(x, today),
  );
  if (!open.length) return;
  const reason = `${blocked.shortName} заблокирован`;
  await closeSubstitutions(
    tx,
    open.map((x) => x.id),
    { status: 'ended', reason },
  );
  const people = await lockEmployees(
    tx,
    open.flatMap((x) => [x.absent.id, x.substitute.id]),
  );
  for (const x of open) {
    await substitutionLog(tx, x, substitutionHistory('ended', x, reason));
    // Своё неподтверждённое предложение закрывается вместе с сотрудником: сообщать некому.
    if (x.status === 'proposed' && x.absent.id === blocked.id) continue;
    await tellSubstitution(deps, tx, {
      id: x.id,
      template: 'tgDepOff',
      x,
      to: [
        x.assignedBy ?? x.createdBy,
        people.get(x.absent.id)!.userId,
        people.get(x.substitute.id)!.userId,
      ].filter((u) => u !== blocked.userId),
      me,
      reason,
    });
  }
}
