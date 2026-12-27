import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  ContractorListFullError,
  contractorLists,
  deleteContact,
  deleteContract,
  getContractor,
  isContractorFile,
  lockContractor,
  orgFeatures,
  phoneCodes,
  saveContact,
  saveContract,
  withOrgContext,
  type ContactTexts,
  type ContractTexts,
  type Tx,
} from '@buhuchet/db';
import {
  contactProblem,
  contractProblem,
  formatDateRu,
  formatPhone,
  hasPermission,
  phoneProblem,
  type AccessSubject,
  type ContactFields,
  type ContractFields,
  type PhoneCode,
  type Translate,
} from '@buhuchet/domain';
import {
  ContractorLists,
  DeleteListItemQuery,
  SaveContactRequest,
  SaveContractRequest,
  Uuid,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { filesScopeOf } from '../files/manager';
import { notFound } from './card';
import { error, scopeSqlOf, subjectOf, todayOf, translateOf } from './common';

/*
 * Контакты и договоры контрагента списком (доработки 26.12.2026, П10; прототип modules/cp-lists.js): до 10
 * контактов с одним основным и до 20 договоров с одним действующим. Право — «Создавать и изменять
 * контрагентов» с областью; у архивного списки только читают. Телефон, контактное лицо, номер и дата в
 * карточке повторяют основной контакт и действующий договор.
 */

const noAuth = { description: 'Нет входа', content: error };
const notFoundResponse = {
  description: 'Нет такого контрагента (строки списка) или он вне области сотрудника',
  content: error,
};
const listsBody = { 'application/json': { schema: ContractorLists } };

export const contractorListsRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/lists',
  tags: ['contractors'],
  summary: 'Контакты и договоры контрагента',
  middleware: [requirePermission('cpView')] as const,
  request: { params: z.object({ id: Uuid }) },
  responses: {
    200: { description: 'Основной контакт и действующий договор — первыми', content: listsBody },
    401: noAuth,
    403: { description: 'Нет права «Просматривать контрагентов»', content: error },
    404: notFoundResponse,
  },
});

const saveResponses = {
  200: { description: 'Сохранено; в ответе — списки целиком', content: listsBody },
  400: { description: 'Неверные данные: код ошибки и поле', content: error },
  401: noAuth,
  403: { description: 'Нет права «Создавать и изменять контрагентов»', content: error },
  ...versionedSaveResponses,
  404: notFoundResponse,
  409: {
    description:
      'Строку изменил другой пользователь (`record_changed`), контрагент в архиве, список полон (`list_full`) или основной контакт удаляют раньше других (`contact_main`)',
    content: error,
  },
} as const;
const cpParam = z.object({ id: Uuid });
const itemParam = z.object({ id: Uuid, itemId: Uuid });
const contactBody = {
  required: true,
  content: { 'application/json': { schema: SaveContactRequest } },
} as const;
const contractBody = {
  required: true,
  content: { 'application/json': { schema: SaveContractRequest } },
} as const;

export const addContactRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/contacts',
  tags: ['contractors'],
  summary: 'Новый контакт контрагента',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: cpParam, body: contactBody },
  responses: saveResponses,
});
export const saveContactRoute = createRoute({
  method: 'put',
  path: '/contractors/{id}/contacts/{itemId}',
  tags: ['contractors'],
  summary: 'Изменить контакт или сделать его основным',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: itemParam, body: contactBody },
  responses: saveResponses,
});
export const deleteContactRoute = createRoute({
  method: 'delete',
  path: '/contractors/{id}/contacts/{itemId}',
  tags: ['contractors'],
  summary: 'Удалить контакт',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: itemParam, query: DeleteListItemQuery },
  responses: saveResponses,
});
export const addContractRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/contracts',
  tags: ['contractors'],
  summary: 'Новый договор контрагента',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: cpParam, body: contractBody },
  responses: saveResponses,
});
export const saveContractRoute = createRoute({
  method: 'put',
  path: '/contractors/{id}/contracts/{itemId}',
  tags: ['contractors'],
  summary: 'Изменить договор или сделать его действующим',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: itemParam, body: contractBody },
  responses: saveResponses,
});
export const deleteContractRoute = createRoute({
  method: 'delete',
  path: '/contractors/{id}/contracts/{itemId}',
  tags: ['contractors'],
  summary: 'Удалить договор: файл остаётся в файлах контрагента',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: itemParam, query: DeleteListItemQuery },
  responses: saveResponses,
});

/** «№ 45/26 от 01.02.2026», «Без номера от …» (прототип `cplNo`). */
export function contractTitle(t: Translate, v: { no: string; signedOn: string | null }): string {
  if (!v.signedOn) return v.no ? `№ ${v.no}` : t('cpl.dg.no_number');
  const date = formatDateRu(v.signedOn);
  return v.no ? t('cp.contract', { no: v.no, date }) : t('cp.contract.no_number', { date });
}

/** «Осмонова Айжан, директор, +996 555 …, почта» (прототип `cplCtTxt`). */
const contactText = (t: Translate, codes: readonly PhoneCode[], v: ContactFields) =>
  [v.name, v.title, v.phone && formatPhone(v.phone, codes), v.email].filter(Boolean).join(', ') ||
  t('cpl.hist.ct_no_name');

const contactTexts = (t: Translate, codes: readonly PhoneCode[]): ContactTexts => ({
  saved: (was, now, newMain) => {
    const text = contactText(t, codes, now);
    if (!was) {
      return t('cpl.hist.ct_added', {
        now: now.main ? t('cpl.hist.ct_main', { text }) : text,
      });
    }
    return t('cpl.hist.ct_changed', {
      was: contactText(t, codes, was),
      now: newMain ? t('cpl.hist.ct_now_main', { text }) : text,
    });
  },
  main: (was, now) =>
    t('cpl.hist.ct_main_set', {
      was: was ? contactText(t, codes, was) : '—',
      now: contactText(t, codes, now),
    }),
  deleted: (was) => t('cpl.hist.ct_deleted', { was: contactText(t, codes, was) }),
});

function contractTexts(t: Translate): ContractTexts {
  const text = (v: ContractFields & { current: boolean }): string => {
    let s = contractTitle(t, v);
    s = v.endsOn
      ? t('cpl.hist.dg_until', { text: s, date: formatDateRu(v.endsOn) })
      : t('cpl.hist.dg_open', { text: s });
    return v.current ? t('cpl.hist.dg_current', { text: s }) : s;
  };
  return {
    saved: (was, now, replaced) => {
      const next = text(now);
      const s = was
        ? t('cpl.hist.dg_changed', {
            was: text({ ...was, current: was.isCurrent }),
            now: next,
          })
        : t('cpl.hist.dg_added', { now: next });
      return replaced ? t('cpl.hist.dg_replaced', { text: s, was: contractTitle(t, replaced) }) : s;
    },
    current: (was, now) =>
      t('cpl.hist.dg_current_set', {
        was: was ? contractTitle(t, was) : '—',
        now: contractTitle(t, now),
      }),
    deleted: (was) => t('cpl.hist.dg_deleted', { was: contractTitle(t, was) }),
  };
}

/** Видит ли сотрудник файл договора: функция «Файлы», «Просматривать файлы» и область файлового менеджера. */
async function filesSeen(
  tx: Tx,
  subject: AccessSubject,
  contractorId: string,
  today: string,
): Promise<boolean> {
  const features = await orgFeatures(tx);
  if (!features.has('files') || !hasPermission(subject, 'filesView')) return false;
  return !!(await getContractor(tx, contractorId, { scope: filesScopeOf(subject), today }));
}

async function listsOut(
  tx: Tx,
  o: { id: string; subject: AccessSubject; today: string },
): Promise<ContractorLists> {
  const lists = await contractorLists(tx, o.id);
  const codes = await phoneCodes(tx);
  const files =
    lists.contracts.some((x) => x.fileName !== null) &&
    (await filesSeen(tx, o.subject, o.id, o.today));
  return {
    contacts: lists.contacts.map((x) => ({
      id: x.id,
      name: x.name,
      title: x.title,
      phone: x.phone,
      phoneText: x.phone ? formatPhone(x.phone, codes) : '',
      email: x.email,
      main: x.isMain,
      version: x.version,
    })),
    contracts: lists.contracts.map((x) => ({
      id: x.id,
      no: x.no,
      signedOn: x.signedOn,
      endsOn: x.endsOn,
      current: x.isCurrent,
      file: files && x.fileId && x.fileName !== null ? { id: x.fileId, name: x.fileName } : null,
      version: x.version,
    })),
  };
}

export function contractorListsHandler(
  deps: ApiDeps,
): RouteHandler<typeof contractorListsRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const ctx = orgContextOf(c);
    const today = todayOf(deps);
    const out = await withOrgContext(deps.db, ctx, async (tx) => {
      if (!(await getContractor(tx, id, { scope: scopeSqlOf(subject), today }))) notFound();
      return listsOut(tx, { id, subject, today });
    });
    return c.json(out, 200);
  };
}

interface EditContext {
  tx: Tx;
  t: Translate;
  orgId: string;
  id: string;
  subject: AccessSubject;
  today: string;
}

/** Общее для правок списков: область, архив, строка контрагента под замком, списки в ответе. */
async function edit(
  deps: ApiDeps,
  c: Context<AppEnv>,
  id: string,
  run: (x: EditContext) => Promise<void>,
): Promise<ContractorLists> {
  const subject = subjectOf(c);
  const ctx = orgContextOf(c);
  const today = todayOf(deps);
  const t = await translateOf(deps);
  return withOrgContext(deps.db, ctx, async (tx) => {
    const row = await lockContractor(tx, id, scopeSqlOf(subject));
    if (!row) notFound();
    if (row.serviceStatus === 'archived') {
      apiFail(409, 'contractor_archived', t('err.contractor_archived'));
    }
    try {
      await run({ tx, t, orgId: ctx.orgId, id, subject, today });
    } catch (err) {
      if (err instanceof ContractorListFullError) {
        apiFail(409, 'list_full', t('err.list_full', { n: err.max }));
      }
      throw err;
    }
    return listsOut(tx, { id, subject, today });
  });
}

/** Правка строки — только с версией, которую видел пользователь. */
function versionOf(itemId: string | null, version: number | undefined): number {
  if (itemId && version === undefined) {
    apiFail(400, 'validation_failed', 'Не указана версия строки', { field: 'version' });
  }
  return version ?? 0;
}

async function runContact(x: EditContext, itemId: string | null, req: SaveContactRequest) {
  const { tx, t, id } = x;
  const { version, ...value } = req;
  const { contacts } = await contractorLists(tx, id);
  const codes = await phoneCodes(tx);
  const before = contacts.find((k) => k.id === itemId) ?? null;
  // Прежний номер, который больше не подходит под код страны, не мешает поправить имя.
  const phone =
    value.phone && value.phone !== before?.phone ? phoneProblem(value.phone, codes) : null;
  if (phone) apiFail(400, 'phone_invalid', phone, { field: 'phone' });
  const problem = contactProblem(
    value,
    contacts.filter((k) => k.id !== itemId),
    before,
  );
  if (problem) apiFail(400, problem.code, t(`err.${problem.code}`), { field: problem.field });
  await saveContact(tx, {
    orgId: x.orgId,
    contractorId: id,
    id: itemId,
    version: versionOf(itemId, version),
    value,
    texts: contactTexts(t, codes),
  });
}

async function runContract(x: EditContext, itemId: string | null, req: SaveContractRequest) {
  const { tx, t, id, subject } = x;
  const { version, fileId, ...value } = req;
  const { contracts } = await contractorLists(tx, id);
  const before = contracts.find((k) => k.id === itemId) ?? null;
  const problem = contractProblem(value, before);
  if (problem) apiFail(400, problem.code, t(`err.${problem.code}`), { field: problem.field });
  // Файл договора меняет тот, кто может загружать файлы и видит файлы этого контрагента.
  const fileChanged = fileId !== undefined && fileId !== (before?.fileId ?? null);
  if (fileChanged) {
    const allowed =
      hasPermission(subject, 'filesUpload') && (await filesSeen(tx, subject, id, x.today));
    if (!allowed) apiFail(403, 'permission_denied', 'Нет права на файлы контрагента');
    if (fileId && !(await isContractorFile(tx, id, fileId))) {
      apiFail(400, 'contract_file', t('err.contract_file'), { field: 'fileId' });
    }
  }
  await saveContract(tx, {
    orgId: x.orgId,
    contractorId: id,
    id: itemId,
    version: versionOf(itemId, version),
    value,
    ...(fileChanged ? { fileId } : {}),
    // Имя нового файла в истории контрагента не пишем: историю видят и те, кому файлы закрыты.
    texts: contractTexts(t),
  });
}

export function addContactHandler(deps: ApiDeps): RouteHandler<typeof addContactRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const out = await edit(deps, c, c.req.valid('param').id, (x) => runContact(x, null, body));
    return c.json(out, 200);
  };
}
export function saveContactHandler(deps: ApiDeps): RouteHandler<typeof saveContactRoute, AppEnv> {
  return async (c) => {
    const { id, itemId } = c.req.valid('param');
    const body = c.req.valid('json');
    return c.json(await edit(deps, c, id, (x) => runContact(x, itemId, body)), 200);
  };
}
export function deleteContactHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteContactRoute, AppEnv> {
  return async (c) => {
    const { id, itemId } = c.req.valid('param');
    const { version } = c.req.valid('query');
    const out = await edit(deps, c, id, async ({ tx, t }) => {
      const texts = contactTexts(t, await phoneCodes(tx));
      const done = await deleteContact(tx, { contractorId: id, id: itemId, version, texts });
      if (done === 'main') apiFail(409, 'contact_main', t('err.contact_main'));
    });
    return c.json(out, 200);
  };
}
export function addContractHandler(deps: ApiDeps): RouteHandler<typeof addContractRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const out = await edit(deps, c, c.req.valid('param').id, (x) => runContract(x, null, body));
    return c.json(out, 200);
  };
}
export function saveContractHandler(deps: ApiDeps): RouteHandler<typeof saveContractRoute, AppEnv> {
  return async (c) => {
    const { id, itemId } = c.req.valid('param');
    const body = c.req.valid('json');
    return c.json(await edit(deps, c, id, (x) => runContract(x, itemId, body)), 200);
  };
}
export function deleteContractHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteContractRoute, AppEnv> {
  return async (c) => {
    const { id, itemId } = c.req.valid('param');
    const { version } = c.req.valid('query');
    const out = await edit(deps, c, id, ({ tx, t }) =>
      deleteContract(tx, { contractorId: id, id: itemId, version, texts: contractTexts(t) }),
    );
    return c.json(out, 200);
  };
}
