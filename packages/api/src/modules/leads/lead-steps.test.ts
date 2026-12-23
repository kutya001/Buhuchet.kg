import { createFakeTelegram, type MemoryStorage } from '@buhuchet/adapters';
import { createFakeDocumentReader } from '@buhuchet/adapters/documents';
import { schema } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import { LEAD_DOCS_IP_LIMIT, LEAD_DOCS_OPEN_IP_LIMIT } from '@buhuchet/domain';
import {
  AdminLeadCard,
  ApiError,
  LeadDocsLead,
  LeadDocsLink,
  LeadSubmitted,
} from '@buhuchet/shared';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import {
  apiRequest,
  createStaffFixture,
  leadDocDraft,
  sendToBot,
  signIn,
  telegramUpdate,
  TEST_ORIGIN,
  TEST_PASSWORD,
} from '../../testing';

// Заявка в два шага (доработки 22.12.2026, П6; прототип v215 modules/landing.js, lead-docs.js): короткая
// форма → ключ второго шага → документы; ссылка администратора «Запросить документы».
describe.skipIf(!databaseAvailable())('заявка с лендинга в два шага', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let app: ReturnType<typeof createApp>;
  let admin: string;
  let owner: string;
  let n = 0;
  const tg = createFakeTelegram();

  const guest = (path: string, body: unknown, ip: string, cookie = '') =>
    app.request(path, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'x-forwarded-for': ip,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  const failure = async (res: Response) => ApiError.parse(await res.json()).error.code;

  /** Короткая заявка: свои телефон и адрес; ответ и строка базы. */
  const short = async (over: Record<string, unknown> = {}) => {
    n += 1;
    const phone = `+996700${String(700000 + n)}`;
    const ip = `198.19.0.${n}`;
    const body = {
      name: 'Айгуль Садыкова',
      phone,
      size: '21–50',
      consent: true,
      website: '',
      ...over,
    };
    const res = await guest('/api/leads', body, ip);
    expect(res.status, await res.clone().text()).toBe(200);
    const sent = LeadSubmitted.parse(await res.json());
    // Cookie браузера, отправившего заявку: ключ его ссылки на бота.
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    return { ip, phone, body, sent, cookie, row: await leadOf(phone) };
  };
  const leadOf = async (phone: string) =>
    (
      await f.t.admin.db
        .select()
        .from(schema.platformLeads)
        .where(eq(schema.platformLeads.phone, phone))
    )[0]!;
  const eventsOf = async (id: string) =>
    (
      await f.t.admin.db
        .select({ kind: schema.platformLeadEvents.kind })
        .from(schema.platformLeadEvents)
        .where(eq(schema.platformLeadEvents.leadId, id))
        .orderBy(schema.platformLeadEvents.id)
    ).map((e) => e.kind);
  const draftOf = async () =>
    (
      await leadDocDraft(app, f.deps.storage as MemoryStorage, [
        { kind: 'gns_cert', content: '%PDF-scan' },
      ])
    ).draft;
  const docsForm = async (key: string, over: Record<string, unknown> = {}) => ({
    key,
    form: 'ip',
    firm: 'ИП Садыкова',
    inn: '21811201810001',
    okpo: '',
    address: 'г. Бишкек, ул. Токтогула, 1',
    head: 'Садыкова Айгуль',
    draft: await draftOf(),
    ...over,
  });
  const open = (key: string, ip = '198.19.9.9') => guest('/api/leads/docs/open', { key }, ip);
  const adminLink = async (id: string) => {
    const res = await apiRequest(app, 'POST', `/api/admin/leads/${id}/docs-link`, admin);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const link = LeadDocsLink.parse(await res.json());
    return { ...link, key: link.url.split('/').at(-1)! };
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    app = createApp({
      ...f.deps,
      documents: createFakeDocumentReader({}),
      telegram: tg,
      config: { ...f.deps.config, TELEGRAM_BOT_USERNAME: 'buh_test_bot' },
    });
    admin = await signIn(app, 'platform-admin', TEST_PASSWORD);
    owner = await signIn(app, 'owner-a', TEST_PASSWORD);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('короткая форма: только имя, телефон и число клиентов; ответ — ключ второго шага, в базе он только хешем', async () => {
    const { row, sent } = await short();
    expect(row).toMatchObject({
      name: 'Айгуль Садыкова',
      firm: '',
      size: '21–50',
      legalForm: null,
      docsAt: null,
      status: 'new',
    });
    expect(sent.docs?.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const tokens = await f.t.admin.db
      .select()
      .from(schema.platformLeadDocsTokens)
      .where(eq(schema.platformLeadDocsTokens.leadId, row.id));
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ source: 'form', sealed: null });
    expect(JSON.stringify(tokens)).not.toContain(sent.docs!.key);
    expect(await eventsOf(row.id)).toEqual(['created']);
  });

  it('второй шаг: документы — в той же заявке, администраторам — запись в истории; ключ гаснет, а имени и телефона не отдаёт', async () => {
    const { row, sent, phone, ip } = await short();
    const key = sent.docs!.key;
    // Ключ формы мог получить тот, кто назвал чужой телефон: чья заявка, он не говорит.
    const who = await open(key);
    expect([who.status, await failure(who)]).toEqual([409, 'lead_docs_closed']);
    // Без документа — отказ, ключ ещё действует.
    const empty = await guest('/api/leads/docs', await docsForm(key, { draft: null }), ip);
    expect(empty.status).toBe(400);

    const form = await docsForm(key);
    const res = await guest('/api/leads/docs', form, ip);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(LeadSubmitted.parse(await res.json()).docs).toBeNull();
    const after = await leadOf(phone);
    expect(after).toMatchObject({
      id: row.id,
      firm: 'ИП Садыкова',
      legalForm: 'ip',
      inn: '21811201810001',
      docsState: 'ready',
    });
    expect(after.docsAt).not.toBeNull();
    expect(await eventsOf(row.id)).toEqual(['created', 'docs_in']);
    // Второй раз тем же ключом не приложить.
    const twice = await guest('/api/leads/docs', { ...form, draft: await draftOf() }, ip);
    expect([twice.status, await failure(twice)]).toEqual([409, 'lead_docs_closed']);
  });

  it('чужой, истёкший и неверного вида ключ; заявка с «Отказом» документов не ждёт', async () => {
    const wrong = await open('A'.repeat(43));
    expect([wrong.status, await failure(wrong)]).toEqual([409, 'lead_docs_closed']);
    expect((await open('короткий')).status).toBe(400);

    const late = await short();
    await f.t.admin.db
      .update(schema.platformLeadDocsTokens)
      .set({ expiresAt: sql`${schema.platformLeadDocsTokens.createdAt} - interval '1 hour'` })
      .where(eq(schema.platformLeadDocsTokens.leadId, late.row.id));
    const form = await docsForm(late.sent.docs!.key);
    expect((await guest('/api/leads/docs', form, late.ip)).status).toBe(409);
    expect((await leadOf(late.phone)).legalForm).toBeNull();

    const refused = await short();
    await f.t.admin.db
      .update(schema.platformLeads)
      .set({ status: 'rejected' })
      .where(eq(schema.platformLeads.id, refused.row.id));
    const closed = await guest(
      '/api/leads/docs',
      await docsForm(refused.sent.docs!.key),
      refused.ip,
    );
    expect([closed.status, await failure(closed)]).toEqual([409, 'lead_docs_closed']);
  });

  it('повтор с чужого браузера: ключ выдан, но данных первой заявки по нему не видно, и ответ тот же, что у новой', async () => {
    const first = await short({ name: 'Первое Имя' });
    const res = await guest('/api/leads', { ...first.body, name: 'Чужое Имя' }, '198.19.8.1');
    const again = LeadSubmitted.parse(await res.json());
    expect(Object.keys(again).sort()).toEqual(Object.keys(first.sent).sort());
    expect((await leadOf(first.phone)).name).toBe('Первое Имя');
    expect((await open(again.docs!.key)).status).toBe(409);
  });

  it('поле-ловушка: ответ как обычный, заявки нет, ключ из ответа ничего не даёт', async () => {
    n += 1;
    const phone = `+996700${String(700000 + n)}`;
    const res = await guest(
      '/api/leads',
      { name: 'Спам', phone, size: '21–50', consent: true, website: 'http://spam.example' },
      '198.19.7.1',
    );
    expect(res.status).toBe(200);
    const sent = LeadSubmitted.parse(await res.json());
    expect(await leadOf(phone)).toBeUndefined();
    expect(sent.docs).not.toBeNull();
    const docs = await guest('/api/leads/docs', await docsForm(sent.docs!.key), '198.19.7.1');
    expect([docs.status, await failure(docs)]).toEqual([409, 'lead_docs_closed']);
  });

  it('«Запросить документы»: ссылка на 30 дней, повторно — та же; WhatsApp — запись в истории, Telegram без подключения — отказ; по ссылке — документы', async () => {
    const { row, phone } = await short();
    const link = await adminLink(row.id);
    expect(link.url).toMatch(/\/docs\/[A-Za-z0-9_-]{43}$/);
    expect(link.text).toContain(link.url);
    expect(link.tgLinked).toBe(false);
    expect((await adminLink(row.id)).url).toBe(link.url);
    // В базе ссылка — хешем и зашифрованной.
    const tokens = await f.t.admin.db
      .select()
      .from(schema.platformLeadDocsTokens)
      .where(eq(schema.platformLeadDocsTokens.leadId, row.id));
    expect(tokens.filter((x) => x.source === 'admin')).toHaveLength(1);
    expect(JSON.stringify(tokens)).not.toContain(link.key);

    const ask = (way: string) =>
      apiRequest(app, 'POST', `/api/admin/leads/${row.id}/docs-ask`, admin, { way });
    const off = await ask('telegram');
    expect([off.status, await failure(off)]).toEqual([409, 'lead_tg_off']);
    expect(await eventsOf(row.id)).toEqual(['created']);
    const asked = await ask('whatsapp');
    expect(asked.status).toBe(200);
    expect(AdminLeadCard.parse(await asked.json()).id).toBe(row.id);
    expect(await eventsOf(row.id)).toEqual(['created', 'docs_ask']);
    expect((await ask('почтой')).status).toBe(400);

    const who = await open(link.key);
    expect(who.headers.get('cache-control')).toBe('no-store');
    expect(LeadDocsLead.parse(await who.json())).toEqual({
      name: 'Айгуль Садыкова',
      phone: `+996 700 700 ${phone.slice(-3)}`,
    });
    const res = await guest('/api/leads/docs', await docsForm(link.key), '198.19.6.1');
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await leadOf(phone)).legalForm).toBe('ip');
    // Документы есть — ссылка погасла, новую не выдаём.
    expect((await open(link.key)).status).toBe(409);
    const closed = await apiRequest(app, 'POST', `/api/admin/leads/${row.id}/docs-link`, admin);
    expect([closed.status, await failure(closed)]).toEqual([409, 'lead_docs_closed']);
  });

  it('(О-225) документы не из браузера заявки — чужое подключение Telegram и его ссылка снимаются: по ссылке администратора и при повторе; из своего браузера — остаются', async () => {
    const link = async (l: Awaited<ReturnType<typeof short>>) => {
      n += 1;
      const start = /start=(l_[A-Za-z0-9_-]+)/.exec(
        l.sent.tg && 'url' in l.sent.tg ? l.sent.tg.url : '',
      )![1]!;
      expect((await sendToBot(app, telegramUpdate(`/start ${start}`, 7000 + n))).status).toBe(200);
      expect((await leadOf(l.phone)).tgChatId).toBe(7000 + n);
      return start;
    };
    const textOf = async (id: string) =>
      (
        await f.t.admin.db
          .select({ kind: schema.platformLeadEvents.kind, text: schema.platformLeadEvents.text })
          .from(schema.platformLeadEvents)
          .where(eq(schema.platformLeadEvents.leadId, id))
      ).find((e) => e.kind === 'docs_in')?.text;
    const tokensOf = (id: string) =>
      f.t.admin.db.$count(schema.platformLeadTgTokens, eq(schema.platformLeadTgTokens.leadId, id));

    // Чужой человек назвал телефон первым и подключил свой Telegram; хозяин прислал документы по ссылке.
    const alien = await short();
    const old = await link(alien);
    const { key } = await adminLink(alien.row.id);
    const byLink = await guest('/api/leads/docs', await docsForm(key), '198.19.4.1');
    expect(byLink.status, await byLink.clone().text()).toBe(200);
    expect(LeadSubmitted.parse(await byLink.json()).tg).toMatchObject({
      url: expect.stringContaining('start=l_'),
    });
    expect(await leadOf(alien.phone)).toMatchObject({ legalForm: 'ip', tgChatId: null });
    expect(await textOf(alien.row.id)).toBe('1 tg');
    // Старая ссылка больше не подключает.
    await sendToBot(app, telegramUpdate(`/start ${old}`, 7999));
    expect((await leadOf(alien.phone)).tgChatId).toBeNull();

    // Повтор короткой формы с другого устройства: ключ `repeat` без cookie первой заявки.
    const second = await short();
    await link(second);
    const again = LeadSubmitted.parse(
      await (await guest('/api/leads', second.body, '198.19.4.2')).json(),
    );
    const byRepeat = await guest('/api/leads/docs', await docsForm(again.docs!.key), '198.19.4.2');
    expect(byRepeat.status, await byRepeat.clone().text()).toBe(200);
    expect((await leadOf(second.phone)).tgChatId).toBeNull();
    expect(await textOf(second.row.id)).toBe('1 other tg');

    // Свой браузер (cookie ссылки на бота) — подключение остаётся, и по ссылке администратора тоже.
    for (const way of ['form', 'admin'] as const) {
      const own = await short();
      await link(own);
      const k = way === 'form' ? own.sent.docs!.key : (await adminLink(own.row.id)).key;
      const res = await guest('/api/leads/docs', await docsForm(k), own.ip, own.cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      expect((await leadOf(own.phone)).tgChatId, way).not.toBeNull();
      expect(await textOf(own.row.id)).toBe('1');
      expect(await tokensOf(own.row.id)).toBeGreaterThan(0);
    }
  });

  it('«Запросить документы» в Telegram: бот присылает ссылку, запись — после отправки; не ушло — отказ без записи', async () => {
    const l = await short();
    n += 1;
    const chat = 7000 + n;
    await f.t.admin.db
      .update(schema.platformLeads)
      .set({ tgChatId: chat, tgLinkedAt: new Date() })
      .where(eq(schema.platformLeads.id, l.row.id));
    const ask = () =>
      apiRequest(app, 'POST', `/api/admin/leads/${l.row.id}/docs-ask`, admin, { way: 'telegram' });
    tg.failNext({ ok: false, errorCode: 403, description: 'bot was blocked', permanent: true });
    const failed = await ask();
    expect([failed.status, await failure(failed)]).toEqual([409, 'lead_tg_failed']);
    expect(await eventsOf(l.row.id)).toEqual(['created']);

    const res = await ask();
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await eventsOf(l.row.id)).toEqual(['created', 'docs_ask']);
    const { url } = await adminLink(l.row.id);
    const message = tg.sent.filter((m) => m.chatId === chat).at(-1)!;
    expect(message.text).toContain('Айгуль Садыкова');
    expect(message.text).toContain(url);
  });

  it('полная форма поверх короткой заявки без документов: та же заявка получает документы', async () => {
    const l = await short();
    const { key: _key, ...docs } = await docsForm('-');
    const res = await guest(
      '/api/leads/register',
      { ...l.body, ...docs, telegram: '', note: '' },
      l.ip,
      l.cookie,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await leadOf(l.phone)).toMatchObject({
      id: l.row.id,
      legalForm: 'ip',
      firm: 'ИП Садыкова',
    });
    expect(await eventsOf(l.row.id)).toEqual(['created', 'repeat', 'docs_in']);
  });

  it('открытие ссылки администратора — не чаще предела с одного адреса', async () => {
    let last = 0;
    for (let i = 0; i <= LEAD_DOCS_OPEN_IP_LIMIT && last !== 429; i += 1)
      last = (await open('C'.repeat(43), '198.19.3.1')).status;
    expect(last).toBe(429);
  });

  it('ссылка заявителю — только администратору платформы', async () => {
    const { row } = await short();
    for (const [cookie, status] of [
      [owner, 403],
      ['', 401],
    ] as const) {
      for (const [path, body] of [
        ['docs-link', undefined],
        ['docs-ask', { way: 'whatsapp' }],
      ] as const) {
        const res = await apiRequest(
          app,
          'POST',
          `/api/admin/leads/${row.id}/${path}`,
          cookie,
          body,
        );
        expect(res.status, path).toBe(status);
      }
    }
    expect(await eventsOf(row.id)).toEqual(['created']);
  });

  it('роль приложения таблицу ключей не читает', async () => {
    await expect(f.t.app.db.select().from(schema.platformLeadDocsTokens)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });

  it('с одного адреса документы прикладывают не больше предела: дальше 429, ключ не гаснет', async () => {
    const { sent } = await short();
    const ip = '198.19.5.1';
    // Черновик чужой — отказ ещё до ключа, но попытка считается.
    const wrong = await docsForm('B'.repeat(43), { draft: randomUUID() });
    let last = 0;
    for (let i = 0; i <= LEAD_DOCS_IP_LIMIT && last !== 429; i += 1)
      last = (await guest('/api/leads/docs', wrong, ip)).status;
    expect(last).toBe(429);
    const limited = await guest('/api/leads/docs', await docsForm(sent.docs!.key), ip);
    expect([limited.status, await failure(limited)]).toEqual([429, 'lead_limited']);
    const other = await guest('/api/leads/docs', await docsForm(sent.docs!.key), '198.19.5.2');
    expect(other.status).toBe(200);
  });
});
