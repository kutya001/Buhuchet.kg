import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  adminLawActDelete,
  adminLawActMove,
  adminLawActs,
  adminLawActSave,
  adminSectionHistory,
  lawActKeys,
  lawRecordName,
  recordLawLinks,
  recordLawLinksSave,
  withUserContext,
  type AdminLawAct as ActRecord,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  lawActProblems,
  lawLinkClean,
  lawLinkProblems,
  LAW_LIMITS,
  RecordChangedError,
  RecordNotFoundError,
  type LawActValue,
} from '@buhuchet/domain';
import {
  AdminDictHistory,
  AdminDictDeleteQuery,
  AdminLawActCreate,
  AdminLawActKeyParam,
  AdminLawActMove,
  AdminLawActMoved,
  AdminLawActs,
  AdminLawActSaved,
  AdminLawActUpdate,
  AdminLawLinks,
  AdminLawLinksParam,
  AdminLawLinksSave,
  AdminLawLinksSaved,
  ApiError,
  type AdminLawAct,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';

/*
 * Админка → «Справочники платформы» → «Акты и редакции» и окно «Ссылки на закон» записей пяти
 * справочников (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блоки 2–3; прототип v181
 * admin/law-admin.js; план разработки 01.12.2026, этап 1, П6–П7; docs/decisions.md п. О-80). Только
 * администратору платформы (`requirePlatformAdmin`, `withUserContext`); пишут функции базы
 * `app.admin_law_*` — роль приложения таблицы только читает. Поля проверяют правила домена
 * (`lawLinkProblems`, `lawActProblems`) — те же, что у окна, а база проверяет адрес и знаки ещё раз.
 */

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;
const json = <T>(schema: T) => ({ 'application/json': { schema } });
const invalid = {
  400: {
    description: 'Поле заполнено неверно: `details.field`, `details.problem`',
    content: error,
  },
};

const P = '/admin/law-acts';

const adminTx = <T>(deps: ApiDeps, c: Context<AppEnv>, fn: (tx: Tx) => Promise<T>) =>
  withUserContext(deps.db, c.get('session')!.userId, fn);

const actBody = (a: ActRecord): AdminLawAct => ({
  key: a.key,
  name: a.name,
  shortName: a.shortName,
  edition: a.edition,
  editionLaw: a.editionLaw,
  url: a.url,
  note: a.note,
  sortOrder: a.sortOrder,
  version: a.version,
  links: a.links,
  byEdition: a.byEdition,
  old: a.old,
});

/** Отказ поля: 400 `law_invalid` с полем и видом ошибки (`pdicts.law.err.<вид>`). */
function invalidField(field: string, problem: string, index?: number): never {
  return apiFail(400, 'law_invalid', `Неверное поле ${field}: ${problem}`, {
    field,
    problem,
    ...(index === undefined ? {} : { index }),
  });
}

/* ───────────── Акты ───────────── */

export const adminLawActsRoute = createRoute({
  method: 'get',
  path: P,
  tags: ['platform-dicts'],
  summary: '«Акты и редакции»: акты с числом ссылок по редакциям',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: { description: 'Акты в порядке справочника', content: json(AdminLawActs) },
    ...denied,
  },
});

export function adminLawActsHandler(deps: ApiDeps): RouteHandler<typeof adminLawActsRoute, AppEnv> {
  return async (c) => {
    const acts = await adminTx(deps, c, (tx) => adminLawActs(tx));
    return c.json({ items: acts.map(actBody) }, 200);
  };
}

/** Поля акта из формы; проверка — правилом домена (у нового — ещё и ключ). */
async function checkedAct(
  tx: Tx,
  key: string,
  form: Omit<AdminLawActCreate, 'key'>,
  isNew: boolean,
): Promise<LawActValue> {
  const act: LawActValue = {
    key,
    name: form.name.trim(),
    shortName: form.shortName.trim(),
    edition: form.edition,
    editionLaw: form.editionLaw.trim(),
    url: form.url?.trim() || null,
    note: form.note.trim(),
    editions: {},
  };
  const problems = lawActProblems(act, { isNew, keys: await lawActKeys(tx) });
  const first = Object.entries(problems)[0];
  if (first) invalidField(first[0], first[1]);
  return act;
}

export const createLawActRoute = createRoute({
  method: 'post',
  path: P,
  tags: ['platform-dicts'],
  summary: '«Акты и редакции»: новый акт',
  middleware: [requirePlatformAdmin] as const,
  request: { body: { required: true, content: json(AdminLawActCreate) } },
  responses: {
    200: { description: 'Акт сохранён', content: json(AdminLawActSaved) },
    ...invalid,
    ...denied,
    409: { description: 'Такой ключ уже есть', content: error },
  },
});

export function createLawActHandler(deps: ApiDeps): RouteHandler<typeof createLawActRoute, AppEnv> {
  return async (c) => {
    const { key, ...form } = c.req.valid('json');
    const saved = await adminTx(deps, c, async (tx) => {
      const act = await checkedAct(tx, key.trim(), form, true);
      const result = await adminLawActSave(tx, act, null);
      if (!result.ok) invalidField('key', 'key_taken');
      return result;
    });
    return c.json({ act: actBody(saved.act), editionChanged: false }, 200);
  };
}

export const updateLawActRoute = createRoute({
  method: 'put',
  path: `${P}/{key}`,
  tags: ['platform-dicts'],
  summary: '«Акты и редакции»: изменить акт (ссылки на новую редакцию не переводятся)',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: AdminLawActKeyParam,
    body: { required: true, content: json(AdminLawActUpdate) },
  },
  responses: {
    200: {
      description: 'Сохранено; `editionChanged` — ссылки остались на прежней редакции',
      content: json(AdminLawActSaved),
    },
    ...invalid,
    ...denied,
    ...versionedSaveResponses,
  },
});

export function updateLawActHandler(deps: ApiDeps): RouteHandler<typeof updateLawActRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version, ...form } = c.req.valid('json');
    const saved = await adminTx(deps, c, async (tx) => {
      const [now] = await adminLawActs(tx, key);
      if (!now) throw new RecordNotFoundError('law_act', key);
      const act = await checkedAct(tx, key, form, false);
      const result = await adminLawActSave(tx, act, version);
      if (!result.ok) throw new RecordChangedError('law_act', key, now.version);
      return result;
    });
    return c.json({ act: actBody(saved.act), editionChanged: saved.editionChanged }, 200);
  };
}

export const deleteLawActRoute = createRoute({
  method: 'delete',
  path: `${P}/{key}`,
  tags: ['platform-dicts'],
  summary: '«Акты и редакции»: удалить акт без ссылок',
  middleware: [requirePlatformAdmin] as const,
  request: { params: AdminLawActKeyParam, query: AdminDictDeleteQuery },
  responses: {
    204: { description: 'Удалено' },
    404: { description: 'Нет такого акта', content: error },
    409: {
      description:
        'На акт есть ссылки (`law_act_used`, `details.n`) или он изменён другим пользователем',
      content: error,
    },
    ...denied,
  },
});

export function deleteLawActHandler(deps: ApiDeps): RouteHandler<typeof deleteLawActRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version } = c.req.valid('query');
    await adminTx(deps, c, async (tx) => {
      const [now] = await adminLawActs(tx, key);
      if (!now) throw new RecordNotFoundError('law_act', key);
      const result = await adminLawActDelete(tx, key, version);
      if (result.ok) return;
      if (result.reason === 'used') {
        apiFail(409, 'law_act_used', `На акт есть ссылки: ${result.n}`, { n: result.n });
      }
      throw new RecordChangedError('law_act', key, now.version);
    });
    return c.body(null, 204);
  };
}

export const moveLawActRoute = createRoute({
  method: 'post',
  path: `${P}/{key}/move`,
  tags: ['platform-dicts'],
  summary: '«Акты и редакции»: перевести ссылки прежней редакции на текущую редакцию акта',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: AdminLawActKeyParam,
    body: { required: true, content: json(AdminLawActMove) },
  },
  responses: {
    200: { description: 'Сколько ссылок переведено и акт', content: json(AdminLawActMoved) },
    400: {
      description: 'Перевести нельзя: у акта нет редакции или адреса https (`law_cannot_move`)',
      content: error,
    },
    ...denied,
    ...versionedSaveResponses,
  },
});

/**
 * «Перевести N ссылок» (прототип lawActDlg, `data-lamv`): номер редакции в адресе меняется, место статьи
 * остаётся; адрес другого вида — адрес акта, «откроется: начало акта» и «Сверить».
 */
export function moveLawActHandler(deps: ApiDeps): RouteHandler<typeof moveLawActRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('param');
    const { version, from } = c.req.valid('json');
    const t = await serverTexts(deps);
    const out = await adminTx(deps, c, async (tx) => {
      const [now] = await adminLawActs(tx, key);
      if (!now) throw new RecordNotFoundError('law_act', key);
      const result = await adminLawActMove(tx, key, version, from, t('law.start'));
      if (!result.ok && result.reason === 'cannot') {
        apiFail(400, 'law_cannot_move', 'Перевести нельзя: у акта нет редакции или адреса https');
      }
      if (!result.ok) throw new RecordChangedError('law_act', key, now.version);
      const [act] = await adminLawActs(tx, key);
      return { n: result.n, act: actBody(act!) };
    });
    return c.json(out, 200);
  };
}

export const lawActsHistoryRoute = createRoute({
  method: 'get',
  path: `${P}/history`,
  tags: ['platform-dicts'],
  summary: '«История изменений» вкладки «Акты и редакции»',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Последние записи актов и загрузок ссылок, сначала новые, и сколько их всего',
      content: json(AdminDictHistory),
    },
    ...denied,
  },
});

/** История вкладки (прототип pdHistHtml('acts')): акты, перевод ссылок, загрузки актов и ссылок. */
export function lawActsHistoryHandler(
  deps: ApiDeps,
): RouteHandler<typeof lawActsHistoryRoute, AppEnv> {
  return async (c) => {
    const history = await adminTx(deps, c, (tx) =>
      adminSectionHistory(tx, ['lawacts', 'lawlinks'], 100, bishkekDate(deps.clock.now())),
    );
    const body: AdminDictHistory = {
      total: history.total,
      items: history.items.map((h) => ({ ...h, at: h.at.toISOString() })),
    };
    return c.json(body, 200);
  };
}

/* ───────────── Ссылки записи ───────────── */

const LINKS = '/admin/law-links/{dict}/{code}';

export const recordLawLinksRoute = createRoute({
  method: 'get',
  path: LINKS,
  tags: ['platform-dicts'],
  summary: '«Ссылки на закон» записи справочника: название и ссылки с версиями',
  middleware: [requirePlatformAdmin] as const,
  request: { params: AdminLawLinksParam },
  responses: {
    200: { description: 'Ссылки по порядку', content: json(AdminLawLinks) },
    404: { description: 'Нет такой записи', content: error },
    ...denied,
  },
});

export function recordLawLinksHandler(
  deps: ApiDeps,
): RouteHandler<typeof recordLawLinksRoute, AppEnv> {
  return async (c) => {
    const { dict, code } = c.req.valid('param');
    const body = await adminTx(deps, c, async (tx) => {
      const name = await lawRecordName(tx, dict, code);
      if (name === null) throw new RecordNotFoundError('platform_dict', code);
      return { name, links: await recordLawLinks(tx, dict, code) };
    });
    return c.json(body, 200);
  };
}

export const saveRecordLawLinksRoute = createRoute({
  method: 'put',
  path: LINKS,
  tags: ['platform-dicts'],
  summary: '«Ссылки на закон» записи: сохранить ссылки целиком',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: AdminLawLinksParam,
    body: { required: true, content: json(AdminLawLinksSave) },
  },
  responses: {
    200: {
      description: 'Ссылки после сохранения; `changed: false` — «Без изменений»',
      content: json(AdminLawLinksSaved),
    },
    ...invalid,
    ...denied,
    ...versionedSaveResponses,
  },
});

/**
 * «Сохранить» окна «Ссылки на закон» (прототип lawEditDlg): ссылки записи — целиком; набор, который
 * окно загрузило, сменился (другой администратор, выпуск с `db:seed --update`) — 409 «запись изменена
 * другим пользователем». Ошибка поля — 400 с номером ссылки `details.index`.
 */
export function saveRecordLawLinksHandler(
  deps: ApiDeps,
): RouteHandler<typeof saveRecordLawLinksRoute, AppEnv> {
  return async (c) => {
    const { dict, code } = c.req.valid('param');
    const { expect, links } = c.req.valid('json');
    if (links.length > LAW_LIMITS.links) invalidField('links', 'long');
    const clean = links.map(lawLinkClean);
    const body = await adminTx(deps, c, async (tx) => {
      const name = await lawRecordName(tx, dict, code);
      if (name === null) throw new RecordNotFoundError('platform_dict', code);
      const keys = await lawActKeys(tx);
      clean.forEach((l, i) => {
        const first = Object.entries(lawLinkProblems(l, keys))[0];
        if (first) invalidField(first[0], first[1], i);
      });
      const saved = await recordLawLinksSave(tx, dict, code, expect, clean);
      if (!saved.ok) throw new RecordChangedError('law_links', `${dict}:${code}`, 0);
      return { name, links: saved.links, changed: saved.changed };
    });
    return c.json(body, 200);
  };
}
