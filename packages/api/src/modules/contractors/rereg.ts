import { randomInt } from 'node:crypto';
import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  archiveRestOf,
  changeService,
  contractorPageOrg,
  dueReregs,
  feeSubject,
  getContractorPage,
  insertContractorTelegramMessage,
  keepReregOld,
  linkRereg,
  lockContractor,
  messageTemplates,
  moveReregChats,
  orgIds,
  orgMenuSettings,
  reregChats,
  reregLinks,
  reregNextOf,
  reregPreviousWaits,
  reregTariff,
  schema,
  servicePeriodsOf,
  unsentMovedMessages,
  withOrgContext,
  writeContractorNotes,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  botMessageProblem,
  botTemplate,
  contractorFees,
  feeOwed,
  fillTemplate,
  formatText,
  hasPermission,
  monthLabel,
  monthOf,
  OPEN_REPORT_STATUSES,
  pageLink,
  reregAtOnce,
  reregProblem,
  type AccessSubject,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import {
  ContractorInfoOut,
  ReregPreview,
  ReregPreviewRequest,
  Uuid,
  type CreateContractorRequest,
  type ReregDone,
  type ReregRequest,
} from '@buhuchet/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { ApiDeps, Job } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { finScopeOf } from '../money/common';
import { deliverClientMessages, type PreparedClientMessage } from '../telegram/client/pay';
import { notFound } from './card';
import {
  error,
  feeVisible,
  requireSeats,
  scopeSqlOf,
  subjectOf,
  todayOf,
  translateOf,
} from './common';
import { infoView } from './info-changes';
import { checkPast, serviceFail, serviceImpactItem, serviceTextsOf } from './service';

/*
 * «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6; прототип modules/rereg.js): новая карточка вместо старой.
 * Права — «Создавать и изменять контрагентов» и «Отправлять в архив и удалять контрагентов», старая карточка — в
 * области сотрудника. Создание — тем же `createContractorIn`, архив старой — тем же `changeService`; всё одной
 * транзакцией. Пакет не проверяется: пара занимает одно место (`app.org_usage`).
 */

type Row = typeof schema.contractors.$inferSelect;

interface Who {
  orgId: string;
  subject: AccessSubject;
  today: IsoDate;
  t: Translate;
}

/** Месяц начала обслуживания старой карточки (прототип `svcStartM`). */
async function serviceStart(tx: Tx, old: Row): Promise<string> {
  const periods = (await servicePeriodsOf(tx, [old.id])).get(old.id) ?? [];
  return periods[0]?.from ?? monthOf(old.startDate);
}

/** Старая карточка, которую можно перерегистрировать: в области, не в архиве, ещё без новой. */
async function lockOld(tx: Tx, id: string, who: Who): Promise<Row> {
  const { subject, t } = who;
  if (!hasPermission(subject, 'createCp') || !hasPermission(subject, 'cpArchive')) {
    apiFail(403, 'forbidden', 'Нет права на это действие');
  }
  const old = await lockContractor(tx, id, scopeSqlOf(subject));
  if (!old) notFound();
  if (old.serviceStatus === 'archived') {
    apiFail(409, 'contractor_archived', 'Контрагент в архиве — сначала верните его из архива');
  }
  const next = await reregNextOf(tx, id);
  if (next) {
    // Название — только тому, кому доступна новая карточка.
    const seen = (await reregLinks(tx, id, scopeSqlOf(subject))).next;
    const name = seen?.name ?? t('rereg.hist.new_card');
    apiFail(409, 'rereg_done', t('err.rereg_done', { name }), { name });
  }
  // Пара занимает одно место пакета: цепочка из ждущих архива карточек дала бы лишние.
  if (await reregPreviousWaits(tx, id)) apiFail(409, 'rereg_waiting', t('err.rereg_waiting'));
  return old;
}

/** Перерегистрация внутри создания контрагента: старая карточка заблокирована, месяцы проверены. */
export interface OpenRereg {
  old: Row;
  request: ReregRequest;
  /** Ставка старой карточки — когда создающий плату не видит: иначе новая осталась бы без неё. */
  tariff: {
    amount: number;
    period: (typeof schema.contractorTariffs.$inferSelect)['period'];
  } | null;
}

/**
 * До создания: проверить права, старую карточку и месяцы. Месяц новой — месяц даты начала; день оплаты и ставку,
 * которых создающий не видит, новая карточка берёт у старой.
 */
export async function openRereg(
  tx: Tx,
  body: z.output<typeof CreateContractorRequest>,
  who: Who,
): Promise<OpenRereg> {
  const { t, today, subject } = who;
  const request = body.rereg!;
  const old = await lockOld(tx, request.contractorId, who);
  const start = await serviceStart(tx, old);
  const oneOff = old.kind === 'oneoff';
  const past = hasPermission(subject, 'tariff');
  const problem = reregProblem(
    { from: monthOf(body.startDate), till: request.till },
    { current: monthOf(today), start, oneOff, past },
  );
  if (problem) {
    const right = problem.code === 'service_past_right';
    apiFail(
      right ? 403 : 400,
      problem.code,
      t(`err.${problem.code}`, { month: monthLabel(start) }),
      {
        field: problem.field === 'from' ? 'startDate' : 'till',
        ...(right ? {} : { month: monthLabel(start) }),
      },
    );
  }
  if (!oneOff && request.till < monthOf(today) && !request.reason) {
    apiFail(400, 'rereg_reason', t('err.rereg_reason'), { field: 'reregReason' });
  }
  const fee = await feeVisible(tx, who.orgId, subject);
  const rate = !fee && body.kind === 'regular' ? await reregTariff(tx, old.id, today) : null;
  return {
    old,
    request,
    tariff: rate && { amount: rate.amount, period: rate.period },
  };
}

/** Что сделала перерегистрация и какие сообщения отправить после транзакции. */
export interface ReregResult {
  done: ReregDone;
  messages: PreparedClientMessage[];
}

const newPageCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** После создания: связать карточки, перенести чаты, закрыть старую или назначить ей последний месяц. */
export async function finishRereg(
  deps: ApiDeps,
  tx: Tx,
  { old, request }: OpenRereg,
  created: { id: string; name: string; inn: string; kind: 'regular' | 'oneoff' },
  who: Who,
): Promise<ReregResult> {
  const { t, today, orgId, subject } = who;
  const { till, reason } = request;
  const now = reregAtOnce(till, monthOf(today));
  await linkRereg(tx, {
    orgId,
    oldId: old.id,
    newId: created.id,
    closing: now ? null : till,
    oneSum: created.kind === 'regular' && old.oneSum,
  });
  await writeContractorNotes(tx, created.id, [t('rereg.hist.new')]);
  await writeContractorNotes(tx, old.id, [t('rereg.hist.old', { month: monthLabel(till) })]);
  const messages = request.moveChat ? await moveChats(deps, tx, old, created, who) : [];
  if (now) {
    const action = {
      kind: 'archive' as const,
      ...(old.kind === 'oneoff' ? {} : { end: till }),
      reason: reason || t('rereg.hist.reason'),
    };
    checkPast(action, subject, today, action.reason);
    try {
      await changeService(tx, old.id, action, {
        today,
        scope: undefined,
        version: null,
        texts: serviceTextsOf(t),
      });
    } catch (err) {
      serviceFail(err, { service_before_start: 'till', service_month_in_future: 'till' });
    }
  }
  return { done: { id: old.id, name: old.name, archived: now, till }, messages };
}

/** Чаты — к новой карточке; каждому записано сообщение с новой ссылкой (без кода страницы). */
async function moveChats(
  deps: ApiDeps,
  tx: Tx,
  old: Row,
  created: { id: string; name: string; inn: string },
  { t, orgId }: Who,
): Promise<PreparedClientMessage[]> {
  const chats = await moveReregChats(tx, {
    orgId,
    oldId: old.id,
    newId: created.id,
    code: newPageCode(),
    texts: {
      moved: (names) => t('rereg.hist.chat_old', { names }),
      got: (names) => t('rereg.hist.chat_new', { names }),
    },
  });
  if (!chats.length) return [];
  const [org, page, menu, templates] = [
    await contractorPageOrg(tx, orgId),
    await getContractorPage(tx, created.id),
    await orgMenuSettings(tx, orgId),
    await messageTemplates(tx),
  ];
  const [name] = await tx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  const text = fillTemplate(botTemplate('tgReregPage', templates.tgReregPage), {
    организация: name?.name ?? '',
    контрагент: created.name,
    ссылка:
      page?.enabled && org && menu.features.cppage
        ? pageLink(deps.config.APP_BASE_URL, org.slug, created.inn)
        : '—',
  });
  const message = { text };
  const problem = botMessageProblem(message);
  if (problem) throw new Error(`Сообщение о новой карточке: ${problem}`);
  const out: PreparedClientMessage[] = [];
  for (const chat of chats) {
    const id = await insertContractorTelegramMessage(tx, {
      contractorId: created.id,
      linkId: chat.linkId,
      chatId: chat.chatId,
      kind: 'moved',
      payload: message,
    });
    if (id) out.push({ id, chatId: chat.chatId, message, contractor: created.name });
  }
  return out;
}

/** Отправить после транзакции; не ушло — повторит задача. Ошибка Telegram сохранение не портит. */
export async function sendMoved(
  deps: Parameters<typeof deliverClientMessages>[0],
  org: { orgId: string; userId: string | null },
  messages: readonly PreparedClientMessage[],
): Promise<void> {
  try {
    await deliverClientMessages(deps, org, messages);
  } catch (err) {
    deps.logger.error({ err }, 'Перерегистрация: сообщение клиенту не отправлено');
  }
}

const idParam = z.object({ id: Uuid });
const refusals = {
  400: { description: 'Неверные данные', content: error },
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права', content: error },
  404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
  409: {
    description:
      'Контрагент в архиве, уже перерегистрирован, не ждёт архива; в пакете нет свободных мест (`no_seats`)',
    content: error,
  },
} as const;

export const reregPreviewRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/rereg-preview',
  tags: ['contractors'],
  summary: 'Перерегистрация: чаты старой карточки и «Что изменится» — без сохранения',
  middleware: [
    requirePermission('cpView'),
    requirePermission('createCp'),
    requirePermission('cpArchive'),
  ] as const,
  request: {
    params: idParam,
    body: { required: true, content: { 'application/json': { schema: ReregPreviewRequest } } },
  },
  responses: {
    200: {
      description: 'Месяц начала обслуживания, чаты и что станет со старой карточкой',
      content: { 'application/json': { schema: ReregPreview } },
    },
    ...refusals,
  },
});

export function reregPreviewHandler(deps: ApiDeps): RouteHandler<typeof reregPreviewRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { till } = c.req.valid('json');
    const ctx = orgContextOf(c);
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      const old = await lockOld(tx, id, { orgId: ctx.orgId, subject, today, t });
      const start = await serviceStart(tx, old);
      const chats = (await reregChats(tx, id)).map((x) => x.name);
      const month = monthOf(today);
      const oneOff = old.kind === 'oneoff';
      const past = hasPermission(subject, 'tariff');
      const bad =
        !till ||
        reregProblem(
          { from: start > month ? start : month, till },
          { current: month, start, oneOff, past },
        )?.field === 'till';
      if (bad) return { start, chats, impact: null };
      const now = reregAtOnce(till, month);
      const service =
        now && !oneOff
          ? await serviceImpactItem(
              tx,
              { id, name: old.name, responsibleId: old.responsibleEmployeeId },
              { kind: 'archive', end: till },
              { orgId: ctx.orgId, subject, today, t },
            )
          : null;
      const { reports } = schema;
      const [open] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(reports)
        .where(
          and(
            eq(reports.contractorId, id),
            eq(reports.superseded, false),
            inArray(reports.status, [...OPEN_REPORT_STATUSES]),
          ),
        );
      const fee = (await feeVisible(tx, ctx.orgId, subject))
        ? await feeSubject(tx, id, undefined)
        : null;
      const fees = fee && contractorFees(fee.subject, fee.payments, today);
      return {
        start,
        chats,
        impact: {
          archived: now,
          reports: Math.max(0, open!.n - (service?.notRequired ?? 0)),
          debt: fees ? feeOwed(fees) : 0,
          advance: fees ? fees.advance : 0,
          tax: await taxMoney(tx, ctx.orgId, subject, id),
          service,
        },
      };
    });
    return c.json(out, 200);
  };
}

/** Деньги на налоги старой карточки — тому, кто видит деньги контрагентов (как остаток при архиве). */
async function taxMoney(tx: Tx, orgId: string, subject: AccessSubject, id: string) {
  if (!hasPermission(subject, 'finView') && !hasPermission(subject, 'money')) return 0;
  if (!(await orgMenuSettings(tx, orgId)).features.taxpay) return 0;
  return (await archiveRestOf(tx, [id], finScopeOf(subject)))[0]?.free ?? 0;
}

export const reregKeepRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/rereg-keep',
  tags: ['contractors'],
  summary: '«Оставить в работе»: старая карточка не уйдёт в архив после последнего месяца',
  middleware: [
    requirePermission('cpView'),
    requirePermission('createCp'),
    requirePermission('cpArchive'),
  ] as const,
  request: { params: idParam },
  responses: {
    200: {
      description: 'Плашки и журнал сведений карточки',
      content: { 'application/json': { schema: ContractorInfoOut } },
    },
    ...refusals,
  },
});

export function reregKeepHandler(deps: ApiDeps): RouteHandler<typeof reregKeepRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const ctx = orgContextOf(c);
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      const old = await lockContractor(tx, id, scopeSqlOf(subject));
      if (!old) notFound();
      if (!old.closingMonth || old.serviceStatus === 'archived') {
        apiFail(409, 'rereg_not_waiting', t('err.rereg_not_waiting'));
      }
      // Место нужно, только пока пара занимала одно: новую карточку могли уже отправить в архив.
      const next = await reregNextOf(tx, id);
      if (next && !next.archived) await requireSeats(tx, today, 1, subject, t);
      await keepReregOld(tx, id);
      await writeContractorNotes(tx, id, [t('rereg.hist.kept')]);
      return infoView(tx, id, t, scopeSqlOf(subject));
    });
    return c.json(out, 200);
  };
}

/** Сколько раз пробуем сообщение о переходе чата: сам метод и повторы задачи. */
const MOVED_ATTEMPTS = 4;

/**
 * Последний месяц обслуживания прошёл — старая карточка уходит в архив сама (прототип `reregTick`), в истории —
 * системой. Повтор ничего не меняет: у архивной месяца уже нет. Здесь же повторяются сообщения о новой карточке,
 * которые не ушли из-за Telegram. Ошибка одной карточки не мешает остальным.
 */
export const reregJob: Job = {
  name: 'contractors.rereg-close',
  cron: '4 0,6,12,18 * * *',
  lookbackMinutes: 6 * 60,
  async run(ctx) {
    const today = bishkekDate(ctx.clock.now());
    const dict = await serverTexts(ctx);
    const t: Translate = (key, params) => formatText(dict(key), params);
    const texts = serviceTextsOf(t);
    let closed = 0;
    let firstError: unknown;
    const failed: string[] = [];
    const attempt = async <T>(orgId: string, run: () => Promise<T>): Promise<T | null> => {
      try {
        return await run();
      } catch (err) {
        failed.push(orgId);
        firstError ??= err;
        ctx.logger.error(
          { job: 'contractors.rereg-close', orgId, err },
          'старая карточка не закрыта',
        );
        return null;
      }
    };
    for (const orgId of await orgIds(ctx.db)) {
      const org = { orgId, kind: 'job' } as const;
      const due = await attempt(orgId, () =>
        withOrgContext(ctx.db, org, async (tx) => ({
          cards: await dueReregs(tx, monthOf(today)),
          messages: ctx.telegram ? await unsentMovedMessages(tx, MOVED_ATTEMPTS) : [],
        })),
      );
      for (const card of due?.cards ?? []) {
        const done = await attempt(orgId, () =>
          withOrgContext(ctx.db, org, async (tx) => {
            const row = await lockContractor(tx, card.id, undefined);
            // «Оставить в работе» или архив успели раньше.
            if (row?.closingMonth?.slice(0, 7) !== card.closing || row.serviceStatus === 'archived')
              return false;
            await changeService(
              tx,
              card.id,
              {
                kind: 'archive',
                ...(row.kind === 'oneoff' ? {} : { end: card.closing }),
                reason: t('rereg.hist.reason'),
              },
              { today, scope: undefined, version: null, texts },
            );
            return true;
          }),
        );
        if (done) closed += 1;
      }
      if (due?.messages.length) await sendMoved(ctx, { orgId, userId: null }, due.messages);
    }
    if (failed.length) {
      throw new Error(`contractors.rereg-close: не закрыты: ${failed.length}`, {
        cause: firstError,
      });
    }
    return closed;
  },
};
