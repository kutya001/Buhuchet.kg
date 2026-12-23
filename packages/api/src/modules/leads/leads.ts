import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  attachLeadDocs,
  discardLeadDraft,
  issueLeadDocsKey,
  leadDocKey,
  leadDocsReady,
  leadDraftDocs,
  leadUploadKey,
  messageTemplates,
  notifyLead,
  openLeadDocs,
  phoneCodes,
  submitLead,
  submitLeadDocs,
  takeRateLimit,
  type LeadDraftDoc,
  type LeadNotice,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import {
  botMessageProblem,
  botTemplate,
  fillTemplate,
  formatPhone,
  LEAD_ALL_LIMIT,
  LEAD_DOC_MAX_BYTES,
  LEAD_DOC_TEXT_KEYS,
  LEAD_DOCS_BY_FORM,
  LEAD_DOCS_IP_LIMIT,
  LEAD_DOCS_OPEN_IP_LIMIT,
  LEAD_DOCS_STEP_HOURS,
  LEAD_IP_WINDOW_SECONDS,
  LEAD_MESSAGES,
  LEAD_TG_TTL_HOURS,
  leadBotMessage,
  leadDocFormatOfType,
  leadDocsManual,
  leadDocsMissing,
  leadSizeOptions,
  pageIpSubject,
  phoneProblem,
  type LeadStatus,
  type TelegramTemplateKey,
} from '@buhuchet/domain';
import {
  ApiError,
  LeadDocsForm,
  LeadDocsKey,
  LeadDocsLead,
  LeadForm,
  LeadRegisterForm,
  LeadSubmitted,
  type LeadDocsData,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { createHash } from 'node:crypto';
import { hashSessionToken, isSessionTokenShape, newLinkToken } from '@buhuchet/adapters/tokens';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { alertTexts, sendPlatformAlert } from '../../jobs/alerts';
import { serverTexts } from '../l10n/texts';
import { issueLeadTgLink, type LeadTgLink } from '../telegram/lead-link';
import { botSiteUrl } from '../telegram/staff-view';
import { removeLeadObjects, storedDocFormat } from './lead-uploads';

/*
 * «Оставить заявку» с лендинга (ТЗ «Лендинг» → «Форма «Оставить заявку»», «Основные технические
 * парадигмы»: «единственный метод без входа на нём — «Оставить заявку» с пределом по адресу IP»;
 * прототип modules/landing.js, landFormBind и leadAdd). Метод без сеанса (`PUBLIC_PATHS` в
 * middleware/session.ts): схема Zod, 400 на неверные данные, предел — в общей таблице `rate_limits`
 * функцией базы `app.lead_submit` (миграция 0089); сообщение администраторам платформы в Telegram — с
 * таблицей и кнопками (поток Т, задача Т6), в очередь в той же транзакции. Защита от спама — без внешних сервисов: не больше
 * 3 заявок в час с адреса, повтор с того же телефона за сутки дописывает комментарий к первой
 * заявке, заявку с заполненным полем-ловушкой сервер не сохраняет, но проверяет и засчитывает в предел
 * как обычную и отвечает так же — по ответу ловушку не распознать.
 *
 * Доработки 23.12.2026, П1 (прототип v215): `POST /leads` — короткая заявка и ключ второго шага на сутки;
 * `POST /leads/docs` — документы по этому ключу или по ссылке администратора; `POST /leads/register` —
 * «Зарегистрироваться», заявка и документы сразу.
 */

const error = { 'application/json': { schema: ApiError } };

/**
 * Шаблоны «Telegram: новая заявка с сайта» и «Telegram: повторная заявка с сайта», пока в справочнике
 * шаблонов их нет (до `db:seed --update`): тот же текст, что в refDB.json (`messageTemplates.tgLead`,
 * `tgLeadRep`).
 */
const TG_LEAD_FALLBACK =
  '📩 Новая заявка с сайта: {фирма}, {имя}, {телефон}, клиентов: {клиентов}. Открыть: {ссылка}';
const TG_LEAD_REP_FALLBACK =
  '🔁 Повторная заявка с сайта: {фирма}, {имя}, {телефон}. Открыть: {ссылка}';

/** {ссылка} — вкладка «Заявки» Админки на этом сайте (прототип v74 leadLink). */
const LEADS_TAB = '/app/orgs/leads';

/** Пометка в начале простого текста сообщения о заявке с тестового стенда (прототип v74 leadTgText). */
export const STAND_MARK = '🧪 Тестовый стенд ';

/**
 * Чей счёт заявок по адресу — как у страницы контрагента по ссылке: первый адрес X-Forwarded-For (его
 * ставит Vercel и Caddy на VPS, входящий от клиента они заменяют), IPv6 — по сети /64. В базе — только
 * SHA-256 адреса со своей приставкой, сам адрес нигде не хранится. Без заголовка (локально, в тестах) —
 * общий счёт «unknown»; на стенде и рабочем сайте это ошибка настройки прокси — пишется предупреждение.
 */
export function leadIpSubject(c: Context<AppEnv>, deps: ApiDeps): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (!forwarded && (deps.config.APP_ENV === 'staging' || deps.config.APP_ENV === 'production')) {
    deps.logger.warn(
      { requestId: c.get('requestId') },
      'нет X-Forwarded-For: предел заявок по адресу общий для всех',
    );
  }
  const subject = forwarded ? pageIpSubject(forwarded) : 'unknown';
  return createHash('sha256').update(`lead:${subject}`, 'utf8').digest('hex');
}

/**
 * Cookie ссылки на бота заявителя (контракт потока Т, доработки 14.11.2026, блок 1): токен ссылки —
 * только этому браузеру и только методу заявки; повтор с того же телефона получает ссылку первой заявки,
 * только если браузер принёс живой токен (`issueLeadTgLink`). Ловушке — тоже, чтобы ответ не отличался.
 */
export const LEAD_TG_COOKIE = 'bu_lead_tg';

function leadTgCookie(c: Context<AppEnv>, deps: ApiDeps, token: string): void {
  const secure =
    deps.config.APP_ENV === 'staging' ||
    deps.config.APP_ENV === 'production' ||
    deps.config.APP_BASE_URL.startsWith('https:');
  setCookie(c, LEAD_TG_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'Strict',
    path: '/api/leads',
    // Срок cookie — срок самой ссылки «Подключить Telegram» (одна константа, `telegram/lead-link.ts`).
    maxAge: LEAD_TG_TTL_HOURS * 3600,
  });
}

/** Ссылка на бота для ответа формы: срок — для «Ссылка на бота действует до …». */
function tgOut(tg: LeadTgLink) {
  if (!tg) return null;
  return 'linked' in tg
    ? { linked: true as const }
    : { url: tg.url, expiresAt: tg.expiresAt.toISOString() };
}

/**
 * Документы новой заявки — под ключи заявки (после транзакции заявки): копия загрузки, у копии — тот же
 * размер и начало файла того же вида, что проверило чтение, — PDF или фото (загрузку по ссылке могли
 * подменить после чтения, копию — нет). Годные — `ready`; негодный остаётся «переносится», «Одобрить» его
 * не возьмёт. Загрузки черновика удаляются. Ошибки — в журнал: заявка уже сохранена.
 */
async function moveLeadDocs(
  deps: ApiDeps,
  leadId: string,
  docs: readonly { id: string; size: number; contentType: string }[],
): Promise<void> {
  const ok: string[] = [];
  for (const doc of docs) {
    const key = leadDocKey(leadId, doc.id);
    try {
      if (!(await deps.storage.copy(leadUploadKey(doc.id), key))) continue;
      const stored = await deps.storage.stat(key);
      if (
        stored &&
        stored.size === doc.size &&
        stored.size <= LEAD_DOC_MAX_BYTES &&
        (await storedDocFormat(deps, key)) === leadDocFormatOfType(doc.contentType)
      ) {
        ok.push(doc.id);
      } else {
        await removeLeadObjects(deps, [key]);
      }
    } catch (err) {
      deps.logger.error({ err }, 'заявка: документ не перенесён');
    }
  }
  if (ok.length) {
    const state = await leadDocsReady(deps.db, leadId, ok).catch((err: unknown) => {
      deps.logger.error({ err }, 'заявка: документы не отмечены загруженными');
      return undefined;
    });
    // Заявку уже удалили: строк документов нет, и копии никто не найдёт — удаляются сразу.
    if (state === null)
      await removeLeadObjects(
        deps,
        ok.map((id) => leadDocKey(leadId, id)),
      );
  }
  if (ok.length < docs.length) {
    deps.logger.warn(
      { lead: leadId, moved: ok.length, docs: docs.length },
      'заявка: не все документы перенесены',
    );
  }
}

/** «Много заявок за час: N» — не чаще раза в столько секунд (Н-25, П18). */
export const LEAD_FLOOD_ALERT_EVERY_SECONDS = 3600;

/**
 * Заявка сверх общего предела за час (аудит 06.12.2026, Н-25; ТЗ «Доработки 06.12.2026», П18): сама заявка
 * сохранена без сообщения, администраторам платформы — одно «Много заявок за час: N» не чаще раза в час.
 * После записи заявки, вне транзакции; не бросает: заявитель всё равно видит «Спасибо!».
 */
async function leadFloodAlert(deps: ApiDeps, n: number): Promise<void> {
  try {
    const t = await alertTexts(deps);
    await sendPlatformAlert(deps, {
      key: 'lead-flood',
      everySeconds: LEAD_FLOOD_ALERT_EVERY_SECONDS,
      text: t('alert.lead_flood', { n, max: LEAD_ALL_LIMIT }),
    });
  } catch (err) {
    deps.logger.error({ err }, 'заявка: оповещение «Много заявок за час» не отправлено');
  }
}

type LeadPhoneCodes = Awaited<ReturnType<typeof phoneCodes>>;

/** Телефон — по маске страны, «Сколько клиентов ведёте» — вариант из действующего словаря, как в форме. */
async function checkContact(
  deps: ApiDeps,
  form: { phone: string; size: string },
): Promise<{ codes: LeadPhoneCodes; t: Awaited<ReturnType<typeof serverTexts>> }> {
  const codes = await phoneCodes(deps.db);
  const bad = (field: string, message: string) =>
    apiFail(400, 'validation_failed', 'Неверные данные запроса', [{ path: [field], message }]);
  if (phoneProblem(form.phone, codes)) bad('phone', 'land.e.phone');
  const t = await serverTexts(deps);
  if (!leadSizeOptions(t('land.f.size.opts')).includes(form.size)) bad('size', 'land.e.size');
  return { codes, t };
}

interface NoticeLead {
  id: string;
  firm: string;
  name: string;
  phone: string;
  size: string;
  status: LeadStatus;
  repeat: boolean;
  /** Сколько документов приложено вторым шагом; у самой заявки — null. */
  docs: number | null;
}

/**
 * Сообщение администраторам платформы о заявке (прототип v74 leadNotify, v103 `leadMsg`): о новой, о
 * повторной за сутки и о приложенных документах; таблица и кнопки «Взять в работу», «Отклонить», «Открыть в
 * Админке», простой текст — одной строкой. Заявка со стенда сохраняется только на стенде (своя база) —
 * с пометкой в начале (решение заказчика 06.11.2026). Бота нет — null.
 */
async function leadNotices(
  deps: ApiDeps,
  codes: LeadPhoneCodes,
  t: Awaited<ReturnType<typeof serverTexts>>,
): Promise<((lead: NoticeLead) => LeadNotice) | null> {
  if (!deps.telegram) return null;
  const templates = await messageTemplates(deps.db);
  const stand = deps.config.APP_ENV === 'staging';
  const link = new URL(LEADS_TAB, deps.config.APP_BASE_URL).href;
  const tpl = (key: TelegramTemplateKey) => botTemplate(key, templates[key]);
  return (lead) => {
    const phone = formatPhone(lead.phone, codes);
    const plain =
      (stand ? STAND_MARK : '') +
      fillTemplate(
        lead.repeat
          ? (templates.tgLeadRep ?? TG_LEAD_REP_FALLBACK)
          : (templates.tgLead ?? TG_LEAD_FALLBACK),
        {
          // У короткой заявки фирмы ещё нет (прототип v215 leadTgText).
          фирма: lead.firm || t('leads.no_firm'),
          имя: lead.name,
          телефон: phone,
          клиентов: lead.size,
          ссылка: link,
        },
      );
    const message = leadBotMessage({
      id: lead.id,
      firm: lead.firm,
      name: lead.name,
      phone,
      size: lead.size,
      status: lead.status,
      statusName: t(`status.lead.${lead.status}`),
      repeat: lead.repeat,
      docs: lead.docs,
      stand,
      link: botSiteUrl(deps, LEADS_TAB),
      plain,
      texts: {
        head: lead.docs
          ? t('telegram.lead.docs_head')
          : tpl(lead.repeat ? 'tgLeadRepHead' : 'tgLeadHead'),
        work: tpl('tgBtnLeadWork'),
        no: tpl('tgBtnLeadNo'),
        open: tpl('tgBtnLeadOpen'),
        firm: t('telegram.lead.firm'),
        size: t('telegram.lead.size'),
        contact: t('telegram.lead.contact'),
        status: t('telegram.lead.status'),
        docs: t('leads.col.docs'),
      },
    });
    const problem = botMessageProblem(message);
    if (problem) {
      // Шаблон кнопки испортили в справочнике — заявка всё равно доходит, прежним текстом.
      deps.logger.error({ problem }, 'Telegram: сообщение о заявке собрано неверно');
      return { text: plain, message: { text: plain } };
    }
    return { text: plain, message };
  };
}

/**
 * Документы черновика для заявки: все обязательные загружены и проверены; у фото и нераспознанного документа
 * (П11; прототип v211 ldManual, ldCheck) руководитель и юридический адрес вписываются вручную и обязательны.
 * Не хватает — 400 под полями формы.
 */
async function checkedDraft(tx: Tx, form: LeadDocsData, now: Date): Promise<LeadDraftDoc[]> {
  const draft = await leadDraftDocs(tx, form.draft, now);
  const ready = draft.filter((d) => d.state === 'ready');
  const missing = leadDocsMissing(
    form.form,
    ready.map((d) => d.kind),
  );
  if (missing.length) {
    apiFail(
      400,
      'validation_failed',
      'Неверные данные запроса',
      missing.map((kind) => ({
        path: ['docs', kind],
        message: LEAD_DOC_TEXT_KEYS[kind].replace('land.f.doc.', 'land.e.doc.'),
      })),
    );
  }
  const need = LEAD_DOCS_BY_FORM[form.form];
  if (leadDocsManual(ready.filter((d) => need.includes(d.kind)))) {
    const empty = [
      ...(form.head ? [] : [{ path: ['head'], message: 'land.e.head' }]),
      ...(form.address ? [] : [{ path: ['address'], message: 'land.e.addr' }]),
    ];
    if (empty.length) apiFail(400, 'validation_failed', 'Неверные данные запроса', empty);
  }
  return draft;
}

/** Файлы документов заявки — после транзакции: размер и тип — какие проверило чтение черновика. */
function docFiles(draft: readonly LeadDraftDoc[], ids: readonly string[]) {
  const byId = new Map(draft.map((d) => [d.id, d]));
  return ids.map((id) => ({
    id,
    size: byId.get(id)?.sizeBytes ?? -1,
    contentType: byId.get(id)?.contentType ?? '',
  }));
}

const priorOf = (c: Context<AppEnv>) => getCookie(c, LEAD_TG_COOKIE) ?? null;
const priorHashOf = (prior: string | null) =>
  prior && isSessionTokenShape(prior) ? hashSessionToken(prior) : null;

const limited = () =>
  apiFail(429, 'lead_limited', 'Слишком много заявок с этого адреса. Попробуйте через час');

export const submitLeadRoute = createRoute({
  method: 'post',
  path: '/leads',
  tags: ['leads'],
  summary: 'Оставить короткую заявку с лендинга (без входа)',
  request: { body: { required: true, content: { 'application/json': { schema: LeadForm } } } },
  responses: {
    200: {
      description:
        '«Спасибо!»: заявка принята (или отмечена повтором заявки с того же телефона за сутки, или отброшена ловушкой) и ключ «Приложить документы»; сверх 50 заявок за час со всех адресов — сохранена без сообщения в Telegram, администраторам одно «Много заявок за час: N» в час',
      content: { 'application/json': { schema: LeadSubmitted } },
    },
    400: { description: 'Неверные данные формы, номер не по маске страны', content: error },
    429: {
      description: 'Больше 3 заявок за час с этого адреса (`lead_limited`)',
      content: error,
    },
  },
});

export function submitLeadHandler(deps: ApiDeps): RouteHandler<typeof submitLeadRoute, AppEnv> {
  return async (c) => {
    const form = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    const { codes, t } = await checkContact(deps, form);
    // Поле-ловушка заполнено — так делают боты: заявка засчитывается в предел, но не сохраняется.
    const trap = form.website.trim() !== '';
    const notice = trap ? null : await leadNotices(deps, codes, t);
    const now = deps.clock.now();
    const prior = priorOf(c);
    const key = newLinkToken();
    const res = await submitLead(
      deps.db,
      {
        ipSubject: leadIpSubject(c, deps),
        name: form.name,
        firm: '',
        phone: form.phone,
        size: form.size,
        telegram: '',
        note: '',
        fromStand: deps.config.APP_ENV === 'staging',
        trap,
        // О повторе — имя, фирма и статус сохранённой заявки (прототип `leadMsg(o.dup ? o.lead : o)`).
        notify: notice && ((saved) => notice({ ...saved, phone: form.phone, docs: null })),
        now,
      },
      async (tx, r) => {
        if (r.outcome === 'limited') return null;
        if (r.leadId) {
          await issueLeadDocsKey(tx, {
            leadId: r.leadId,
            hash: hashSessionToken(key),
            priorHash: priorHashOf(prior),
            now,
            ttlHours: LEAD_DOCS_STEP_HOURS,
          });
        }
        const tg = await issueLeadTgLink(tx, {
          leadId: r.leadId,
          repeat: r.outcome === 'repeat',
          prior,
          now,
          botUsername: deps.config.TELEGRAM_BOT_USERNAME,
        });
        return { tg };
      },
    );
    if (res.outcome === 'limited' || !res.extra) return limited();
    const { tg } = res.extra;
    if (tg && 'token' in tg) leadTgCookie(c, deps, tg.token);
    if (res.flood !== null) await leadFloodAlert(deps, res.flood);
    deps.logger.info(
      { requestId: c.get('requestId'), lead: res.leadId, outcome: res.outcome, flood: res.flood },
      'заявка с лендинга',
    );
    return c.json(
      {
        ok: true as const,
        tg: tgOut(tg),
        docs: {
          key,
          expiresAt: new Date(now.getTime() + LEAD_DOCS_STEP_HOURS * 3_600_000).toISOString(),
        },
      },
      200,
    );
  };
}

export const registerLeadRoute = createRoute({
  method: 'post',
  path: '/leads/register',
  tags: ['leads'],
  summary: '«Зарегистрироваться»: заявка и документы одной формой (без входа)',
  request: {
    body: { required: true, content: { 'application/json': { schema: LeadRegisterForm } } },
  },
  responses: {
    200: {
      description:
        '«Спасибо!»: заявка с документами принята; повтор с того же телефона за сутки — документы приложены к первой заявке, если их там ещё нет; ловушка отброшена',
      content: { 'application/json': { schema: LeadSubmitted } },
    },
    400: {
      description:
        'Неверные данные формы, номер не по маске страны, не приложены или не проверены документы формы',
      content: error,
    },
    409: {
      description: 'Документы черновика не перенеслись в заявку (`lead_docs_missing`)',
      content: error,
    },
    429: {
      description: 'Больше 3 заявок за час с этого адреса (`lead_limited`)',
      content: error,
    },
  },
});

export function registerLeadHandler(deps: ApiDeps): RouteHandler<typeof registerLeadRoute, AppEnv> {
  return async (c) => {
    const form = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    const { codes, t } = await checkContact(deps, form);
    const trap = form.website.trim() !== '';
    const notice = trap ? null : await leadNotices(deps, codes, t);
    const now = deps.clock.now();
    const prior = priorOf(c);
    // Документы формы — в черновике; в той же транзакции, что заявка, они становятся её документами, у
    // ловушки — убираются; ссылка на бота — тоже здесь (поток Т). Проверка документов — у любой заявки, и
    // у ловушки: по ответу её не отличить.
    const res = await submitLead(
      deps.db,
      {
        ipSubject: leadIpSubject(c, deps),
        name: form.name,
        firm: form.firm,
        phone: form.phone,
        size: form.size,
        telegram: form.telegram,
        note: form.note,
        fromStand: deps.config.APP_ENV === 'staging',
        trap,
        notify: notice && ((saved) => notice({ ...saved, phone: form.phone, docs: null })),
        now,
      },
      async (tx, r) => {
        if (r.outcome === 'limited') return null;
        const draft = await checkedDraft(tx, form, now);
        const data = {
          now,
          form: form.form,
          inn: form.inn,
          okpo: form.okpo,
          address: form.address,
          head: form.head,
          draft: form.draft,
        };
        let docs: string[] = [];
        let drop: string[];
        if (r.outcome === 'created') {
          const out = await submitLeadDocs(tx, { leadId: r.leadId!, ...data });
          if (out.missing) apiFail(409, 'lead_docs_missing', 'Документы заявки не загрузились');
          docs = out.docs;
          drop = out.dropped;
        } else if (r.outcome === 'repeat') {
          const out = await attachLeadDocs(tx, {
            ...data,
            firm: form.firm,
            by: { leadId: r.leadId! },
            priorHash: priorHashOf(prior),
          });
          if (out.outcome === 'missing')
            apiFail(409, 'lead_docs_missing', 'Документы заявки не загрузились');
          if (out.outcome === 'ok') {
            docs = out.docs;
            drop = out.dropped;
          } else {
            // У первой заявки документы уже есть (или она закрыта): ответ тот же, чужому это не видно.
            drop = await discardLeadDraft(tx, form.draft);
          }
        } else {
          drop = await discardLeadDraft(tx, form.draft);
        }
        const tg = await issueLeadTgLink(tx, {
          leadId: r.leadId,
          repeat: r.outcome === 'repeat',
          prior,
          now,
          botUsername: deps.config.TELEGRAM_BOT_USERNAME,
        });
        return { docs: docFiles(draft, docs), drop, tg };
      },
    );
    if (res.outcome === 'limited' || !res.extra) return limited();
    const { docs, drop, tg } = res.extra;
    if (res.leadId && docs.length) await moveLeadDocs(deps, res.leadId, docs);
    await removeLeadObjects(deps, [...docs.map((d) => d.id), ...drop].map(leadUploadKey));
    if (tg && 'token' in tg) leadTgCookie(c, deps, tg.token);
    if (res.flood !== null) await leadFloodAlert(deps, res.flood);
    deps.logger.info(
      {
        requestId: c.get('requestId'),
        lead: res.leadId,
        outcome: res.outcome,
        docs: docs.length,
        flood: res.flood,
      },
      'регистрация с лендинга',
    );
    return c.json({ ok: true as const, tg: tgOut(tg), docs: null }, 200);
  };
}

/** Второй шаг: попытки приложить документы и открыть ссылку администратора — с одного адреса за час. */
const LEAD_DOCS_RATE_LIMIT: RateLimit = {
  kind: 'lead-docs',
  max: LEAD_DOCS_IP_LIMIT,
  windowSeconds: LEAD_IP_WINDOW_SECONDS,
};
const LEAD_DOCS_OPEN_RATE_LIMIT: RateLimit = {
  kind: 'lead-docs-open',
  max: LEAD_DOCS_OPEN_IP_LIMIT,
  windowSeconds: LEAD_IP_WINDOW_SECONDS,
};

export const openLeadDocsRoute = createRoute({
  method: 'post',
  path: '/leads/docs/open',
  tags: ['leads'],
  summary: 'Чья заявка по ссылке «Запросить документы» (без входа)',
  request: { body: { required: true, content: { 'application/json': { schema: LeadDocsKey } } } },
  responses: {
    200: {
      description: 'Имя и телефон заявителя',
      content: { 'application/json': { schema: LeadDocsLead } },
    },
    400: { description: 'Ключ не того вида', content: error },
    409: {
      description: 'Ссылка не действует или заявка документов не ждёт (`lead_docs_closed`)',
      content: error,
    },
    429: { description: 'Слишком много попыток с этого адреса (`lead_limited`)', content: error },
  },
});

export function openLeadDocsHandler(deps: ApiDeps): RouteHandler<typeof openLeadDocsRoute, AppEnv> {
  return async (c) => {
    c.header('Cache-Control', 'no-store');
    const slot = await takeRateLimit(deps.db, LEAD_DOCS_OPEN_RATE_LIMIT, leadIpSubject(c, deps));
    if (!slot.ok) return limited();
    const lead = await openLeadDocs(
      deps.db,
      hashSessionToken(c.req.valid('json').key),
      deps.clock.now(),
    );
    if (!lead) apiFail(409, 'lead_docs_closed', LEAD_MESSAGES.lead_docs_closed);
    return c.json(
      { name: lead.name, phone: formatPhone(lead.phone, await phoneCodes(deps.db)) },
      200,
    );
  };
}

export const attachLeadDocsRoute = createRoute({
  method: 'post',
  path: '/leads/docs',
  tags: ['leads'],
  summary: 'Второй шаг заявки: приложить документы (без входа)',
  request: { body: { required: true, content: { 'application/json': { schema: LeadDocsForm } } } },
  responses: {
    200: {
      description: 'Документы приложены к заявке; ссылка «Подключить Telegram»',
      content: { 'application/json': { schema: LeadSubmitted } },
    },
    400: {
      description: 'Неверные данные формы, не приложены или не проверены документы',
      content: error,
    },
    409: {
      description:
        'Заявка документов больше не ждёт (`lead_docs_closed`) или документы не перенеслись (`lead_docs_missing`)',
      content: error,
    },
    429: { description: 'Слишком много попыток с этого адреса (`lead_limited`)', content: error },
  },
});

/** Документы по ключу второго шага (прототип v215 leadDocsAdd): ключ гаснет вместе с отправкой. */
export function attachLeadDocsHandler(
  deps: ApiDeps,
): RouteHandler<typeof attachLeadDocsRoute, AppEnv> {
  return async (c) => {
    const form = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    // До проверки черновика: попытка с чужим ключом или пустой формой тоже считается.
    const slot = await takeRateLimit(deps.db, LEAD_DOCS_RATE_LIMIT, leadIpSubject(c, deps));
    if (!slot.ok) return limited();
    const t = await serverTexts(deps);
    const notice = await leadNotices(deps, await phoneCodes(deps.db), t);
    const now = deps.clock.now();
    const prior = priorOf(c);
    const done = await deps.db.transaction(async (tx) => {
      const draft = await checkedDraft(tx, form, now);
      const out = await attachLeadDocs(tx, {
        now,
        form: form.form,
        firm: form.firm,
        inn: form.inn,
        okpo: form.okpo,
        address: form.address,
        head: form.head,
        draft: form.draft,
        by: { hash: hashSessionToken(form.key) },
        priorHash: priorHashOf(prior),
      });
      if (out.outcome !== 'ok') return out;
      if (notice) {
        await notifyLead(
          tx,
          out.lead.id,
          out.eventId,
          notice({ ...out.lead, repeat: true, docs: out.docs.length }),
          now,
        );
      }
      const tg = await issueLeadTgLink(tx, {
        leadId: out.lead.id,
        repeat: true,
        prior,
        now,
        botUsername: deps.config.TELEGRAM_BOT_USERNAME,
      });
      return { ...out, files: docFiles(draft, out.docs), tg };
    });
    if (done.outcome !== 'ok') {
      return done.outcome === 'missing'
        ? apiFail(409, 'lead_docs_missing', 'Документы заявки не загрузились')
        : apiFail(409, 'lead_docs_closed', LEAD_MESSAGES.lead_docs_closed);
    }
    await moveLeadDocs(deps, done.lead.id, done.files);
    await removeLeadObjects(deps, [...done.docs, ...done.dropped].map(leadUploadKey));
    if (done.tg && 'token' in done.tg) leadTgCookie(c, deps, done.tg.token);
    deps.logger.info(
      { requestId: c.get('requestId'), lead: done.lead.id, docs: done.docs.length },
      'документы приложены к заявке',
    );
    return c.json({ ok: true as const, tg: tgOut(done.tg), docs: null }, 200);
  };
}
