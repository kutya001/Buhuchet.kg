import { hashPassword } from '@buhuchet/adapters/password';
import { KB_STEP_RULES, type ListQuery } from '@buhuchet/domain';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from '../auth/auth';
import { withOrgContext } from '../context';
import { kbDoneFacts } from '../kb/kb';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  adminCloseRequest,
  adminMarkRequestRead,
  adminNoteRequest,
  adminRequestBellFacts,
  adminRequestCard,
  adminRequestCounts,
  adminRequestOrg,
  adminSayRequest,
  adminTakeRequest,
  createRequest,
  getRequestCard,
  listAdminRequestsPage,
  listMyRequestsPage,
  markRequestReadByAuthor,
  myRequestCounts,
  orgMessagesLastHour,
  orgRequestsLastHour,
  postOrgRequestMessage,
  requestAdminNotice,
  withdrawRequest,
  type RequestViewer,
} from './requests';
import { dictChangeRequests, employees, telegramLinks, telegramOutbox, users } from '../schema';
import { createEmployee } from '../staff/staff';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  type TestDatabase,
} from '../testing';

/*
 * Запросы администратору, этап 2 (доработки 28.11.2026, П11–П12; миграции 0180–0181): кто видит запрос,
 * переписка и статусы организации, действия Админки в контексте организации запроса, столбцы
 * администратора закрыты организации, список всех организаций — только администратору.
 */

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});
const texts = (key: string) => key;
const query = { sort: undefined, page: 1, size: 'all', filters: {} } as unknown as ListQuery;

describe.skipIf(!databaseAvailable())('Запросы администратору: база', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId: string;
  let accUserId: string;

  const inOrg = <T>(
    org: CreatedOrganization,
    userId: string,
    fn: Parameters<typeof withOrgContext<T>>[2],
  ) => withOrgContext(db.app.db, { orgId: org.orgId, userId }, fn);
  const owner = (org: CreatedOrganization): RequestViewer => ({
    userId: org.ownerUserId,
    owner: true,
    dm: true,
  });
  const acc = (): RequestViewer => ({ userId: accUserId, owner: false, dm: false });

  const send = (
    org: CreatedOrganization,
    userId: string,
    kind: 'q' | 'dict' = 'q',
    topic = 'Как сдать?',
  ) =>
    inOrg(org, userId, (tx) =>
      createRequest(tx, {
        kind,
        topic,
        formId: kind === 'dict' ? 'type' : null,
        form: kind === 'dict' ? { name: topic } : { text: 'Подскажите, пожалуйста' },
        where: {
          path: 'Отчёты',
          hash: '#reports',
          ver: 'v169',
          br: 'Chrome',
          scr: '1280×800',
          at: '2026-11-28 10:00',
        },
      }),
    );

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    const passwordHash = await hashPassword('Bh-4821-temp');
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'rq-admin', passwordHash, isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    a = await createOrganization(db.app.db, {
      name: 'ОсОО «Альфа»',
      inn: '01811201810466',
      slug: 'rq-a',
      owner: { fullName: 'Асанов Асан Асанович', login: 'rq-owner-a', passwordHash },
    });
    b = await createOrganization(db.app.db, {
      name: 'ОсОО «Бета»',
      inn: '02811201810467',
      slug: 'rq-b',
      owner: { fullName: 'Бекова Бермет', login: 'rq-owner-b', passwordHash },
    });
    const role = a.roles.find((r) => r.templateCode === 'acc')!;
    accUserId = await inOrg(a, a.ownerUserId, async (tx) => {
      const employeeId = await createEmployee(tx, {
        fullName: 'Токтогулов Алишер Бакытович',
        shortName: 'Алишер Т.',
        login: 'rq-acc',
        passwordHash: 'x',
        phone: null,
        role,
      });
      const [row] = await tx
        .select({ userId: employees.userId })
        .from(employees)
        .where(eq(employees.id, employeeId));
      return row!.userId;
    });
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('вопрос видят автор и владелец; «Добавить в справочник» — все; чужая организация — ничего', async () => {
    const q = await send(a, a.ownerUserId, 'q', 'Вопрос владельца');
    const d = await send(a, a.ownerUserId, 'dict', 'Форма 1-ИП');
    const mine = await send(a, accUserId, 'q', 'Вопрос сотрудника');
    expect(q.no).toBeGreaterThanOrEqual(1201);

    const accSees = await inOrg(a, accUserId, (tx) =>
      listMyRequestsPage(tx, acc(), query, null, texts),
    );
    expect(accSees.rows.map((x) => x.id).sort()).toEqual([d.id, mine.id].sort());
    expect(await inOrg(a, accUserId, (tx) => getRequestCard(tx, acc(), q.id))).toBeNull();

    const ownerSees = await inOrg(a, a.ownerUserId, (tx) =>
      listMyRequestsPage(tx, owner(a), query, null, texts),
    );
    expect(ownerSees.rows.map((x) => x.id)).toEqual(expect.arrayContaining([q.id, d.id, mine.id]));

    expect(await inOrg(b, b.ownerUserId, (tx) => getRequestCard(tx, owner(b), q.id))).toBeNull();
    const bSees = await inOrg(b, b.ownerUserId, (tx) =>
      listMyRequestsPage(tx, owner(b), query, null, texts),
    );
    expect(bSees.rows).toEqual([]);
    expect(await inOrg(a, a.ownerUserId, (tx) => orgRequestsLastHour(tx))).toBeGreaterThanOrEqual(
      3,
    );
    expect(await inOrg(b, b.ownerUserId, (tx) => orgRequestsLastHour(tx))).toBe(0);
  });

  it('столбцы администратора организация не меняет: «Ведёт», ответ, решение, «Запись»', async () => {
    const q = await send(a, a.ownerUserId);
    for (const patch of [
      { leadAdmin: a.ownerUserId },
      { readAdmin: 1 },
      { answer: 'Готово' },
      { decidedBy: a.ownerUserId },
      { addedLink: null, decidedAt: new Date() },
    ]) {
      await expect(
        inOrg(a, a.ownerUserId, (tx) =>
          tx.update(dictChangeRequests).set(patch).where(eq(dictChangeRequests.id, q.id)),
        ),
      ).rejects.toEqual(permissionDenied);
    }
  });

  it('сообщения администраторам (`app.request_admin_notice`): новый — всем, ответ — тому, кто ведёт; чужой запрос, чужое сообщение и без пользователя — отказ', async () => {
    const passwordHash = await hashPassword('Bh-4821-temp');
    const [second] = await db.admin.db
      .insert(users)
      .values({ login: 'rq-admin-2', passwordHash, isPlatformAdmin: true })
      .returning({ id: users.id });
    await db.admin.db.insert(telegramLinks).values([
      { userId: adminId, orgId: null, chatId: 880001 },
      { userId: second!.id, orgId: null, chatId: 880002 },
    ]);
    const now = new Date();
    const queued = async (id: string) =>
      (
        await db.admin.db
          .select({ userId: telegramOutbox.userId, key: telegramOutbox.dedupeKey })
          .from(telegramOutbox)
          .where(like(telegramOutbox.dedupeKey, `%:${id}:%`))
      ).map((x) => [x.userId, x.key]);
    const q = await send(a, accUserId, 'q', 'Оповещение');
    const notice = (
      org: CreatedOrganization,
      userId: string,
      kind: 'request_new' | 'request_reply',
      n: number,
    ) =>
      inOrg(org, userId, (tx) =>
        requestAdminNotice(tx, { kind, requestId: q.id, n, text: 'Запрос № 1', now }),
      );

    expect(await notice(a, accUserId, 'request_new', 0)).toBe(2);
    // Повтор с тем же запросом и номером ничего не ставит.
    expect(await notice(a, accUserId, 'request_new', 0)).toBe(0);
    // Новый — только от автора; чужая организация запроса не находит; без пользователя — отказ.
    await expect(notice(a, a.ownerUserId, 'request_new', 0)).rejects.toEqual(permissionDenied);
    await expect(notice(b, b.ownerUserId, 'request_new', 0)).rejects.toEqual(permissionDenied);
    await expect(
      withOrgContext(db.app.db, { orgId: a.orgId }, (tx) =>
        requestAdminNotice(tx, { kind: 'request_new', requestId: q.id, n: 0, text: 'x', now }),
      ),
    ).rejects.toEqual(permissionDenied);

    // Ответ — только по своему сообщению этого запроса; ведёт второй — сообщение только ему.
    await inOrg(a, second!.id, async (tx) =>
      adminTakeRequest(tx, (await adminRequestCard(tx, q.id, { lock: true }))!),
    );
    const n = await inOrg(a, accUserId, async (tx) => {
      const row = (await getRequestCard(tx, acc(), q.id, { lock: true }))!;
      return postOrgRequestMessage(tx, row, { text: 'Уточнение', reopen: false, why: '' });
    });
    await expect(notice(a, a.ownerUserId, 'request_reply', n)).rejects.toEqual(permissionDenied);
    await expect(notice(a, accUserId, 'request_reply', n + 50)).rejects.toEqual(permissionDenied);
    expect(await notice(a, accUserId, 'request_reply', n)).toBe(1);
    expect(await queued(q.id)).toEqual(
      expect.arrayContaining([
        [adminId, `request_new:${q.id}:0:${adminId}`],
        [second!.id, `request_new:${q.id}:0:${second!.id}`],
        [second!.id, `request_reply:${q.id}:${n}:${second!.id}`],
      ]),
    );
    expect(await queued(q.id)).toHaveLength(3);
  });

  it('переписка: ответ администратора, вопрос автору, ответ автора снимает «Ждёт», прочитано', async () => {
    const q = await send(a, accUserId, 'q', 'Переписка');
    const org = await withUserContext(db.app.db, adminId, (tx) => adminRequestOrg(tx, q.id));
    expect(org).toEqual({ orgId: a.orgId, orgName: 'ОсОО «Альфа»' });

    await inOrg(a, adminId, async (tx) => {
      const card = (await adminRequestCard(tx, q.id, { lock: true }))!;
      await adminSayRequest(tx, card, 'ask', 'Какой отчёт?');
    });
    let card = (await inOrg(a, accUserId, (tx) => getRequestCard(tx, acc(), q.id)))!;
    expect(card.status).toBe('in_work');
    expect(card.wait).toBe(true);
    expect(card.feed.map((m) => [m.kind, m.byAdmin, m.author])).toEqual([
      ['st', true, null],
      ['ask', true, null],
    ]);
    expect((await inOrg(a, accUserId, (tx) => myRequestCounts(tx, acc()))).unread).toBe(1);

    await inOrg(a, accUserId, (tx) => markRequestReadByAuthor(tx, q.id));
    expect((await inOrg(a, accUserId, (tx) => myRequestCounts(tx, acc()))).unread).toBe(0);

    await inOrg(a, accUserId, async (tx) => {
      const row = (await getRequestCard(tx, acc(), q.id, { lock: true }))!;
      await postOrgRequestMessage(tx, row, { text: 'Форма 1-ИП', reopen: false, why: '' });
    });
    card = (await inOrg(a, accUserId, (tx) => getRequestCard(tx, acc(), q.id)))!;
    expect(card.wait).toBe(false);
    expect(card.feed.at(-1)).toMatchObject({ kind: 'msg', byAdmin: false, author: 'Алишер Т.' });
    expect(await inOrg(a, accUserId, (tx) => orgMessagesLastHour(tx))).toBeGreaterThanOrEqual(1);

    // Ответ автора — в колокольчик тому, кто ведёт; прочитано — после открытия карточки.
    const facts = await withUserContext(db.app.db, adminId, (tx) =>
      adminRequestBellFacts(tx, new Date(Date.now() - 3600_000)),
    );
    expect(facts.find((x) => x.id === q.id)?.replies.map((x) => x.text)).toEqual(['Форма 1-ИП']);
    await inOrg(a, adminId, (tx) => adminMarkRequestRead(tx, q.id));
    const after = await withUserContext(db.app.db, adminId, (tx) =>
      adminRequestBellFacts(tx, new Date(Date.now() - 3600_000)),
    );
    expect(after.find((x) => x.id === q.id)).toBeUndefined();
  });

  it('«Заметку» организация не видит; «Отклонить» закрывает, ответ в закрытый возвращает «В работе»', async () => {
    const q = await send(a, a.ownerUserId, 'q', 'Отказ');
    await inOrg(a, adminId, async (tx) => {
      const card = (await adminRequestCard(tx, q.id, { lock: true }))!;
      await adminTakeRequest(tx, card);
      await adminNoteRequest(tx, card, 'Внутренняя заметка');
      const again = (await adminRequestCard(tx, q.id, { lock: true }))!;
      expect(again.leadAdmin).toBe(adminId);
      expect(again.notes.map((n) => n.text)).toEqual(['Внутренняя заметка']);
      await adminCloseRequest(tx, again, { to: 'rejected', text: 'Не по теме', link: null });
    });
    const card = (await inOrg(a, a.ownerUserId, (tx) => getRequestCard(tx, owner(a), q.id)))!;
    expect(card.status).toBe('rejected');
    expect(card.closedAt).not.toBeNull();
    expect(JSON.stringify(card)).not.toContain('Внутренняя заметка');
    expect(
      await inOrg(a, a.ownerUserId, (tx) => tx.execute(sql`select * from request_notes`)),
    ).toHaveLength(0);

    await inOrg(a, a.ownerUserId, async (tx) => {
      const row = (await getRequestCard(tx, owner(a), q.id, { lock: true }))!;
      await postOrgRequestMessage(tx, row, {
        text: 'Но всё же',
        reopen: true,
        why: 'Ответ автора',
      });
    });
    const reopened = (await inOrg(a, a.ownerUserId, (tx) => getRequestCard(tx, owner(a), q.id)))!;
    expect(reopened.status).toBe('in_work');
    expect(reopened.closedAt).toBeNull();
    expect(reopened.feed.slice(-2).map((m) => [m.kind, m.to])).toEqual([
      ['st', 'in_work'],
      ['msg', null],
    ]);
  });

  it('«Добавлено» — со ссылкой на запись; «Отозвать» — автор, пока «Новый»', async () => {
    const d = await send(a, a.ownerUserId, 'dict', 'Форма 2-ИП');
    await inOrg(a, adminId, async (tx) => {
      const card = (await adminRequestCard(tx, d.id, { lock: true }))!;
      await adminCloseRequest(tx, card, {
        to: 'added',
        text: '',
        link: { dict: 'types', code: 'r-2ip', name: 'Форма 2-ИП' },
      });
    });
    const added = (await inOrg(a, accUserId, (tx) => getRequestCard(tx, acc(), d.id)))!;
    expect(added.status).toBe('added');
    expect(added.addedLink).toEqual({ dict: 'types', code: 'r-2ip', name: 'Форма 2-ИП' });

    const w = await send(a, accUserId, 'q', 'Отзову');
    await inOrg(a, accUserId, async (tx) => {
      const row = (await getRequestCard(tx, acc(), w.id, { lock: true }))!;
      await withdrawRequest(tx, row, '');
    });
    expect((await inOrg(a, accUserId, (tx) => getRequestCard(tx, acc(), w.id)))!.status).toBe(
      'withdrawn',
    );
  });

  it('список Админки — все организации и только администратору; счётчики вкладок', async () => {
    await send(b, b.ownerUserId, 'q', 'Вопрос Беты');
    const page = await withUserContext(db.app.db, adminId, (tx) =>
      listAdminRequestsPage(tx, 'all', query, texts),
    );
    expect(new Set(page.rows.map((x) => x.orgName))).toEqual(
      new Set(['ОсОО «Альфа»', 'ОсОО «Бета»']),
    );
    const counts = await withUserContext(db.app.db, adminId, (tx) => adminRequestCounts(tx));
    expect(counts.new).toBeGreaterThanOrEqual(1);

    const notAdmin = await withUserContext(db.app.db, a.ownerUserId, (tx) =>
      listAdminRequestsPage(tx, 'all', query, texts),
    );
    expect(notAdmin.rows).toEqual([]);
    expect(
      await inOrg(a, a.ownerUserId, (tx) => adminRequestCard(tx, page.rows[0]!.id)),
    ).toBeNull();
  });

  it('шаг «Базы знаний» «Сообщить об ошибке или опечатке» — свой запрос «Ошибка» или «Опечатка» (этап 3, П19)', async () => {
    const rqbug = [{ id: 'rqbug', rule: KB_STEP_RULES.rqbug!.done! }];
    const facts = (userId: string) => inOrg(a, userId, (tx) => kbDoneFacts(tx, userId, rqbug));
    // Вопрос и «Добавить в справочник» шаг не засчитывают.
    await send(a, accUserId, 'q', 'Вопрос не засчитывает шаг');
    await send(a, accUserId, 'dict', 'Справочник не засчитывает шаг');
    expect((await facts(accUserId)).size).toBe(0);
    await inOrg(a, accUserId, (tx) =>
      createRequest(tx, {
        kind: 'typo',
        topic: 'Опечатка: «Отчет»',
        formId: null,
        form: { was: 'Отчет', right: 'Отчёт' },
        where: {
          path: 'Отчёты',
          hash: '#reports',
          ver: 'v169',
          br: 'Chrome',
          scr: '1280×800',
          at: '2026-11-28 10:00',
        },
      }),
    );
    expect([...(await facts(accUserId)).keys()]).toEqual(['rqbug']);
    // Чужой запрос — не свой шаг.
    expect((await facts(a.ownerUserId)).size).toBe(0);
    // Вторая ветка правила: свой запрос «Ошибка».
    await inOrg(a, a.ownerUserId, (tx) =>
      createRequest(tx, {
        kind: 'bug',
        topic: 'Ошибка: не открывается отчёт',
        formId: null,
        form: { what: 'Не открывается отчёт' },
        where: null,
      }),
    );
    expect([...(await facts(a.ownerUserId)).keys()]).toEqual(['rqbug']);
  });
});
