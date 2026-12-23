import { createFakeDocumentReader } from '@buhuchet/adapters/documents';
import { schema } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import { ApiError, LeadSubmitted } from '@buhuchet/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createStaffFixture, createTestDeps, leadDocDraft, TEST_ORIGIN } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/**
 * Черновик документов подставляет `send` (доработки 14.11.2026, блок 1: без документов заявка не
 * уходит); у формы с неверными данными — номер без документов: до документов проверка не доходит.
 */
const AUTO_DRAFT = 'auto';
const NO_DRAFT = '00000000-0000-4000-8000-00000000d0c5';

const form = (over: Record<string, unknown> = {}) => ({
  name: 'Айгуль Садыкова',
  firm: 'ОсОО «Учёт Плюс»',
  phone: '+996555100200',
  size: '21–50',
  telegram: '@aigul',
  note: 'Перезвоните после обеда',
  consent: true,
  website: '',
  form: 'ip',
  inn: '21811201810001',
  okpo: '',
  // Скан без текста: руководитель и адрес вписываются вручную (П11).
  address: 'г. Бишкек, ул. Токтогула, 1',
  head: 'Асанов Нурлан',
  draft: AUTO_DRAFT,
  ...over,
});

describe.skipIf(!databaseAvailable())('«Оставить заявку» с лендинга (задача #165)', () => {
  let f: Fixture;
  let docsApp: Fixture['app'];
  let adminId: string;

  const send = async (
    body: Record<string, unknown>,
    { ip = '203.0.113.7', app = docsApp }: { ip?: string; app?: Fixture['app'] } = {},
  ) => {
    const json =
      body.draft === AUTO_DRAFT
        ? {
            ...body,
            draft: (
              await leadDocDraft(app, f.deps.storage, [{ kind: 'gns_cert', content: '%PDF-scan' }])
            ).draft,
          }
        : body;
    return app.request('/api/leads/register', {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'x-forwarded-for': `${ip}, 10.0.0.1`,
      },
      body: JSON.stringify(json),
    });
  };
  const leads = () => f.t.admin.db.select().from(schema.platformLeads);
  const outbox = () =>
    f.t.admin.db.select().from(schema.telegramOutbox).where(eq(schema.telegramOutbox.kind, 'lead'));

  beforeAll(async () => {
    f = await createStaffFixture();
    // Чтение PDF — подделка: документ «не прочитался» (как скан без текста), поля заполняет заявитель.
    docsApp = createApp({ ...f.deps, documents: createFakeDocumentReader({}) });
    const [a] = await f.t.admin.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.login, 'platform-admin'));
    adminId = a!.id;
    await f.t.admin.db
      .insert(schema.telegramLinks)
      .values([{ userId: adminId, orgId: null, chatId: 4001, username: 'platform' }]);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('без входа: «Спасибо!», строка «Новая», администратору — сообщение по шаблону с номером по маске и ссылкой на «Заявки»', async () => {
    const res = await send(form());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(LeadSubmitted.parse(await res.json()).ok).toBe(true);
    expect(await leads()).toEqual([
      expect.objectContaining({
        name: 'Айгуль Садыкова',
        phone: '+996555100200',
        status: 'new',
        fromStand: false,
      }),
    ]);
    expect(await outbox()).toEqual([
      expect.objectContaining({
        orgId: null,
        userId: adminId,
        chatId: 4001,
        text: '📩 Новая заявка с сайта: ОсОО «Учёт Плюс», Айгуль Садыкова, +996 555 100 200, клиентов: 21–50. Открыть: http://localhost:3000/app/orgs/leads',
      }),
    ]);
  });

  it('неверные данные — 400 с ошибками полей; без галочки согласия заявка не принимается', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ consent: false }, 'consent'],
      [{ name: '  ' }, 'name'],
      [{ firm: '' }, 'firm'],
      [{ size: '' }, 'size'],
      [{ phone: '555100200' }, 'phone'],
      [{ note: 'x'.repeat(1001) }, 'note'],
      // Вариант не из списка «Сколько клиентов ведёте» действующего словаря.
      [{ size: 'Тысяча' }, 'size'],
      // Однострочные поля — без переводов строк; NUL — нигде (PostgreSQL его не примет).
      [{ name: 'Айгуль\nСадыкова' }, 'name'],
      [{ firm: 'ОсОО\u0000' }, 'firm'],
      [{ telegram: '@aigul\r\nадмин' }, 'telegram'],
      [{ note: 'Перезвоните\u0000' }, 'note'],
      [{ website: '\u0000' }, 'website'],
      // Поля из документов (доработки 14.11.2026, блок 1): форма, ИНН, ОКПО, номер черновика.
      [{ form: 'ao' }, 'form'],
      [{ form: null }, 'form'],
      [{ inn: '123' }, 'inn'],
      [{ inn: '2181120181000x' }, 'inn'],
      [{ okpo: '1234567' }, 'okpo'],
      [{ address: 'г. Бишкек\nул. Токтогула' }, 'address'],
      [{ head: 'x'.repeat(300) }, 'head'],
      [{ draft: 'не-номер' }, 'draft'],
    ];
    const before = (await leads()).length;
    for (const [over, field] of cases) {
      const res = await send(form({ phone: '+996700000001', draft: NO_DRAFT, ...over }));
      expect([field, res.status]).toEqual([field, 400]);
      const body = ApiError.parse(await res.json());
      expect(body.error.code).toBe('validation_failed');
      expect(JSON.stringify(body.error.details)).toContain(field);
    }
    // Номер не по маске страны (8 цифр вместо 9) — тоже 400 с ключом словаря.
    const short = await send(form({ phone: '+99655510020', draft: NO_DRAFT }));
    expect(short.status).toBe(400);
    expect(JSON.stringify((await short.json()) as unknown)).toContain('land.e.phone');
    expect((await leads()).length).toBe(before);
  });

  it('без тела — 400, тело не JSON — 415 (как у входа), а не ошибка сервера', async () => {
    const headers = { origin: TEST_ORIGIN, 'x-forwarded-for': '192.0.2.40' };
    const empty = await f.app.request('/api/leads/register', { method: 'POST', headers });
    expect(empty.status).toBe(400);
    expect(ApiError.parse(await empty.json()).error.code).toBe('validation_failed');
    const text = await f.app.request('/api/leads/register', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'text/plain' },
      body: 'name=x',
    });
    expect(text.status).toBe(415);
    ApiError.parse(await text.json());
  });

  it('поле-ловушка заполнено — «Спасибо!», ничего не сохраняется, но проверяется и считается в предел, как обычная', async () => {
    const ip = '192.0.2.41';
    const before = (await leads()).length;
    const sent = (await outbox()).length;
    const trap = { website: 'http://spam.example' };
    // Неверные данные с ловушкой — тот же 400, что без неё.
    expect((await send(form({ ...trap, phone: '555', draft: NO_DRAFT }), { ip })).status).toBe(400);
    for (const phone of ['+996700000021', '+996700000022', '+996700000023']) {
      const res = await send(form({ ...trap, phone }), { ip });
      expect(res.status).toBe(200);
      expect(LeadSubmitted.parse(await res.json()).ok).toBe(true);
    }
    expect((await leads()).length).toBe(before);
    expect((await outbox()).length).toBe(sent);
    expect((await send(form({ phone: '+996700000024' }), { ip })).status).toBe(429);
  });

  it('повтор с того же телефона — «Спасибо!» без второй строки, администратору — «Повторная заявка с сайта»; четвёртая за час с адреса — 429', async () => {
    const ip = '198.51.100.9';
    expect((await send(form({ phone: '+996700000003' }), { ip })).status).toBe(200);
    // Во второй форме — другие фирма и имя: в сообщении о повторе — данные сохранённой заявки.
    const second = form({
      phone: '+996700000003',
      note: 'Ещё',
      firm: 'ОсОО «Другая»',
      name: 'Чужое Имя',
    });
    expect((await send(second, { ip })).status).toBe(200);
    const same = (await leads()).filter((l) => l.phone === '+996700000003');
    expect(same).toHaveLength(1);
    expect(same[0]!.note).toBe('Перезвоните после обеда\nЕщё');
    // Шаблон «Telegram: повторная заявка с сайта» (прототип v74 tgLeadRep).
    const about = (await outbox()).filter((m) => m.dedupeKey?.startsWith(`lead:${same[0]!.id}:`));
    expect(about.map((m) => m.text).sort()).toEqual([
      '📩 Новая заявка с сайта: ОсОО «Учёт Плюс», Айгуль Садыкова, +996 700 000 003, клиентов: 21–50. Открыть: http://localhost:3000/app/orgs/leads',
      '🔁 Повторная заявка с сайта: ОсОО «Учёт Плюс», Айгуль Садыкова, +996 700 000 003. Открыть: http://localhost:3000/app/orgs/leads',
    ]);
    expect((await send(form({ phone: '+996700000004' }), { ip })).status).toBe(200);
    const fourth = await send(form({ phone: '+996700000005' }), { ip });
    expect(fourth.status).toBe(429);
    expect(ApiError.parse(await fourth.json()).error.code).toBe('lead_limited');
    // С другого адреса — принимается.
    expect((await send(form({ phone: '+996700000005' }), { ip: '198.51.100.10' })).status).toBe(
      200,
    );
  });

  it('без Origin своего сайта заявка не принимается (защита от подделки запроса)', async () => {
    const res = await f.app.request('/api/leads/register', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify(form({ phone: '+996700000006' })),
    });
    expect(res.status).toBe(403);
  });

  it('тестовый стенд: заявка сохраняется с отметкой, администраторам стенда — сообщение с пометкой «🧪 Тестовый стенд» и ссылкой стенда (прототип v74)', async () => {
    const base = createTestDeps().config;
    const stand = createApp(
      createTestDeps({
        db: f.deps.db,
        storage: f.deps.storage,
        documents: createFakeDocumentReader({}),
        config: { ...base, APP_ENV: 'staging', APP_BASE_URL: 'https://test.example' },
      }),
    );
    const res = await send(form({ phone: '+996700000007' }), { app: stand, ip: '192.0.2.1' });
    expect(res.status).toBe(200);
    const lead = (await leads()).find((l) => l.phone === '+996700000007');
    expect(lead).toMatchObject({ fromStand: true });
    const again = await send(form({ phone: '+996700000007' }), { app: stand, ip: '192.0.2.1' });
    expect(again.status).toBe(200);
    const about = (await outbox()).filter((m) => m.dedupeKey?.startsWith(`lead:${lead!.id}:`));
    expect(about.map((m) => m.text).sort()).toEqual([
      '🧪 Тестовый стенд 📩 Новая заявка с сайта: ОсОО «Учёт Плюс», Айгуль Садыкова, +996 700 000 007, клиентов: 21–50. Открыть: https://test.example/app/orgs/leads',
      '🧪 Тестовый стенд 🔁 Повторная заявка с сайта: ОсОО «Учёт Плюс», Айгуль Садыкова, +996 700 000 007. Открыть: https://test.example/app/orgs/leads',
    ]);
    expect(about.every((m) => m.userId === adminId && m.orgId === null)).toBe(true);
  });
  it('сверх 50 заявок за час со всех адресов — заявка сохраняется без сообщения, администраторам одно «Много заявок за час: N» (Н-25, П18)', async () => {
    const alerts = () =>
      f.t.admin.db
        .select()
        .from(schema.telegramOutbox)
        .where(
          and(
            eq(schema.telegramOutbox.kind, 'alert'),
            sql`${schema.telegramOutbox.text} like '%Много заявок за час%'`,
          ),
        );
    // Час уже набрал 50 заявок с разных адресов (их строки счёта).
    await f.t.admin.db.execute(
      sql`insert into rate_limits (kind, subject, at) select 'lead_all', 'all', now() from generate_series(1, 50)`,
    );
    // Строки счёта убираются и при упавшей проверке: иначе следующие тесты файла увидят «поток заявок».
    try {
      const [{ n: before }] = (await f.t.admin.db.execute<{ n: number }>(
        sql`select count(*)::int as n from rate_limits where kind = 'lead_all'`,
      )) as unknown as [{ n: number }];
      const sentBefore = (await outbox()).length;
      const res = await send(form({ phone: '+996700000051' }), { ip: '198.51.100.51' });
      expect(res.status).toBe(200);
      expect(LeadSubmitted.parse(await res.json()).ok).toBe(true);
      expect((await leads()).filter((l) => l.phone === '+996700000051')).toHaveLength(1);
      // Отдельного сообщения о заявке нет, есть одно оповещение с числом заявок за час.
      expect((await outbox()).length).toBe(sentBefore);
      const first = await alerts();
      expect(first.map((m) => m.text)).toEqual([
        `⚠️ Много заявок за час: ${before + 1}. Сверх 50 в час заявки сохраняются без отдельного сообщения — смотрите Админка → «Заявки».`,
      ]);
      expect(first[0]).toMatchObject({ userId: adminId, orgId: null });
      // Следующая заявка за тот же час — тоже без сообщения, и второго оповещения нет.
      const next = await send(form({ phone: '+996700000052' }), { ip: '198.51.100.52' });
      expect(next.status).toBe(200);
      expect((await leads()).filter((l) => l.phone === '+996700000052')).toHaveLength(1);
      expect((await outbox()).length).toBe(sentBefore);
      expect(await alerts()).toHaveLength(1);
      // Ловушка место общего предела не занимает.
      const [{ n: after }] = (await f.t.admin.db.execute<{ n: number }>(
        sql`select count(*)::int as n from rate_limits where kind = 'lead_all'`,
      )) as unknown as [{ n: number }];
      await send(form({ phone: '+996700000053', website: 'spam' }), { ip: '198.51.100.53' });
      const [{ n: trapped }] = (await f.t.admin.db.execute<{ n: number }>(
        sql`select count(*)::int as n from rate_limits where kind = 'lead_all'`,
      )) as unknown as [{ n: number }];
      expect(trapped).toBe(after);
    } finally {
      await f.t.admin.db.execute(sql`delete from rate_limits where kind = 'lead_all'`);
    }
  });
});
