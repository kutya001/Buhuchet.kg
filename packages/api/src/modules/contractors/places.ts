import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  lockContractor,
  placeContext,
  placePastPreview,
  savePlace,
  withOrgContext,
} from '@buhuchet/db';
import { periodFull, placeProblem, type ReportPeriod } from '@buhuchet/domain';
import {
  ContractorPlacePast,
  ContractorPlacePastQuery,
  ContractorPlaceSaved,
  SaveContractorPlaceRequest,
  Uuid,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { notFound } from './card';
import { error, scopeSqlOf, subjectOf, todayOf, translateOf } from './common';

/*
 * Места учёта контрагента (доработки 11.12.2026, места учёта, П1, П3; прототип v208 `cp-places.js` `plDlg`):
 * «Добавить место учёта» и «Место учёта» → «Сохранить». Право — «Создавать и изменять контрагентов» с областью
 * (решение заказчика, вопрос 5 плана); у разового и архивного контрагента мест не меняют.
 */

const responses = {
  200: {
    description:
      'Место сохранено; отчёты места созданы, несданные вне срока действия или снятых видов — «Не требуется»',
    content: { 'application/json': { schema: ContractorPlaceSaved } },
  },
  400: {
    description:
      'Неверные данные: нет УГНС, УГНС основное или другого действующего места, нет месяца, «по» раньше «с», вид не назначен или не сдаётся по месту учёта, разовый контрагент',
    content: error,
  },
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права «Создавать и изменять контрагентов»', content: error },
  ...versionedSaveResponses,
  404: {
    description: 'Нет такого контрагента (места) или он вне области сотрудника',
    content: error,
  },
  409: {
    description: 'Место изменено другим пользователем или контрагент в архиве',
    content: error,
  },
} as const;

const body = {
  required: true,
  content: { 'application/json': { schema: SaveContractorPlaceRequest } },
} as const;

export const addPlaceRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/places',
  tags: ['contractors'],
  summary: 'Окно «Добавить место учёта»',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: z.object({ id: Uuid }), body },
  responses,
});

export const savePlaceRoute = createRoute({
  method: 'put',
  path: '/contractors/{id}/places/{placeId}',
  tags: ['contractors'],
  summary: 'Окно «Место учёта»: правка и закрытие «по месяц»',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: z.object({ id: Uuid, placeId: Uuid }), body },
  responses,
});

function placeHandler(deps: ApiDeps) {
  return async (
    subject: ReturnType<typeof subjectOf>,
    ctx: ReturnType<typeof orgContextOf>,
    id: string,
    placeId: string | null,
    req: SaveContractorPlaceRequest,
  ) => {
    const today = todayOf(deps);
    const t = await translateOf(deps);
    // Правка места — только по версии, которую видел пользователь: без неё чужое сохранение затёрлось бы молча.
    if (placeId && req.version === undefined) {
      apiFail(400, 'validation_failed', 'Не указана версия места учёта', { field: 'version' });
    }
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      const row = await lockContractor(tx, id, scopeSqlOf(subject));
      if (!row) notFound();
      if (row.serviceStatus === 'archived') {
        apiFail(409, 'contractor_archived', t('err.contractor_archived'));
      }
      if (row.kind === 'oneoff') apiFail(400, 'place_oneoff', t('err.place_oneoff'));
      const pc = await placeContext(tx, row, { placeId, today });
      const input = {
        taxOffice: req.taxOffice,
        name: req.name.trim(),
        from: req.from,
        to: req.to,
        types: [...new Set(req.types)],
      };
      const problem = placeProblem(input, pc);
      if (problem) apiFail(400, problem.code, t(`err.${problem.code}`), { field: problem.field });
      return savePlace(tx, {
        orgId: ctx.orgId,
        contractorId: id,
        archived: false,
        placeId,
        version: placeId ? (req.version ?? null) : null,
        input,
        today,
        names: pc,
        texts: {
          added: t('cp.pl.hist.added'),
          changed: t('cp.pl.hist.changed'),
          parts: {
            office: t('cp.pl.hist.office'),
            name: t('cp.pl.hist.name'),
            from: t('cp.pl.hist.from'),
            to: t('cp.pl.hist.to'),
            open: t('cp.pl.hist.open'),
            types: t('cp.pl.hist.types'),
          },
          none: t('cp.pl.types_none'),
          offRange: t('cp.pl.off_range'),
          offDropped: t('cp.pl.off_dropped'),
          pastReason: t('cp.pl.past.reason'),
        },
        past: req.past === true,
      });
    });
    return out;
  };
}

/** «Добавить место учёта» → «Сохранить» (прототип `plDlg`, новое место). */
export function addPlaceHandler(deps: ApiDeps): RouteHandler<typeof addPlaceRoute, AppEnv> {
  const run = placeHandler(deps);
  return async (c) => {
    const { id } = c.req.valid('param');
    const out = await run(subjectOf(c), orgContextOf(c), id, null, c.req.valid('json'));
    return c.json(out, 200);
  };
}

/** «Место учёта» → «Сохранить»: правка, закрытие «по месяц», снятые виды (прототип `plDlg`). */
export function savePlaceHandler(deps: ApiDeps): RouteHandler<typeof savePlaceRoute, AppEnv> {
  const run = placeHandler(deps);
  return async (c) => {
    const { id, placeId } = c.req.valid('param');
    const out = await run(subjectOf(c), orgContextOf(c), id, placeId, c.req.valid('json'));
    return c.json(out, 200);
  };
}

/** Период строчными, как `phuman` прототипа: «июль 2026», «III квартал 2026». */
const periodLower = (p: string) => (/^[А-ЯЁ]/.test(p) ? p[0]!.toLowerCase() + p.slice(1) : p);

export const placePastRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/places/past',
  tags: ['contractors'],
  summary: 'Окно места учёта: блок «Прошлые периоды»',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: z.object({ id: Uuid }), query: ContractorPlacePastQuery },
  responses: {
    200: {
      description:
        'Прошлые периоды видов места, отчётов этого места за которые нет: вид, период словами, срок, просрочен ли',
      content: { 'application/json': { schema: ContractorPlacePast } },
    },
    400: { description: 'Неверный месяц, место или виды', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Создавать и изменять контрагентов»', content: error },
    404: {
      description: 'Нет такого контрагента (места) или он вне области сотрудника',
      content: error,
    },
  },
});

/**
 * Блок «Прошлые периоды» окна места учёта (доработки 11.12.2026, места учёта, П3; прототип v210 `plPastBox`):
 * что создаст галочка «Создать отчёты и за прошлые периоды» при этих «с», «по» и видах. Только читает.
 */
export function placePastHandler(deps: ApiDeps): RouteHandler<typeof placePastRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const q = c.req.valid('query');
    if (q.to && q.to < q.from)
      apiFail(400, 'validation_failed', 'Месяц «по» раньше месяца «с»', { field: 'to' });
    const today = todayOf(deps);
    const t = await translateOf(deps);
    const types = [
      ...new Set(
        (q.types ?? '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ].slice(0, 60);
    const items = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      placePastPreview(tx, {
        contractorId: id,
        scope: scopeSqlOf(subjectOf(c)),
        placeId: q.placeId ?? null,
        place: { from: q.from, to: q.to ?? null, types },
        today,
      }),
    );
    if (!items) notFound();
    return c.json(
      {
        items: items.map((x) => ({
          typeCode: x.typeCode,
          typeShort: x.typeShort,
          period: periodLower(periodFull({ period: x.period as ReportPeriod, start: x.start }, t)),
          due: x.due,
          overdue: x.due < today,
        })),
      },
      200,
    );
  };
}
