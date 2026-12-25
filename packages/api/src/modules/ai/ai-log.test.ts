import { schema, withOrgContext, withUserContext, writeAiLog, type AiLogEntry } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import { AiLogList, AiLogRecord, ListValues } from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/** Журнал обращений через ИИ (доработки 25.12.2026, П7): кто что видит, ответ целиком, фильтры и Excel. */
describe.skipIf(!databaseAvailable())('Журнал обращений через ИИ', () => {
  let f: Fixture;
  let cookies: Record<'admin' | 'owner' | 'ownerB' | 'acc' | 'hr' | 'senior', string>;

  const entry = (over: Partial<AiLogEntry>): AiLogEntry => ({
    userName: 'acc-a',
    connectionId: null,
    aiName: 'Claude',
    section: 'rep',
    tool: 'my_deadlines',
    title: 'Мои сроки',
    args: 'Неделя',
    result: 'answer',
    rows: 1,
    answer: { t: 'Нашлось: 1', head: ['Отчёт', 'Срок'], rows: [['НДС', '25.10.2026']], x: 'Всё' },
    ...over,
  });
  const inOrg = (org: { orgId: string }, userId: string, e: AiLogEntry) =>
    withOrgContext(f.t.app.db, { orgId: org.orgId, userId }, (tx) => writeAiLog(tx, e));

  const get = (path: string, cookie: string) => apiRequest(f.app, 'GET', `/api${path}`, cookie);
  const list = async (path: string, cookie: string) => {
    const res = await get(path, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return AiLogList.parse(await res.json());
  };
  const titles = async (path: string, cookie: string) =>
    (await list(path, cookie)).items.map((x) => x.title);
  const filter = (f: object) => `filters=${encodeURIComponent(JSON.stringify(f))}`;

  beforeAll(async () => {
    f = await createStaffFixture();
    const [admin, owner, ownerB, acc, hr, senior] = await Promise.all(
      ['platform-admin', 'owner-a', 'owner-b', 'acc-a', 'hr-a', 'senior-a'].map((login) =>
        signIn(f.app, login, TEST_PASSWORD),
      ),
    );
    cookies = {
      admin: admin!,
      owner: owner!,
      ownerB: ownerB!,
      acc: acc!,
      hr: hr!,
      senior: senior!,
    };
    const { userId } = f.people['acc-a']!;
    await inOrg(f.a, userId, entry({}));
    await inOrg(
      f.a,
      userId,
      entry({
        title: 'Предложение сумм',
        result: 'proposal',
        rows: 2,
        open: { k: 'prop', id: '00000000-0000-4000-8000-000000000001' },
      }),
    );
    await inOrg(
      f.a,
      f.people['hr-a']!.userId,
      entry({
        userName: 'hr-a',
        title: 'Долги клиентов',
        section: 'fee',
        result: 'refused',
        rows: null,
        args: '',
        answer: { t: 'Раздел закрыт' },
        open: { k: 'report', id: '00000000-0000-4000-8000-000000000002' },
      }),
    );
    await inOrg(f.b, f.people['acc-b']!.userId, entry({ userName: 'acc-b', title: 'Чужое' }));
    const [adminUser] = await f.t.admin.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.login, 'platform-admin'));
    await withUserContext(f.t.app.db, adminUser!.id, (tx) =>
      writeAiLog(
        tx,
        entry({
          userName: 'platform-admin',
          title: 'Новые заявки',
          section: 'leads',
          open: { k: 'lead', id: '00000000-0000-4000-8000-000000000003' },
        }),
      ),
    );
  }, 120_000);

  afterAll(() => f?.t.drop());

  it('сотрудник — только свои, владелец — вся организация, администратор — вся платформа', async () => {
    expect(await titles('/ai/log', cookies.acc)).toEqual(['Предложение сумм', 'Мои сроки']);
    expect(await titles('/ai/log', cookies.hr)).toEqual(['Долги клиентов']);
    expect(await titles('/ai/log', cookies.senior)).toEqual([]);
    expect(await titles('/ai/log', cookies.owner)).toEqual([
      'Долги клиентов',
      'Предложение сумм',
      'Мои сроки',
    ]);
    expect(await titles('/ai/log?mine=1', cookies.owner)).toEqual([]);
    expect(await titles('/ai/log', cookies.ownerB)).toEqual(['Чужое']);

    const all = await list('/admin/ai/log', cookies.admin);
    expect(all.items.map((x) => [x.orgName, x.person, x.section])).toEqual([
      ['Платформа', 'Администратор платформы, platform-admin', 'Заявки с сайта'],
      ['Организация Б', 'acc-b', 'Отчёты'],
      ['Организация А', 'hr-a', 'Плата за обслуживание и долги'],
      ['Организация А', 'acc-a', 'Отчёты'],
      ['Организация А', 'acc-a', 'Отчёты'],
    ]);
  });

  it('чужой журнал закрыт: Админка — сотруднику и владельцу, журнал организации — администратору', async () => {
    for (const path of ['', '/values?col=res', '/export?cols=q', '/1']) {
      expect((await get(`/admin/ai/log${path}`, cookies.owner)).status).toBe(403);
      expect((await get(`/ai/log${path}`, cookies.admin)).status).toBe(403);
      expect((await f.app.request(`/api/ai/log${path}`)).status).toBe(401);
      expect((await f.app.request(`/api/admin/ai/log${path}`)).status).toBe(401);
    }
  });

  it('обращение целиком: ответ, «Открыть запись» — только автору предложения; чужое — 404', async () => {
    const [prop, first] = (await list('/ai/log', cookies.acc)).items;
    expect(first!.answer).toBe('Нашлось: 1\nОтчёт · Срок\nНДС · 25.10.2026\nВсё');
    const record = async (path: string, cookie: string) => {
      const res = await get(path, cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return AiLogRecord.parse(await res.json());
    };
    expect(await record(`/ai/log/${first!.id}`, cookies.acc)).toMatchObject({
      args: 'Неделя',
      answer: { t: 'Нашлось: 1', rows: [['НДС', '25.10.2026']] },
      open: null,
    });
    expect((await record(`/ai/log/${prop!.id}`, cookies.acc)).open).toMatchObject({ k: 'prop' });
    expect((await record(`/ai/log/${prop!.id}`, cookies.owner)).open).toBeNull();
    for (const who of [cookies.hr, cookies.ownerB]) {
      expect((await get(`/ai/log/${first!.id}`, who)).status).toBe(404);
    }

    const [lead, , refused] = (await list('/admin/ai/log', cookies.admin)).items;
    expect((await record(`/admin/ai/log/${lead!.id}`, cookies.admin)).open).toMatchObject({
      k: 'lead',
    });
    // Ответ организации администратор читает целиком, а её запись открыть не может.
    expect(await record(`/admin/ai/log/${refused!.id}`, cookies.admin)).toMatchObject({
      answer: { t: 'Раздел закрыт' },
      open: null,
    });
    expect((await record(`/ai/log/${refused!.id}`, cookies.owner)).open).toMatchObject({
      k: 'report',
    });
  });

  it('фильтры, поиск, значения и группы — в пределах своих строк', async () => {
    const vals = async (path: string, cookie: string) =>
      ListValues.parse(await (await get(path, cookie)).json()).items.map((x) => [
        x.label ?? x.value,
        x.count,
      ]);
    expect(
      await titles(
        `/ai/log?${filter({ res: { type: 'enum', vals: ['refused'] } })}`,
        cookies.owner,
      ),
    ).toEqual(['Долги клиентов']);
    expect(
      await titles(`/ai/log?${filter({ res: { type: 'enum', vals: ['refused'] } })}`, cookies.acc),
    ).toEqual([]);
    expect(await vals('/ai/log/values?col=who', cookies.owner)).toEqual([
      ['acc-a', 2],
      ['hr-a', 1],
    ]);
    expect(await vals('/ai/log/values?col=who', cookies.acc)).toEqual([['acc-a', 2]]);
    expect(await vals('/ai/log/values?col=who&mine=1', cookies.owner)).toEqual([]);
    expect(await vals('/ai/log/values?col=sec', cookies.owner)).toContainEqual([
      'Плата за обслуживание и долги',
      1,
    ]);
    expect(await vals('/admin/ai/log/values?col=org', cookies.admin)).toHaveLength(3);
    // Столбца «Организация» в журнале организации нет.
    expect((await get('/ai/log/values?col=org', cookies.owner)).status).toBe(400);
    expect(
      await titles(`/ai/log?q=${encodeURIComponent('закрыт')}&qcols=ans`, cookies.owner),
    ).toEqual(['Долги клиентов']);
    expect((await list('/ai/log?group=res', cookies.owner)).groups).toHaveLength(3);
  });

  it('«В Excel»: со своим правом, а строку журнала не изменить и не удалить', async () => {
    const res = await get('/ai/log/export?cols=at,who,q,ans', cookies.owner);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get('content-type')).toContain('spreadsheet');
    expect((await get('/ai/log/export?cols=q', cookies.senior)).status).toBe(403);
    expect((await get('/admin/ai/log/export?cols=org,q', cookies.admin)).status).toBe(200);
    const id = (await list('/ai/log', cookies.owner)).items[0]!.id;
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      expect((await apiRequest(f.app, method, `/api/ai/log/${id}`, cookies.owner, {})).status).toBe(
        404,
      );
    }
  });
});
