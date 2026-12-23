import {
  adminRequestBellFacts,
  contextOrgName,
  enqueueTelegram,
  getNotifySettings,
  messageTemplates,
  requestAdminNotice,
  requestAuthorActive,
  telegramChat,
  telegramFeatureOn,
  type AdminRequestRow,
  type MyRequestRow,
  type RequestCardRow,
  type RequestViewer,
  type Tx,
} from '@buhuchet/db';
import {
  BELL_KEEP_DAYS,
  bishkekDate,
  fillTemplate,
  formatText,
  hasPermission,
  requestAdminNext,
  requestCanWithdraw,
  requestClip,
  requestReplyEffect,
  requestStatusLabel,
  TELEGRAM_TEMPLATE_DEFAULTS,
  withOrganization,
  type IsoDate,
  type RequestKind,
  type TelegramTemplateKey,
} from '@buhuchet/domain';
import type {
  AdminRequestCard,
  AdminRequestRow as AdminRequestRowBody,
  MyRequestRow as MyRequestRowBody,
  RequestCard,
  RequestFeedItem,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { serverTexts } from '../l10n/texts';
import { putBell, type BellPut } from '../telegram/bell';

/*
 * Общее модуля «Запросы администратору» (доработки 28.11.2026, этап 2; прототип v169 modules/requests.js):
 * кто смотрит, ответы API и уведомления. Автору — колокольчик всегда, Telegram — по переключателю «Ответы
 * на мои запросы» (`req`); о «В работе» — ничего; владельцу по чужим — ничего (прототип `reqTell`).
 * Администраторам — Telegram (`app.request_admin_notice`), строки колокольчика Админки кладёт его чтение.
 * Тексты — простым текстом, без разметки.
 */

/** Кто смотрит в организации: из сеанса и прав вошедшего. */
export function viewerOf(c: Context<AppEnv>): RequestViewer {
  const subject = c.get('access')!.subject;
  return {
    userId: c.get('session')!.userId,
    owner: subject.isOwner,
    dm: hasPermission(subject, 'dmView'),
  };
}

export const todayOf = (deps: ApiDeps) => bishkekDate(deps.clock.now());

const iso = (d: Date | string) => new Date(d).toISOString();

export function myRowBody(x: MyRequestRow): MyRequestRowBody {
  return {
    id: x.id,
    no: x.no,
    kind: x.kind,
    topic: x.topic,
    status: x.status,
    shown: requestStatusLabel(x.status, x.wait, x.mine || false) as MyRequestRowBody['shown'],
    mine: x.mine,
    unread: x.unread,
    formId: x.formId,
    dict: x.dict,
    wherePath: x.wherePath,
    createdAt: iso(x.createdAt),
    lastAt: iso(x.lastAt),
    lastByAdmin: x.lastByAdmin,
    lastBy: x.lastBy,
    createdBy: x.createdBy,
  };
}

export function adminRowBody(x: AdminRequestRow): AdminRequestRowBody {
  return {
    id: x.id,
    orgId: x.orgId,
    orgName: x.orgName,
    no: x.no,
    kind: x.kind,
    topic: x.topic,
    status: x.status,
    shown: requestStatusLabel(x.status, x.wait, false) as AdminRequestRowBody['shown'],
    formId: x.formId,
    dict: x.dict,
    wherePath: x.wherePath,
    whereVer: x.whereVer,
    createdAt: iso(x.createdAt),
    createdBy: x.createdBy,
    leadLogin: x.leadLogin,
    mineLead: x.mineLead,
    lastAt: iso(x.lastAt),
    lastByAdmin: x.lastByAdmin,
    lastBy: x.lastBy,
    unread: x.unread,
  };
}

const feedBody = (row: RequestCardRow): RequestFeedItem[] =>
  row.feed.map((m) => ({ ...m, at: iso(m.at) }));

function cardBase(row: RequestCardRow, viewerIsAuthor: boolean) {
  return {
    id: row.id,
    no: row.no,
    kind: row.kind,
    topic: row.topic,
    formId: row.formId,
    form: row.form,
    where: row.where,
    status: row.status,
    shown: requestStatusLabel(row.status, row.wait, viewerIsAuthor) as RequestCard['shown'],
    wait: row.wait,
    createdByName: row.createdByName,
    createdAt: iso(row.createdAt),
    closedAt: row.closedAt ? iso(row.closedAt) : null,
    addedLink: row.addedLink,
    version: row.version,
    feed: feedBody(row),
    shots: row.shots.map((x) => ({ id: x.id, n: x.n, name: x.name, size: x.size })),
  };
}

/** Что будет с сообщением организации: просто сообщение, вернуть «В работу» или «Запрос закрыт». */
export const replyEffectAt = (row: RequestCardRow, today: IsoDate) =>
  requestReplyEffect(row.status, row.closedAt ? bishkekDate(row.closedAt) : null, today);

export const replyEffectOf = (deps: ApiDeps, row: RequestCardRow) =>
  replyEffectAt(row, todayOf(deps));

export function orgCardBody(
  deps: ApiDeps,
  row: RequestCardRow,
  viewer: RequestViewer,
): RequestCard {
  const mine = row.createdBy === viewer.userId;
  return {
    ...cardBase(row, mine),
    mine,
    canWithdraw: requestCanWithdraw(row.status, mine),
    reply: replyEffectOf(deps, row),
  };
}

export function adminCardBody(
  row: RequestCardRow & {
    leadLogin: string | null;
    notes: { id: string; author: string | null; text: string; at: Date }[];
  },
  org: { orgId: string; orgName: string },
  adminId: string,
): AdminRequestCard {
  const mineLead = row.leadAdmin === adminId;
  const open = requestAdminNext(row.status, row.kind, 'take', row.formId) !== null;
  return {
    ...cardBase(row, false),
    orgId: org.orgId,
    orgName: org.orgName,
    leadLogin: row.leadLogin,
    mineLead,
    notes: row.notes.map((n) => ({ ...n, at: iso(n.at) })),
    can: {
      // «Взять в работу» — открытый запрос, который ещё не ведёт вошедший (прототип `reqCard`).
      take: open && (row.status === 'new' || !mineLead),
      // Писать можно и в закрытый, кроме отозванного (прототип: `canWrite = r.status !== 'Отозван'`).
      say: row.status !== 'withdrawn',
      solve: requestAdminNext(row.status, row.kind, 'solve', row.formId) !== null,
      add: requestAdminNext(row.status, row.kind, 'add', row.formId) !== null,
      reject: requestAdminNext(row.status, row.kind, 'reject', row.formId) !== null,
    },
  };
}

/* ───────────── Уведомления ───────────── */

/** Адрес карточки запроса: у организации — с любого экрана (`?rq=`), у Админки — модуль «Запросы». */
export const requestHref = (deps: ApiDeps, id: string, side: 'org' | 'admin') =>
  new URL(
    side === 'org' ? `/app/home/today?rq=${id}` : `/app/reqs/all?rq=${id}`,
    deps.config.APP_BASE_URL,
  ).href;

/** Строка колокольчика из текста сообщения: без «Открыть: …» в конце (прототип `reqBellTxt`). */
export const requestBellText = (text: string) =>
  text.replace(/\s*Открыть:[\s\S]*$/u, '').replace(/[\s:.]+$/u, '');

/** Событие автору: ответ, вопрос автору, решён, добавлено, отклонён (прототип `REQ_TPL`). */
export type AuthorEvent = 'ans' | 'ask' | 'done' | 'added' | 'rej';

const AUTHOR_TEMPLATES: Record<AuthorEvent, TelegramTemplateKey> = {
  ans: 'tgReqAns',
  ask: 'tgReqAsk',
  done: 'tgReqDone',
  added: 'tgReqAdded',
  rej: 'tgReqRej',
};

/**
 * Уведомить автора — в транзакции действия администратора (в контексте организации запроса): строка
 * колокольчика всегда (если автор действует), сообщение Telegram — если привязан, включены «Напоминания
 * в Telegram» и не выключено «Ответы на мои запросы». Возвращает строки очереди для `flushEvents`.
 * `n` — номер сообщения ленты: ключ события, повтор ничего не добавляет.
 */
export async function notifyAuthor(
  deps: ApiDeps,
  tx: Tx,
  row: RequestCardRow,
  ev: AuthorEvent,
  text: string,
  n: number,
): Promise<string[]> {
  if (!(await requestAuthorActive(tx, row.createdBy))) return [];
  const templates = await messageTemplates(tx);
  const key = AUTHOR_TEMPLATES[ev];
  const filled = fillTemplate(templates[key] ?? TELEGRAM_TEMPLATE_DEFAULTS[key], {
    номер: row.no,
    ответ: requestClip(text, 120),
    причина: requestClip(text, 160),
    ссылка: requestHref(deps, row.id, 'org'),
  });
  const now = deps.clock.now();
  const eventKey = `req_${ev}:${row.id}:${n}`;
  await putBell(
    tx,
    [
      {
        userId: row.createdBy,
        kind: 'req',
        event: `req_${ev}`,
        target: { kind: 'request', id: row.id },
        text: requestBellText(filled),
        eventKey,
      },
    ],
    now,
  );
  if (!deps.telegram || !(await telegramFeatureOn(tx))) return [];
  const { off } = await getNotifySettings(tx, row.createdBy);
  if (off.includes('req')) return [];
  const chat = await telegramChat(tx, row.createdBy);
  if (!chat) return [];
  const orgName = chat.shared ? await contextOrgName(tx) : null;
  return enqueueTelegram(
    tx,
    [
      {
        userId: row.createdBy,
        chatId: chat.chatId,
        kind: 'request',
        text: withOrganization(filled, orgName, chat.shared),
        dedupeKey: eventKey,
      },
    ],
    now,
  );
}

/**
 * Сообщить администраторам платформы в Telegram (прототип `reqTellAdm`): «Новый запрос» — всем, ответ
 * автора — тому, кто ведёт, иначе всем. Вызывается в транзакции организации после записи.
 */
export async function notifyAdmins(
  deps: ApiDeps,
  tx: Tx,
  o: {
    ev: 'new' | 'reply';
    id: string;
    no: number;
    kind: RequestKind;
    org: string;
    topic: string;
    text: string;
    n: number;
  },
): Promise<number> {
  if (!deps.telegram) return 0;
  const [templates, t] = await Promise.all([messageTemplates(tx), serverTexts(deps)]);
  const link = requestHref(deps, o.id, 'admin');
  const text =
    o.ev === 'new'
      ? fillTemplate(templates.tgReqNew ?? TELEGRAM_TEMPLATE_DEFAULTS.tgReqNew, {
          номер: o.no,
          вид: t(`rq.kind.${o.kind}`),
          организация: o.org,
          тема: requestClip(o.topic, 100),
          ссылка: link,
        })
      : fillTemplate(templates.tgReqReply ?? TELEGRAM_TEMPLATE_DEFAULTS.tgReqReply, {
          номер: o.no,
          организация: o.org,
          начало: requestClip(o.text, 120),
          ссылка: link,
        });
  return requestAdminNotice(tx, {
    kind: o.ev === 'new' ? 'request_new' : 'request_reply',
    requestId: o.id,
    n: o.n,
    text,
    now: deps.clock.now(),
  });
}

/**
 * Колокольчик администратора платформы — при чтении (прототип `reqTellAdm`, `reqBellTxt`): «Новый запрос»
 * — всем, сообщение организации после прочитанного — тому, кто ведёт, иначе всем; текст — шаблоны
 * `tgReqNew` и `tgReqReply` без «Открыть: …». Ключ события у человека — повтор ничего не добавляет.
 */
export async function requestAdminBellSync(
  deps: ApiDeps,
  tx: Tx,
  t: (key: string) => string,
  userId: string,
): Promise<number> {
  const now = deps.clock.now();
  const facts = await adminRequestBellFacts(
    tx,
    new Date(now.getTime() - BELL_KEEP_DAYS * 86_400_000),
  );
  if (!facts.length) return 0;
  const templates = await messageTemplates(tx);
  const rows: BellPut[] = [];
  for (const x of facts) {
    const link = requestHref(deps, x.id, 'admin');
    const target = { kind: 'request' as const, id: x.id };
    if (x.status === 'new') {
      const text = fillTemplate(templates.tgReqNew ?? TELEGRAM_TEMPLATE_DEFAULTS.tgReqNew, {
        номер: x.no,
        вид: t(`rq.kind.${x.kind}`),
        организация: x.orgName,
        тема: requestClip(x.topic, 100),
        ссылка: link,
      });
      rows.push({
        userId,
        kind: 'req',
        event: 'req_adm_new',
        target,
        text: requestBellText(text),
        eventKey: `req_adm_new:${x.id}`,
      });
    }
    for (const m of x.replies) {
      const text = fillTemplate(templates.tgReqReply ?? TELEGRAM_TEMPLATE_DEFAULTS.tgReqReply, {
        номер: x.no,
        организация: x.orgName,
        начало: requestClip(m.text, 120),
        ссылка: link,
      });
      rows.push({
        userId,
        kind: 'req',
        event: 'req_adm_reply',
        target,
        text: requestBellText(text),
        eventKey: `req_adm_reply:${x.id}:${m.n}`,
      });
    }
  }
  return putBell(tx, rows, now);
}

/** Текст «Добавлено в справочник «…»: …» (прототип `reqAddDict`). */
export const addedText = (t: (key: string) => string, dict: string, name: string) =>
  formatText(t('rq.added_text'), { dict, name });
