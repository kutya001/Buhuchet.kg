import { schema } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import { ApiError, SHELL_READS, ShellReads, type ShellReadKey } from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const KEYS = Object.keys(SHELL_READS) as ShellReadKey[];
const ALL = `/api/reads?of=${KEYS.join(',')}`;

// Чтения оболочки одним запросом (docs/decisions.md п. О-129): прав у метода своих нет, поэтому главное —
// что каждый ответ внутри ровно тот же, что у отдельного запроса этого же человека.
describe.skipIf(!databaseAvailable())('GET /api/reads: чтения оболочки одним запросом', () => {
  let f: Fixture;
  const cookies: Record<string, string> = {};
  const get = (path: string, cookie?: string) => apiRequest(f.app, 'GET', path, cookie);
  const code = async (res: Response) => ApiError.parse(await res.json()).error.code;

  beforeAll(async () => {
    f = await createStaffFixture();
    for (const login of ['owner-a', 'acc-a', 'hr-a', 'senior-a', 'acc-b', 'platform-admin'])
      cookies[login] = await signIn(f.app, login, TEST_PASSWORD);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it.each(['owner-a', 'acc-a', 'hr-a', 'senior-a', 'acc-b', 'platform-admin'])(
    '%s: статус и тело каждого метода — как у отдельного запроса',
    async (login) => {
      const res = await get(ALL, cookies[login]);
      expect(res.status).toBe(200);
      const { items } = ShellReads.parse(await res.json());
      expect(Object.keys(items).sort()).toEqual([...KEYS].sort());
      for (const key of KEYS) {
        const alone = await get(SHELL_READS[key], cookies[login]);
        expect({ key, ...items[key] }).toEqual({
          key,
          status: alone.status,
          body: await alone.json(),
        });
      }
    },
  );

  it('без права — 403 только у этого счётчика; чужая организация не видна', async () => {
    const of = async (login: string) =>
      ShellReads.parse(await (await get('/api/reads?of=staff,tasks', cookies[login])).json()).items;
    // У «Старшего» нет «Просматривать сотрудников», у «Кадров» — есть.
    expect((await of('senior-a')).staff?.status).toBe(403);
    expect((await of('hr-a')).staff?.status).toBe(200);
    const mine = (await of('owner-a')).staff?.body as { list: number };
    const ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    const other = ShellReads.parse(await (await get('/api/reads?of=staff', ownerB)).json()).items;
    expect(mine.list).toBe(5);
    expect((other.staff?.body as { list: number }).list).toBe(2);
  });

  it('без входа — 401, с временным паролем — 403, неизвестный ключ — 400, запись — не тем методом', async () => {
    expect((await get(ALL)).status).toBe(401);
    expect((await get('/api/reads?of=staff,l10n', cookies['owner-a'])).status).toBe(400);
    expect((await get('/api/reads?of=', cookies['owner-a'])).status).toBe(400);
    expect((await get('/api/reads', cookies['owner-a'])).status).toBe(400);
    expect((await apiRequest(f.app, 'POST', ALL, cookies['owner-a'], {})).status).toBe(404);

    const user = eq(schema.users.login, 'acc-a');
    await f.t.admin.db.update(schema.users).set({ mustChangePassword: true }).where(user);
    const temporary = await get(ALL, cookies['acc-a']);
    await f.t.admin.db.update(schema.users).set({ mustChangePassword: false }).where(user);
    expect(temporary.status).toBe(403);
    expect(await code(temporary)).toBe('password_change_required');
  });

  it('переданный сеанс внутри процесса только читает', async () => {
    const env = { inner: { session: {} as never, access: null } };
    const res = await f.app.fetch(
      new Request('http://localhost/api/staff', {
        method: 'POST',
        headers: { origin: 'http://localhost' },
      }),
      env,
    );
    expect(res.status).toBe(403);
  });
});
