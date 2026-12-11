import { createHash } from 'node:crypto';
import type { IsoDate } from '@buhuchet/domain';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from '../auth/auth';
import { withOrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  auditLog,
  dmDashboardDrafts,
  dmDashboards,
  dmDashCache,
  dmDashViews,
  dmLinkGrants,
  dmLinkLog,
  dmLinks,
  dmTemplateOrgs,
  dmTemplates,
  employees,
  rateLimits,
  users,
} from '../schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';
import {
  cleanupDmLinks,
  dashCacheRead,
  dashCacheWrite,
  dmDashboardOf,
  dmAdminDashFacts,
  dmLinkForget,
  dmLinkList,
  dmLinkOrgFacts,
  dmLinkSeen,
  dmLinkTarget,
  dmLinkTryCode,
  insertDmLink,
  writeDmLinkLog,
  type DmLinkLimits,
} from './datamart-dash';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});
const TODAY = '2026-12-11' as IsoDate;
const LIMITS: DmLinkLimits = {
  tries: 5,
  lockMinutes: 15,
  dayMax: 10,
  ipMax: 3,
  ipWindowMinutes: 60,
  ipLockMinutes: 60,
  rememberDays: 1,
  maxGrants: 50,
};
const META = {
  ip: '212.42.100.7',
  country: 'KG',
  city: 'Бишкек',
  device: 'ПК',
  browser: null,
  os: null,
};

const contractor = (inn: string): ContractorFields => ({
  name: 'ОсОО «Укс»',
  inn,
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-01',
  regimeCode: 'РЕЖ-01',
  regime2Code: null,
  gked: '46.34.0',
  gkedExtra: [],
  taxOfficeCode: null,
  bizSize: 'small',
  benefits: [],
  bases: [],
  responsibleEmployeeId: null,
  head: '',
  contact: '',
  contractNo: '',
  contractDate: null,
  note: '',
  registration: {},
  startDate: '2024-07-16',
  firstMonthMode: 'full',
  feeDay: 10,
  paysTo: 'emp',
  gkedConfirmation: null,
});

// Дашборды «Витрины данных» и ссылки на них (доработки 11.12.2026: дашборды в Витрине данных и просмотр по
// ссылке, этап 0, миграции 0198–0199; docs/decisions.md п. О-97): изоляция организаций, своё представление
// видит только сам сотрудник, функции страницы по ссылке без входа — код, пределы подбора, журнал.
describe.skipIf(!databaseAvailable())('витрина данных: дашборды и ссылки с кодом', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId = '';
  let clerkA = '';
  let tplAll = '';
  let tplSelected = '';
  let cpA = '';
  let cpB = '';
  type Fn<T> = Parameters<typeof withOrgContext<T>>[2];
  const inA = <T>(fn: Fn<T>) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const inB = <T>(fn: Fn<T>) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);
  const asAdmin = <T>(fn: Parameters<typeof withUserContext<T>>[2]) =>
    withUserContext(db.app.db, adminId, fn);
  let seq = 0;
  const uniq = (s: string) => `${s}-${++seq}`;

  /** Ссылка организации А: адрес и код — хешами, как считает API. */
  const newLink = async (
    over: Partial<Parameters<typeof insertDmLink>[1]> & { slug?: string; code?: string } = {},
  ) => {
    const slug = over.slug ?? uniq('slug');
    const code = over.code ?? '34df';
    const { id } = await inA((tx) =>
      insertDmLink(tx, {
        templateId: tplAll,
        name: 'Для банка',
        term: 30,
        till: '2027-01-10' as IsoDate,
        contractorId: null,
        params: null,
        notify: false,
        slugHash: hash(`dm-link:${slug}`),
        slugEnc: 'v1.x',
        codeHash: hash(`dm-link-code:${slug}:${code}`),
        codeEnc: 'v1.y',
        ...over,
      }),
    );
    return { id, slug, code };
  };
  const tryCode = (
    slug: string,
    code: string,
    o: { ip?: string; token?: string; limits?: Partial<DmLinkLimits> } = {},
  ) =>
    dmLinkTryCode(db.app.db, {
      slugHash: hash(`dm-link:${slug}`),
      codeHash: hash(`dm-link-code:${slug}:${code}`),
      ipHash: hash(o.ip ?? uniq('ip')),
      tokenHash: hash(o.token ?? uniq('token')),
      today: TODAY,
      visitor: 'Айбек',
      meta: META,
      limits: { ...LIMITS, ...o.limits },
    });
  const stateOf = (slug: string, o: { ip?: string; token?: string | null } = {}) =>
    dmLinkTarget(db.app.db, {
      slugHash: hash(`dm-link:${slug}`),
      tokenHash: o.token === null ? null : hash(o.token ?? uniq('token')),
      ipHash: hash(o.ip ?? uniq('ip')),
      today: TODAY,
    });
  const logOf = async (linkId: string) =>
    (
      await db.admin.db
        .select({ result: dmLinkLog.result, note: dmLinkLog.note, name: dmLinkLog.name })
        .from(dmLinkLog)
        .where(eq(dmLinkLog.linkId, linkId))
        .orderBy(dmLinkLog.id)
    ).map((r) => r.result);

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец Тест', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810490',
      slug: 'dmd-a',
      owner: owner('dmd-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02811201810491',
      slug: 'dmd-b',
      owner: owner('dmd-owner-b'),
    });
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'dmd-platform', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    const [clerk] = await db.admin.db
      .insert(users)
      .values({ orgId: a.orgId, login: 'dmd-clerk-a', passwordHash: 'x' })
      .returning({ id: users.id });
    clerkA = clerk!.id;
    await db.admin.db.insert(employees).values({
      orgId: a.orgId,
      userId: clerkA,
      fullName: 'Бухгалтер Тест',
      shortName: 'Бухгалтер Т.',
      roleId: a.roles.find((r) => r.templateCode === 'chief')!.id,
    });
    const add = async (code: string, over: Partial<typeof dmTemplates.$inferInsert> = {}) => {
      const [t] = await db.admin.db
        .insert(dmTemplates)
        .values({ code, name: `Шаблон ${code}`, module: 'reports', state: 'published', ...over })
        .returning({ id: dmTemplates.id });
      return t!.id;
    };
    tplAll = await add('dmd-all');
    tplSelected = await add('dmd-selected', { access: 'selected' });
    await db.admin.db.insert(dmTemplateOrgs).values({ templateId: tplSelected, orgId: a.orgId });
    const body = { v: 1, pages: [{ id: 'p1', name: 'Страница 1', items: [] }] };
    await db.admin.db.insert(dmDashboards).values([
      { templateId: tplAll, body, number: 1 },
      { templateId: tplSelected, body, number: 2 },
    ]);
    await db.admin.db.insert(dmDashboardDrafts).values({ templateId: tplAll, body });
    cpA = await inA((tx) => createContractor(tx, a.orgId, contractor('03807819461915'), null));
    cpB = await inB((tx) => createContractor(tx, b.orgId, contractor('03807819461915'), null));
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('дашборд шаблона: организация видит только у шаблонов со своим доступом, черновики — только Админка', async () => {
    expect(await inA((tx) => dmDashboardOf(tx, tplSelected))).toMatchObject({ number: 2 });
    expect(await inB((tx) => dmDashboardOf(tx, tplSelected))).toBeNull();
    expect(await inB((tx) => dmDashboardOf(tx, tplAll))).toMatchObject({ number: 1 });
    expect(await inA((tx) => tx.select().from(dmDashboardDrafts))).toEqual([]);
    expect(await asAdmin((tx) => tx.select().from(dmDashboardDrafts))).toHaveLength(1);
    // Организация дашборд не публикует и не меняет.
    await expect(
      inA((tx) =>
        tx.update(dmDashboards).set({ number: 9 }).where(eq(dmDashboards.templateId, tplAll)),
      ),
    ).resolves.toBeDefined();
    expect((await inB((tx) => dmDashboardOf(tx, tplAll)))?.number).toBe(1);
    await expect(
      inA((tx) => tx.insert(dmDashboards).values({ templateId: tplSelected, body: {}, number: 1 })),
    ).rejects.toThrow();
  });

  it('своё представление видит и меняет только сам сотрудник: не владелец, не другая организация', async () => {
    await withOrgContext(db.app.db, { orgId: a.orgId, userId: clerkA }, (tx) =>
      tx.insert(dmDashViews).values({ templateId: tplAll, slicers: { s1: ['x'] } }),
    );
    const mine = await withOrgContext(db.app.db, { orgId: a.orgId, userId: clerkA }, (tx) =>
      tx.select().from(dmDashViews),
    );
    expect(mine).toHaveLength(1);
    expect(await inA((tx) => tx.select().from(dmDashViews))).toEqual([]);
    expect(await inB((tx) => tx.select().from(dmDashViews))).toEqual([]);
    // Чужое представление не записать и не изменить и от имени владельца.
    await expect(
      inA((tx) => tx.insert(dmDashViews).values({ templateId: tplSelected, userId: clerkA })),
    ).rejects.toThrow();
    const changed = await inA((tx) =>
      tx
        .update(dmDashViews)
        .set({ slicers: { s1: ['y'] } })
        .returning({ id: dmDashViews.id }),
    );
    expect(changed).toEqual([]);
    const [still] = await db.admin.db.select().from(dmDashViews);
    expect(still!.slicers).toEqual({ s1: ['x'] });
  });

  it('ссылки: выдаёт сотрудник своей организации от своего имени; чужая организация не видит; контрагент — только свой', async () => {
    const { id } = await newLink();
    expect(await inA((tx) => tx.select().from(dmLinks).where(eq(dmLinks.id, id)))).toHaveLength(1);
    expect(await inB((tx) => tx.select().from(dmLinks).where(eq(dmLinks.id, id)))).toEqual([]);
    // Контрагент другой организации — отказ составного ключа.
    await expect(newLink({ contractorId: cpB })).rejects.toThrow();
    await expect(newLink({ contractorId: cpA })).resolves.toMatchObject({ id: expect.any(String) });
    // Администратор платформы видит все, но не выдаёт.
    expect(
      await asAdmin((tx) => tx.select({ id: dmLinks.id }).from(dmLinks).where(eq(dmLinks.id, id))),
    ).toHaveLength(1);
    // Выдача с «грязным» счётом или чужим автором — отказ политики вставки.
    await expect(
      inA((tx) =>
        tx.insert(dmLinks).values({
          templateId: tplAll,
          name: 'x',
          term: 30,
          till: '2027-01-10',
          slugHash: hash(uniq('s')),
          slugEnc: 'e',
          codeHash: hash(uniq('c')),
          codeEnc: 'e',
          fails: 3,
        }),
      ),
    ).rejects.toThrow();
    // Адрес, шаблон и срок после выдачи не меняются, удалить нельзя.
    await expect(
      inA((tx) => tx.update(dmLinks).set({ till: '2030-01-01' }).where(eq(dmLinks.id, id))),
    ).rejects.toEqual(permissionDenied);
    await expect(inA((tx) => tx.delete(dmLinks).where(eq(dmLinks.id, id)))).rejects.toEqual(
      permissionDenied,
    );
    // Запомненные браузеры роли приложения не видны совсем.
    await expect(inA((tx) => tx.select().from(dmLinkGrants))).rejects.toEqual(permissionDenied);
  });

  it('верный код: браузер запомнен, страница открыта только с его cookie; регистр букв различается', async () => {
    const { id, slug } = await newLink({ code: '34df' });
    expect(await tryCode(slug, '34DF')).toMatchObject({ outcome: 'wrong' });
    const ok = await tryCode(slug, '34df', { token: 'browser-1' });
    expect(ok).toMatchObject({ outcome: 'ok', linkId: id, orgId: a.orgId, closedNow: false });
    expect(await stateOf(slug, { token: 'browser-1' })).toMatchObject({
      state: 'open',
      linkId: id,
      orgId: a.orgId,
      visitor: 'Айбек',
      till: '2027-01-10',
    });
    expect(await stateOf(slug, { token: 'browser-2' })).toEqual({ state: 'code' });
    expect(await stateOf(slug, { token: null })).toEqual({ state: 'code' });
    // Неизвестный адрес — так же, как известный без кода.
    expect(await stateOf('no-such-slug', { token: 'browser-1' })).toEqual({ state: 'code' });
    expect(await logOf(id)).toEqual(['wrong', 'open']);
    // «Выйти» — код забыт.
    await dmLinkForget(db.app.db, hash(`dm-link:${slug}`), hash('browser-1'));
    expect(await stateOf(slug, { token: 'browser-1' })).toEqual({ state: 'code' });
  });

  it('5 неверных кодов подряд — ввод закрыт на 15 минут, даже верный код не проходит', async () => {
    const { id, slug } = await newLink();
    for (let i = 1; i <= 4; i += 1) {
      expect(await tryCode(slug, '00aa')).toMatchObject({ outcome: 'wrong' });
    }
    const fifth = await tryCode(slug, '00aa');
    expect(fifth.outcome).toBe('locked');
    const until = fifth.until!.getTime();
    expect(until - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(until - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 5_000);
    expect(await tryCode(slug, '34df')).toMatchObject({ outcome: 'locked' });
    expect(await stateOf(slug)).toMatchObject({ state: 'locked' });
    const notes = await db.admin.db
      .select({ note: dmLinkLog.note })
      .from(dmLinkLog)
      .where(and(eq(dmLinkLog.linkId, id), eq(dmLinkLog.result, 'wrong')))
      .orderBy(dmLinkLog.id);
    expect(notes.map((n) => n.note)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('10 неверных за сутки — ссылка закрыта до «Сменить код»: история, браузер с кодом видит «Ссылка закрыта», верный код — «больше не действует»', async () => {
    const { id, slug } = await newLink();
    expect(await tryCode(slug, '34df', { token: 'holder' })).toMatchObject({ outcome: 'ok' });
    const many = { limits: { tries: 100 } };
    const results = [];
    for (let i = 1; i <= 10; i += 1) results.push(await tryCode(slug, '00aa', many));
    expect(results.slice(0, 9).every((r) => r.outcome === 'wrong')).toBe(true);
    expect(results[9]).toMatchObject({ outcome: 'closed', closedNow: true, linkId: id });
    // Следующий неверный — уже без «закрыта сейчас».
    expect(await tryCode(slug, '00aa', many)).toMatchObject({
      outcome: 'closed',
      closedNow: false,
    });
    expect(await stateOf(slug, { token: 'holder' })).toEqual({ state: 'closed' });
    expect(await stateOf(slug)).toEqual({ state: 'code' });
    expect(await tryCode(slug, '34df')).toMatchObject({ outcome: 'gone' });
    const log = await logOf(id);
    expect(log.filter((r) => r === 'closed')).toHaveLength(1);
    expect(log.at(-1)).toBe('gone');
    const history = await db.admin.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'dm_link'), eq(auditLog.entityId, id)));
    expect(history.map((h) => h.action)).toEqual(['dm_close']);
    // «Сменить код» (новый номер кода) — снова открывается новым кодом.
    await inA((tx) =>
      tx
        .update(dmLinks)
        .set({
          closedAt: null,
          codeVersion: 2,
          codeAt: sql`now()`,
          codeHash: hash(`dm-link-code:${slug}:12Ab`),
        })
        .where(eq(dmLinks.id, id)),
    );
    expect(await tryCode(slug, '12Ab', { token: 'holder-2' })).toMatchObject({ outcome: 'ok' });
    expect(await stateOf(slug, { token: 'holder' })).toEqual({ state: 'code' });
    expect(await stateOf(slug, { token: 'holder-2' })).toMatchObject({ state: 'open' });
    // Счёт за сутки — с момента нового кода: один неверный после смены не закрывает ссылку.
    expect(await tryCode(slug, '00aa', many)).toMatchObject({ outcome: 'wrong', closedNow: false });
  });

  it('верный код снимает счёт подряд; браузеров не больше предела — старый забывается; истёкший — снова код', async () => {
    const { slug } = await newLink();
    for (let i = 1; i <= 4; i += 1) {
      expect(await tryCode(slug, '00aa')).toMatchObject({ outcome: 'wrong' });
    }
    expect(await tryCode(slug, '34df', { token: 'g1' })).toMatchObject({ outcome: 'ok' });
    for (let i = 1; i <= 4; i += 1) {
      expect(await tryCode(slug, '00aa')).toMatchObject({ outcome: 'wrong' });
    }
    const two = { limits: { maxGrants: 2 } };
    expect(await tryCode(slug, '34df', { token: 'g2', ...two })).toMatchObject({ outcome: 'ok' });
    expect(await tryCode(slug, '34df', { token: 'g3', ...two })).toMatchObject({ outcome: 'ok' });
    expect(await stateOf(slug, { token: 'g1' })).toEqual({ state: 'code' });
    expect(await stateOf(slug, { token: 'g2' })).toMatchObject({ state: 'open' });
    expect(await stateOf(slug, { token: 'g3' })).toMatchObject({ state: 'open' });
    await db.admin.db
      .update(dmLinkGrants)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(dmLinkGrants.tokenHash, hash('g2')));
    expect(await stateOf(slug, { token: 'g2' })).toEqual({ state: 'code' });
  });

  it('что браузер смотрел в прошлый раз: только с действующим кодом этого браузера', async () => {
    const { id, slug } = await newLink();
    const slugHash = hash(`dm-link:${slug}`);
    expect(await tryCode(slug, '34df', { token: 'seen-1' })).toMatchObject({ outcome: 'ok' });
    expect(await dmLinkSeen(db.app.db, slugHash, hash('seen-1'), { month: '2026-11' })).toEqual({
      known: true,
      before: null,
    });
    expect(await dmLinkSeen(db.app.db, slugHash, hash('seen-1'), { month: '2026-10' })).toEqual({
      known: true,
      before: { month: '2026-11' },
    });
    // Чужой браузер, другой адрес — не знает.
    expect(await dmLinkSeen(db.app.db, slugHash, hash('seen-2'), {})).toEqual({
      known: false,
      before: null,
    });
    expect(await dmLinkSeen(db.app.db, hash('dm-link:other'), hash('seen-1'), {})).toMatchObject({
      known: false,
    });
    await expect(
      dmLinkSeen(db.app.db, slugHash, hash('seen-1'), ['x'] as unknown as Record<string, unknown>),
    ).rejects.toThrow();
    // Новый верный ввод в том же браузере начинает с чистого листа; «Сменить код» — браузер не знает.
    expect(await tryCode(slug, '34df', { token: 'seen-1' })).toMatchObject({ outcome: 'ok' });
    expect(await dmLinkSeen(db.app.db, slugHash, hash('seen-1'), { month: '2026-09' })).toEqual({
      known: true,
      before: null,
    });
    await inA((tx) =>
      tx
        .update(dmLinks)
        .set({ codeVersion: 2, codeAt: sql`now()`, codeHash: hash(`dm-link-code:${slug}:12Ab`) })
        .where(eq(dmLinks.id, id)),
    );
    expect(await dmLinkSeen(db.app.db, slugHash, hash('seen-1'), {})).toMatchObject({
      known: false,
    });
  });

  it('3 неверных кода за час с одного адреса по любым ссылкам и неизвестным адресам — адрес закрыт на час', async () => {
    const ip = uniq('ip-brute');
    const one = await newLink();
    const two = await newLink();
    expect(await tryCode(one.slug, '00aa', { ip })).toMatchObject({
      outcome: 'wrong',
      triesLeft: 2,
    });
    expect(await tryCode('unknown-slug', '00aa', { ip })).toMatchObject({
      outcome: 'wrong',
      triesLeft: 1,
      linkId: null,
    });
    const third = await tryCode(two.slug, '00aa', { ip });
    expect(third.outcome).toBe('ip_locked');
    expect(third.until!.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
    // Верный код с этого адреса — тоже нет; с другого — да.
    expect(await tryCode(one.slug, '34df', { ip })).toMatchObject({ outcome: 'ip_locked' });
    expect(await stateOf(one.slug, { ip })).toMatchObject({ state: 'ip_locked' });
    expect(await tryCode(one.slug, '34df')).toMatchObject({ outcome: 'ok' });
    const kinds = await db.admin.db
      .select({ kind: rateLimits.kind })
      .from(rateLimits)
      .where(eq(rateLimits.subject, hash(ip)));
    expect(kinds.map((k) => k.kind).sort()).toEqual([
      'dm_link_ip',
      'dm_link_ip',
      'dm_link_ip',
      'dm_link_ip_lock',
    ]);
  });

  it('отозванная и истёкшая ссылка: снаружи — как обычная, верный код — «больше не действует»', async () => {
    const revoked = await newLink();
    expect(await tryCode(revoked.slug, '34df', { token: 'r1' })).toMatchObject({ outcome: 'ok' });
    await inA((tx) =>
      tx
        .update(dmLinks)
        .set({ revokedAt: sql`now()`, revokedBy: a.ownerUserId })
        .where(eq(dmLinks.id, revoked.id)),
    );
    expect(await stateOf(revoked.slug, { token: 'r1' })).toEqual({ state: 'code' });
    expect(await tryCode(revoked.slug, '34df')).toMatchObject({ outcome: 'gone' });
    // Отозванная не возвращается.
    await expect(
      inA((tx) =>
        tx
          .update(dmLinks)
          .set({ revokedAt: null, revokedBy: null })
          .where(eq(dmLinks.id, revoked.id)),
      ),
    ).resolves.toBeDefined();
    const [still] = await db.admin.db.select().from(dmLinks).where(eq(dmLinks.id, revoked.id));
    expect(still!.revokedAt).not.toBeNull();
    const expired = await newLink({ till: '2026-12-10' as IsoDate });
    expect(await tryCode(expired.slug, '34df')).toMatchObject({ outcome: 'gone' });
    expect(await logOf(expired.id)).toEqual(['gone']);
  });

  it('отозванная и истёкшая ссылка неверными кодами не закрываются: счёт — только адресу, как у неизвестной', async () => {
    const revoked = await newLink();
    await inA((tx) =>
      tx
        .update(dmLinks)
        .set({ revokedAt: sql`now()`, revokedBy: a.ownerUserId })
        .where(eq(dmLinks.id, revoked.id)),
    );
    const expired = await newLink({ till: '2026-12-10' as IsoDate });
    const many = { limits: { dayMax: 3 } };
    for (const link of [revoked, expired]) {
      for (let i = 1; i <= 6; i += 1) {
        expect(await tryCode(link.slug, '00aa', many)).toMatchObject({
          outcome: 'wrong',
          linkId: null,
          closedNow: false,
        });
      }
      expect(await stateOf(link.slug)).toEqual({ state: 'code' });
      const [row] = await db.admin.db.select().from(dmLinks).where(eq(dmLinks.id, link.id));
      expect(row).toMatchObject({ fails: 0, lockedUntil: null, closedAt: null });
      expect((await logOf(link.id)).filter((r) => r !== 'gone')).toEqual([]);
    }
  });

  it('администратор платформы: видит ссылки и может только отозвать — не выдаёт и не меняет другое', async () => {
    const { id } = await newLink();
    await expect(
      asAdmin((tx) => tx.update(dmLinks).set({ name: 'Чужое' }).where(eq(dmLinks.id, id))),
    ).rejects.toThrow();
    await expect(
      asAdmin((tx) =>
        tx
          .update(dmLinks)
          .set({ revokedAt: sql`now()`, revokedBy: adminId })
          .where(eq(dmLinks.id, id)),
      ),
    ).resolves.toBeDefined();
    const [row] = await db.admin.db.select().from(dmLinks).where(eq(dmLinks.id, id));
    expect(row).toMatchObject({ name: 'Для банка', revokedBy: adminId });
    expect(row!.revokedAt).not.toBeNull();
    await expect(
      asAdmin((tx) =>
        tx.insert(dmLinks).values({
          orgId: a.orgId,
          templateId: tplAll,
          name: 'x',
          term: 30,
          till: '2027-01-10',
          slugHash: hash(uniq('s')),
          slugEnc: 'e',
          codeHash: hash(uniq('c')),
          codeEnc: 'e',
          createdBy: adminId,
        }),
      ),
    ).rejects.toThrow();
  });

  it('журнал открытий и общая память: только своя организация; записи журнала не меняются', async () => {
    const { id } = await newLink();
    const ctxAnon = { orgId: a.orgId, userId: null };
    await withOrgContext(db.app.db, ctxAnon, (tx) =>
      writeDmLinkLog(tx, {
        linkId: id,
        result: 'param',
        name: 'Айбек',
        meta: META,
        note: 'Месяц: 2026-11',
      }),
    );
    expect(
      await inA((tx) => tx.select().from(dmLinkLog).where(eq(dmLinkLog.linkId, id))),
    ).toHaveLength(1);
    expect(await inB((tx) => tx.select().from(dmLinkLog).where(eq(dmLinkLog.linkId, id)))).toEqual(
      [],
    );
    // Журнал другой организации не записать.
    await expect(
      inB((tx) => writeDmLinkLog(tx, { linkId: id, result: 'refresh', name: null, meta: META })),
    ).rejects.toThrow();
    await expect(
      inA((tx) => tx.update(dmLinkLog).set({ name: 'x' }).where(eq(dmLinkLog.linkId, id))),
    ).rejects.toEqual(permissionDenied);

    const key = hash(uniq('cache'));
    const at = await withOrgContext(db.app.db, ctxAnon, (tx) =>
      dashCacheWrite(tx, {
        key,
        orgId: a.orgId,
        templateId: tplAll,
        columns: [{ code: 'n' }],
        rowCount: 3,
        more: false,
        ms: 5,
        parts: ['[[1],[2]]', '[[3]]'],
        seconds: 300,
      }),
    );
    const part1 = await inA((tx) => dashCacheRead(tx, key, 1));
    expect(part1).toMatchObject({ data: '[[3]]', head: { parts: 2, rowCount: 3, ms: 5 } });
    expect(part1!.head.at.toISOString()).toBe(at.toISOString());
    expect(await inB((tx) => dashCacheRead(tx, key, 0))).toBeNull();
    // Чужую организацию в память не записать.
    await expect(
      inB((tx) =>
        dashCacheWrite(tx, {
          key: hash(uniq('cache')),
          orgId: a.orgId,
          templateId: tplAll,
          columns: [],
          rowCount: 0,
          more: false,
          ms: 1,
          parts: ['[]'],
          seconds: 300,
        }),
      ),
    ).rejects.toThrow();
    // Два запуска одного ключа одновременно не падают: остаётся один результат целиком.
    const twin = hash(uniq('cache'));
    const put = (n: number) =>
      withOrgContext(db.app.db, ctxAnon, (tx) =>
        dashCacheWrite(tx, {
          key: twin,
          orgId: a.orgId,
          templateId: tplAll,
          columns: [],
          rowCount: n,
          more: false,
          ms: 1,
          parts: [`[[${n}]]`],
          seconds: 300,
        }),
      );
    await Promise.all([put(1), put(2)]);
    const both = await db.admin.db.select().from(dmDashCache).where(eq(dmDashCache.key, twin));
    expect(both).toHaveLength(1);
    // Истёкшая память не читается и убирается очисткой.
    await db.admin.db
      .update(dmDashCache)
      .set({ at: sql`now() - interval '6 minutes'`, expiresAt: sql`now() - interval '1 second'` })
      .where(eq(dmDashCache.key, key));
    expect(await inA((tx) => dashCacheRead(tx, key, 0))).toBeNull();
    // Журнал старше года — тоже.
    await db.admin.db
      .update(dmLinkLog)
      .set({ at: sql`now() - interval '366 days'` })
      .where(eq(dmLinkLog.linkId, id));
    // Срок короче года — ошибка; в контексте организации очистка ничего не трогает.
    await expect(cleanupDmLinks(db.app.db, 30)).rejects.toThrow();
    expect(await inA((tx) => tx.execute(sql`select app.dm_links_cleanup(365) as n`))).toEqual([
      { n: 0 },
    ]);
    expect(await cleanupDmLinks(db.app.db, 365)).toBeGreaterThanOrEqual(3);
    expect(await db.admin.db.select().from(dmDashCache).where(eq(dmDashCache.key, key))).toEqual(
      [],
    );
    expect(await db.admin.db.select().from(dmLinkLog).where(eq(dmLinkLog.linkId, id))).toEqual([]);
  });

  it('организация ссылки: название, блокировка, «Дашборды по ссылке», закреплённый контрагент', async () => {
    const facts = await withOrgContext(db.app.db, { orgId: a.orgId, userId: null }, (tx) =>
      dmLinkOrgFacts(tx, cpA),
    );
    expect(facts).toEqual({
      orgName: 'Организация А',
      active: true,
      dashLinks: false,
      contractorName: 'ОсОО «Укс»',
    });
    // Контрагент другой организации не виден.
    const other = await withOrgContext(db.app.db, { orgId: a.orgId, userId: null }, (tx) =>
      dmLinkOrgFacts(tx, cpB),
    );
    expect(other?.contractorName).toBeNull();
  });
  it('Админке — названия организаций, имена выдавших и число своих представлений; в организации функции ничего не отдают', async () => {
    const { id } = await newLink({ name: 'Для Админки' });
    const people = (users: string[]) =>
      sql`select user_id, short_name from app.dm_link_people(${`{${users.join(',')}}`}::uuid[])`;
    // Владелец А выдавал ссылки — его имя есть; бухгалтер ссылок не выдавал — его нет.
    const named = await asAdmin((tx) =>
      tx.execute<{ user_id: string }>(people([a.ownerUserId, clerkA])),
    );
    expect(named.map((r) => r.user_id)).toEqual([a.ownerUserId]);
    expect(await inA((tx) => tx.execute(people([a.ownerUserId])))).toHaveLength(0);
    expect(await inB((tx) => tx.execute(people([a.ownerUserId])))).toHaveLength(0);
    // Список ссылок Админки: название организации и имя выдавшего, хотя организации ему через RLS не видны.
    const rows = await asAdmin((tx) => dmLinkList(tx, new Date(0), id));
    expect(rows[0]).toMatchObject({ orgName: 'Организация А', name: 'Для Админки' });
    expect(rows[0]!.createdByName).toBeTruthy();
    // Своё представление с дашбордом у бухгалтера: Админка видит только число, организация — ничего.
    await withOrgContext(db.app.db, { orgId: a.orgId, userId: clerkA }, (tx) =>
      tx.insert(dmDashViews).values({
        templateId: tplSelected,
        body: { pages: [], flt: [] },
        baseNumber: 2,
        changedAt: new Date(),
      }),
    );
    const count = sql`select app.dm_dash_view_count(${tplSelected}::uuid) as n`;
    expect((await asAdmin((tx) => tx.execute<{ n: number }>(count)))[0]!.n).toBe(1);
    expect((await inA((tx) => tx.execute<{ n: number }>(count)))[0]!.n).toBe(0);
    expect((await asAdmin((tx) => dmAdminDashFacts(tx, tplSelected))).views).toBe(1);
  });
});
