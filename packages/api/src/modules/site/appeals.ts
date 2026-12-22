import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  contextOrgName,
  contractorTelegramRecipients,
  exportSiteAppeals,
  getOrgSite,
  getSiteAppeal,
  insertSiteAppealAnswer,
  listSiteAppeals,
  listSiteAppealValues,
  messageTemplates,
  orgMenuSettings,
  patchSiteAppeal,
  phoneCodes,
  siteAppealContractor,
  siteAppealCounts,
  siteAppealHistory,
  siteAppealStaff,
  loadEmployeeAccess,
  siteAppealThread,
  siteSpamPhone,
  withOrgContext,
  writeHistory,
  type HistoryEntry,
  type OrgContext,
  type SiteAppealCard as AppealRecord,
  type SiteAppealPatch,
  type SiteAppealRow,
  type SiteAppealViewer,
  type Tx,
} from '@buhuchet/db';
import {
  botTemplate,
  canSeeContractor,
  fillTemplate,
  formatPhone,
  formatText,
  hasPermission,
  siteAppealFirstName,
  siteAppealRepeatBy,
  siteAppealResults,
  siteAppealsOn,
  siteAppealTelegram,
  SITE_WA_HELLO,
  whatsAppLink,
  type AccessSubject,
  type HistoryChange,
  type SiteAppealResult,
} from '@buhuchet/domain';
import {
  ListValues,
  SiteAppealAssignBody,
  SiteAppealCard,
  SiteAppealCloseBody,
  SiteAppealCounts,
  SiteAppealExportQuery,
  SiteAppealList,
  SiteAppealListQuery,
  SiteAppealNoteBody,
  SiteAppealReplied,
  SiteAppealReplyBody,
  SiteAppealValuesQuery,
  SiteAppealVersionBody,
  Uuid,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses, versionedSaveResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { scopeSqlOf, subjectOf } from '../contractors/common';
import { serverTexts } from '../l10n/texts';
import { putBell } from '../telegram/bell';
import { sendDirect } from '../telegram/client/pay';
import { error, siteFail } from './common';

/*
 * «Контрагенты» → «Обращения с сайта» (доработки 20.12.2026, сайт П8, П9; прототип v212
 * modules/site-appeals.js): список с плашками, карточка, «Взять в работу», «Назначить» (владелец),
 * «Закрыть» с итогом, «Вернуть в работу», заметка «Что ответили», ответ контрагенту. Право — «Работать с
 * обращениями с сайта» и функция «Сайт организации» или «Страница контрагента по ссылке»; сообщения
 * контрагента видит тот, кто видит этого контрагента. Невидимое обращение — 404, как чужой организации.
 */

const access = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права или обе функции выключены', content: error },
} as const;
const nf = { 404: { description: 'Обращения нет или оно не видно вошедшему', content: error } };
const params = z.object({ id: Uuid });
const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { 'application/json': { schema } },
});
const cardOk = {
  200: {
    description: 'Обращение целиком',
    content: { 'application/json': { schema: SiteAppealCard } },
  },
};

/** Чьи сообщения контрагентов видны сотруднику: область группы «Контрагенты». */
export const appealViewer = (subject: AccessSubject): SiteAppealViewer => ({
  cps: hasPermission(subject, 'cpView') ? scopeSqlOf(subject) : false,
});

type Inside<T> = (tx: Tx, ctx: OrgContext, subject: AccessSubject) => Promise<T>;

/** Транзакция вкладки: функции проверяет сервер (прототип `sapTabOn`). */
function inAppeals<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: Inside<T>,
  kind?: OrgContext['kind'],
): Promise<T> {
  const ctx = orgContextOf(c);
  const subject = subjectOf(c);
  return withOrgContext(deps.db, { ...ctx, ...(kind ? { kind } : {}) }, async (tx) => {
    const { features } = await orgMenuSettings(tx, ctx.orgId);
    if (!siteAppealsOn(features, (p) => hasPermission(subject, p))) siteFail(403, 'appeals_off');
    return fn(tx, ctx, subject);
  });
}

type Codes = Awaited<ReturnType<typeof phoneCodes>>;

const rowBody = (r: SiteAppealRow, codes: Codes) => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  firm: r.firm,
  phone: r.phone,
  phoneText: r.phone ? formatPhone(r.phone, codes) : '',
  text: r.text,
  repeats: Number(r.repeats),
  status: r.status,
  result: r.result,
  responsible: r.responsible,
  createdAt: r.createdAt.toISOString(),
  version: r.version,
});

/* ───────────── Список ───────────── */

export const siteAppealsRoute = createRoute({
  method: 'get',
  path: '/site-appeals',
  tags: ['site'],
  summary: '«Обращения с сайта»: страница списка',
  middleware: [requirePermission('siteAppeals')] as const,
  request: { query: SiteAppealListQuery },
  responses: {
    200: {
      description: 'Обращения, которые видит вошедший',
      content: { 'application/json': { schema: SiteAppealList } },
    },
    ...listQueryResponses,
    ...access,
  },
});

export function siteAppealsHandler(deps: ApiDeps): RouteHandler<typeof siteAppealsRoute, AppEnv> {
  return async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const t = await serverTexts(deps);
    const body = await inAppeals(deps, c, async (tx, _ctx, subject) => {
      const page = await listSiteAppeals(tx, appealViewer(subject), query, t);
      const codes = await phoneCodes(tx);
      return {
        items: page.rows.map((r) => rowBody(r, codes)),
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
      };
    });
    return c.json(body as SiteAppealList, 200);
  };
}

export const siteAppealValuesRoute = createRoute({
  method: 'get',
  path: '/site-appeals/values',
  tags: ['site'],
  summary: 'Значения столбца «Обращений с сайта» для фильтра',
  middleware: [requirePermission('siteAppeals')] as const,
  request: { query: SiteAppealValuesQuery },
  responses: {
    200: {
      description: 'Значения столбца',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    ...access,
  },
});

export function siteAppealValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q } = c.req.valid('query');
    const t = await serverTexts(deps);
    const values = await inAppeals(deps, c, (tx, _ctx, subject) =>
      listSiteAppealValues(tx, appealViewer(subject), col, t, q),
    );
    return c.json(values, 200);
  };
}

export const siteAppealExportRoute = createRoute({
  method: 'get',
  path: '/site-appeals/export',
  tags: ['site'],
  summary: '«Обращения с сайта» в Excel',
  middleware: [requirePermission('siteAppeals'), requirePermission('export')] as const,
  request: { query: SiteAppealExportQuery },
  responses: {
    200: { description: 'Файл Excel под поиском и фильтрами', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...access,
  },
});

export function siteAppealExportHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealExportRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, orgContextOf(c).userId!, async () => {
      const t = await serverTexts(deps);
      const result = await inAppeals(
        deps,
        c,
        (tx, _ctx, subject) => exportSiteAppeals(tx, appealViewer(subject), query, keys, t),
        'export',
      );
      return xlsxResponse(c, {
        title: t('tab.cps.appeals'),
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };
}

export const siteAppealCountsRoute = createRoute({
  method: 'get',
  path: '/site-appeals/counts',
  tags: ['site'],
  summary: 'Числа плашек «Новые» и «В работе»',
  middleware: [requirePermission('siteAppeals')] as const,
  responses: {
    200: {
      description: 'Числа обращений, которые видит вошедший',
      content: { 'application/json': { schema: SiteAppealCounts } },
    },
    ...access,
  },
});

export function siteAppealCountsHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealCountsRoute, AppEnv> {
  return async (c) => {
    const body = await inAppeals(deps, c, async (tx, ctx, subject) => {
      const counts = await siteAppealCounts(tx, appealViewer(subject));
      const { features } = await orgMenuSettings(tx, ctx.orgId);
      const site = features.site ? await getOrgSite(tx) : null;
      return { ...counts, noSite: features.site && !site?.published };
    });
    return c.json(body, 200);
  };
}

/* ───────────── Карточка ───────────── */

/** Видит ли сотрудник этого контрагента — ссылка на его карточку. */
async function contractorLink(tx: Tx, subject: AccessSubject, id: string | null) {
  if (!id) return null;
  const cp = await siteAppealContractor(tx, id);
  return cp && canSeeContractor(subject, 'cps', cp) ? { id, name: cp.name } : null;
}

/**
 * Кого можно назначить: у сообщения контрагента — только тех, кто этого контрагента видит, иначе обращение
 * уйдёт сотруднику, который его не откроет.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-222
async function assignable(tx: Tx, a: Pick<AppealRecord, 'kind' | 'contractorId'>) {
  const staff = await siteAppealStaff(tx);
  if (a.kind !== 'cp' || !a.contractorId) return staff;
  const cp = await siteAppealContractor(tx, a.contractorId);
  if (!cp) return [];
  const seen: typeof staff = [];
  for (const p of staff) {
    const access = p.isOwner ? null : await loadEmployeeAccess(tx, p.employeeId);
    if (p.isOwner || (access && canSeeContractor(access.subject, 'cps', cp))) seen.push(p);
  }
  return seen;
}

async function cardBody(
  tx: Tx,
  subject: AccessSubject,
  a: AppealRecord,
  hello: string,
): Promise<SiteAppealCard> {
  const cp = a.kind === 'cp';
  const codes = await phoneCodes(tx);
  const messages = cp ? await siteAppealThread(tx, a.id) : [];
  const history = await siteAppealHistory(tx, a.id);
  const staff = subject.isOwner && a.status !== 'done' ? await assignable(tx, a) : [];
  const text = cp
    ? ''
    : fillTemplate(hello, {
        имя: siteAppealFirstName(a.ownName),
        организация: (await contextOrgName(tx)) ?? '',
      });
  return {
    ...rowBody(a, codes),
    ownName: a.ownName,
    tg: a.tg,
    needs: a.needs,
    note: a.note,
    responsibleId: a.responsibleId,
    contractor: await contractorLink(tx, subject, a.contractorId),
    created: await contractorLink(tx, subject, a.createdContractorId),
    more: a.more.map((x) => ({
      at: new Date(x.at).toISOString(),
      kind: x.kind,
      text: x.body,
      needs: x.needs ?? [],
      by: siteAppealRepeatBy({ name: a.ownName, firm: a.firm, tg: a.tg }, x),
    })),
    messages: messages.map((m) => ({
      id: m.id,
      mine: m.author === 'staff',
      by: m.by,
      text: m.text,
      at: m.at.toISOString(),
    })),
    history: history.map((h) => ({ ...h, at: h.at.toISOString() })),
    whatsApp: a.phone ? whatsAppLink(a.phone, text) : null,
    telegram: siteAppealTelegram(a.tg),
    staff: staff.map((p) => ({ id: p.userId, name: p.name })),
  };
}

const helloOf = async (deps: ApiDeps) =>
  (await messageTemplates(deps.db)).waSiteHello || SITE_WA_HELLO;

export const siteAppealRoute = createRoute({
  method: 'get',
  path: '/site-appeals/{id}',
  tags: ['site'],
  summary: 'Карточка обращения: контакты, текст, переписка, заметка и история',
  middleware: [requirePermission('siteAppeals')] as const,
  request: { params },
  responses: { ...cardOk, ...access, ...nf },
});

export function siteAppealCardHandler(deps: ApiDeps): RouteHandler<typeof siteAppealRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const hello = await helloOf(deps);
    const card = await inAppeals(deps, c, async (tx, _ctx, subject) => {
      const a = await getSiteAppeal(tx, appealViewer(subject), id);
      return a ? cardBody(tx, subject, a, hello) : null;
    });
    if (!card) siteFail(404, 'appeal_none');
    return c.json(card, 200);
  };
}

/* ───────────── Действия ───────────── */

/** Что сделать с обращением: поля, запись истории и остальное — в той же транзакции. */
interface Change {
  patch: SiteAppealPatch;
  action: HistoryEntry['action'];
  changes?: HistoryChange[];
  /** Своё изменение вместе с правкой обращения (спам, колокольчик, переписка). */
  also?: () => Promise<void>;
}

/**
 * Действие над обращением: под блокировкой строки, по версии («запись изменена другим пользователем»), с
 * записью в историю той же транзакцией; ответ — карточка целиком.
 */
function change(
  deps: ApiDeps,
  c: Context<AppEnv>,
  o: { id: string; version: number; hello: string },
  plan: (
    a: AppealRecord,
    x: { tx: Tx; ctx: OrgContext; subject: AccessSubject; now: Date },
  ) => Change | null | Promise<Change | null>,
): Promise<SiteAppealCard> {
  return inAppeals(deps, c, async (tx, ctx, subject) => {
    const viewer = appealViewer(subject);
    const a = await getSiteAppeal(tx, viewer, o.id, { lock: true });
    if (!a) siteFail(404, 'appeal_none');
    if (a.version !== o.version) {
      apiFail(409, 'record_changed', 'Запись изменена другим пользователем');
    }
    const next = await plan(a, { tx, ctx, subject, now: deps.clock.now() });
    if (next) {
      await patchSiteAppeal(tx, a.id, next.patch);
      await writeHistory(tx, {
        entity: 'site_appeal',
        entityId: a.id,
        action: next.action,
        changes: next.changes,
        contractorId: a.contractorId,
      });
      await next.also?.();
    }
    return cardBody(tx, subject, (await getSiteAppeal(tx, viewer, a.id))!, o.hello);
  });
}

const action = <const P extends string, B extends z.ZodType>(
  path: P,
  summary: string,
  body: B,
  bad?: string,
) =>
  createRoute({
    method: 'post',
    path: `/site-appeals/{id}/${path}` as const,
    tags: ['site'],
    summary,
    middleware: [requirePermission('siteAppeals')] as const,
    request: { params, body: json(body) },
    responses: {
      ...cardOk,
      ...access,
      ...(bad ? { 400: { description: bad, content: error } } : {}),
      ...versionedSaveResponses,
      ...nf,
    },
  });

export const siteAppealTakeRoute = action(
  'take',
  '«Взять в работу»: ответственный — вошедший',
  SiteAppealVersionBody,
);

export function siteAppealTakeHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealTakeRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    const card = await change(
      deps,
      c,
      { id, version, hello: await helloOf(deps) },
      (a, { ctx }) => {
        if (a.status !== 'new') siteFail(409, 'appeal_state');
        return { patch: { status: 'work', responsibleId: ctx.userId! }, action: 'ap_take' };
      },
    );
    return c.json(card, 200);
  };
}

export const siteAppealAssignRoute = action(
  'assign',
  '«Назначить» ответственного: только владелец; сотруднику — строка колокольчика',
  SiteAppealAssignBody,
  'У сотрудника нет права «Работать с обращениями с сайта» (`appeal_person`)',
);

export function siteAppealAssignHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealAssignRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, userId } = c.req.valid('json');
    const t = await serverTexts(deps);
    const card = await change(
      deps,
      c,
      { id, version, hello: await helloOf(deps) },
      async (a, { tx, ctx, subject, now }) => {
        if (!subject.isOwner) siteFail(403, 'appeal_owner');
        if (a.status === 'done') siteFail(409, 'appeal_state');
        const person = (await assignable(tx, a)).find((p) => p.userId === userId);
        if (!person) siteFail(400, 'appeal_person');
        if (a.responsibleId === userId && a.status === 'work') return null;
        return {
          patch: { status: 'work', responsibleId: userId },
          action: 'ap_assign',
          changes: [{ field: 'responsible', to: person.shortName }],
          also: async () => {
            if (userId === ctx.userId) return;
            await putBell(
              tx,
              [
                {
                  userId,
                  kind: 'other',
                  event: 'site_appeal_as',
                  target: { kind: 'site_appeal', id: a.id },
                  // Сообщение контрагента видно только тому, кто видит контрагента.
                  contractorId: a.contractorId,
                  need: 'siteAppeals',
                  text: formatText(t('site.ap.bell.assigned'), {
                    kind: t(`site.ap.kind.${a.kind}`).toLowerCase(),
                    name: a.name,
                  }),
                  eventKey: `site_appeal_as:${a.id}:${userId}:${a.version}`,
                },
              ],
              now,
            );
          },
        };
      },
    );
    return c.json(card, 200);
  };
}

export const siteAppealCloseRoute = action(
  'close',
  '«Закрыть» с итогом; «Спам» закрывает этому телефону форму на сайте',
  SiteAppealCloseBody,
  'Такой итог у этого вида обращения не выбирают (`appeal_result`)',
);

const closed = (a: AppealRecord, result: SiteAppealResult, userId: string, now: Date) => ({
  status: 'done' as const,
  result,
  closedAt: now,
  // Закрыли без «Взять в работу» — ответственный тот, кто закрыл (прототип `sapCloseDlg`).
  responsibleId: a.responsibleId ?? userId,
});

export function siteAppealCloseHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealCloseRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, result } = c.req.valid('json');
    const card = await change(
      deps,
      c,
      { id, version, hello: await helloOf(deps) },
      (a, { tx, ctx, now }) => {
        if (a.status === 'done') siteFail(409, 'appeal_state');
        if (!siteAppealResults(a.kind).includes(result)) siteFail(400, 'appeal_result');
        return {
          patch: closed(a, result, ctx.userId!, now),
          action: 'ap_close',
          changes: [{ field: 'result', to: result }],
          also: async () => {
            if (result === 'spam' && a.phone) await siteSpamPhone(tx, a.phone, true);
          },
        };
      },
    );
    return c.json(card, 200);
  };
}

export const siteAppealReopenRoute = action(
  'reopen',
  '«Вернуть в работу» закрытое обращение; итог «Спам» — форма этому телефону снова открыта',
  SiteAppealVersionBody,
);

export function siteAppealReopenHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealReopenRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    const card = await change(deps, c, { id, version, hello: await helloOf(deps) }, (a, { tx }) => {
      if (a.status !== 'done') siteFail(409, 'appeal_state');
      return {
        patch: { status: 'work', result: null, closedAt: null },
        action: 'ap_reopen',
        also: async () => {
          // ОТКЛОНЕНИЕ: docs/deviations.md#О-218 — ошибочный «Спам» снимается вместе с возвратом.
          if (a.result === 'spam' && a.phone) await siteSpamPhone(tx, a.phone, false);
        },
      };
    });
    return c.json(card, 200);
  };
}

export const siteAppealNoteRoute = action(
  'note',
  'Заметка «Что ответили» — для коллег',
  SiteAppealNoteBody,
);

export function siteAppealNoteHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealNoteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, note } = c.req.valid('json');
    const card = await change(deps, c, { id, version, hello: await helloOf(deps) }, (a) =>
      note === a.note ? null : { patch: { note }, action: 'ap_note' },
    );
    return c.json(card, 200);
  };
}

export const siteAppealReplyRoute = createRoute({
  method: 'post',
  path: '/site-appeals/{id}/reply',
  tags: ['site'],
  summary: '«Ответить» контрагенту: на его странице и в подключённый Telegram',
  middleware: [requirePermission('siteAppeals')] as const,
  request: { params, body: json(SiteAppealReplyBody) },
  responses: {
    200: {
      description: 'Ответ записан; `telegram` — отправлен и в Telegram',
      content: { 'application/json': { schema: SiteAppealReplied } },
    },
    400: { description: 'Пустой ответ, длиннее 1 000 знаков', content: error },
    ...access,
    ...versionedSaveResponses,
    ...nf,
  },
});

/**
 * Ответ контрагенту (прототип `sapReply`): в «Сообщения» его страницы и всем подключённым Telegram контрагента —
 * после транзакции (п. О-48); «Новое» становится «В работе» за ответившим.
 */
export function siteAppealReplyHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteAppealReplyRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, text } = c.req.valid('json');
    const templates = await messageTemplates(deps.db);
    let chats: number[] = [];
    let orgName = '';
    const card = await change(
      deps,
      c,
      { id, version, hello: templates.waSiteHello || SITE_WA_HELLO },
      (a, { tx, ctx }) => {
        if (a.kind !== 'cp' || !a.contractorId || a.status === 'done')
          siteFail(409, 'appeal_state');
        const contractorId = a.contractorId;
        return {
          patch:
            a.status === 'new'
              ? { status: 'work', responsibleId: a.responsibleId ?? ctx.userId! }
              : {},
          action: 'ap_reply',
          also: async () => {
            await insertSiteAppealAnswer(tx, { appealId: a.id, userId: ctx.userId!, body: text });
            await writeHistory(tx, {
              entity: 'contractor_page',
              entityId: contractorId,
              action: 'page_msg_answer',
              contractorId,
            });
            orgName = (await contextOrgName(tx)) ?? '';
            chats = deps.telegram
              ? (await contractorTelegramRecipients(tx, contractorId)).map((r) => r.chatId)
              : [];
          },
        };
      },
    );
    const message = {
      text: fillTemplate(botTemplate('tgCpMsgAnswer', templates.tgCpMsgAnswer), {
        организация: orgName,
        текст: text,
      }),
    };
    for (const chatId of new Set(chats)) await sendDirect(deps, chatId, [message]);
    return c.json({ card, telegram: chats.length > 0 }, 200);
  };
}

/**
 * «Создать контрагента» из карточки обращения (прототип `siteApCpMade`): в транзакции создания контрагента
 * обращение закрывается с итогом «Стал клиентом» и ссылкой, в истории контрагента — «Создан из обращения с
 * сайта». Нет права, обращение уже закрыто или занято другим контрагентом — контрагент создаётся без связи.
 */
export async function linkAppealContractor(
  tx: Tx,
  o: {
    appealId: string;
    contractorId: string;
    contractorName: string;
    userId: string;
    subject: AccessSubject;
    now: Date;
  },
): Promise<boolean> {
  if (!hasPermission(o.subject, 'siteAppeals')) return false;
  const a = await getSiteAppeal(tx, appealViewer(o.subject), o.appealId, { lock: true });
  if (!a || a.kind === 'cp' || a.status === 'done' || a.createdContractorId) return false;
  await patchSiteAppeal(tx, a.id, {
    ...closed(a, 'client', o.userId, o.now),
    createdContractorId: o.contractorId,
  });
  await writeHistory(
    tx,
    {
      entity: 'site_appeal',
      entityId: a.id,
      action: 'ap_close',
      changes: [
        { field: 'result', to: 'client' },
        { field: 'contractor', to: o.contractorName },
      ],
    },
    {
      entity: 'contractor',
      entityId: o.contractorId,
      action: 'from_appeal',
      contractorId: o.contractorId,
    },
  );
  return true;
}
