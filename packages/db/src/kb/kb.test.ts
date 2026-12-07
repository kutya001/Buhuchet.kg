import { hashPassword } from '@buhuchet/adapters/password';
import { KB_STEP_RULES } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from '../auth/auth';
import { withOrgContext } from '../context';
import { writeHistory } from '../history';
import {
  kbAddKnown,
  kbArticles,
  kbCatalog,
  kbDoneFacts,
  kbFeatureOnDates,
  kbKnownKeys,
  kbMarkArticleRead,
  kbMarkDone,
  kbMarksOf,
  kbMembers,
  kbReachedOf,
  kbReadArticles,
  kbRecordLevels,
  kbReplaceHand,
  kbResetKnown,
  kbScreenUi,
  kbSetSkipped,
  kbShowContent,
  kbUnmarkHand,
} from './kb';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { kbArticleReads, kbKnown, kbLevels, kbProgress, telegramLinks, users } from '../schema';
import { createEmployee } from '../staff/staff';
import { writeStatusChange } from '../status';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedKbReference,
  type TestDatabase,
} from '../testing';

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});

describe.skipIf(!databaseAvailable())('«База знаний»: прогресс пользователей', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId: string;
  let accUserId: string;
  let accEmployeeId: string;
  const inOrg = <T>(
    org: CreatedOrganization,
    userId: string,
    fn: Parameters<typeof withOrgContext<T>>[2],
  ) => withOrgContext(db.app.db, { orgId: org.orgId, userId }, fn);
  const asOwner = <T>(org: CreatedOrganization, fn: Parameters<typeof withOrgContext<T>>[2]) =>
    inOrg(org, org.ownerUserId, fn);

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedKbReference(db.admin.db);
    const passwordHash = await hashPassword('Bh-4821-temp');
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'platform', passwordHash, isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    a = await createOrganization(db.app.db, {
      name: 'ОсОО «Альфа»',
      inn: '01811201810456',
      slug: 'alfa',
      owner: { fullName: 'Асанов Асан Асанович', login: 'asanov', passwordHash },
    });
    b = await createOrganization(db.app.db, {
      name: 'ОсОО «Бета»',
      inn: '02811201810457',
      slug: 'beta',
      owner: { fullName: 'Бекова Бермет', login: 'bekova', passwordHash },
    });
    const acc = a.roles.find((r) => r.templateCode === 'acc')!;
    accEmployeeId = await asOwner(a, (tx) =>
      createEmployee(tx, {
        fullName: 'Усенова Айгуль',
        shortName: 'Айгуль У.',
        login: 'usenova',
        passwordHash,
        phone: null,
        role: { id: acc.id, name: acc.name },
      }),
    );
    const [user] = await db.admin.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.login, 'usenova'));
    accUserId = user!.id;
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('шаги, группы, уровни, статьи и описание экранов — из refDB.json', async () => {
    const catalog = await kbCatalog(db.app.db);
    expect(catalog.steps.length).toBeGreaterThan(50);
    expect(catalog.steps.find((s) => s.id === 'profile')).toMatchObject({
      g: 'org',
      star: 1,
      evk: 'org.main',
    });
    expect(catalog.groups.map((g) => g.id)).toContain('lists');
    expect(catalog.levels.business[0]).toEqual({ n: 'Новичок', p: 0 });
    expect(catalog.levels.business.length).toBeGreaterThan(3);
    const articles = await kbArticles(db.app.db);
    expect(articles.find((x) => x.mod === 'staff')).toBeDefined();
    const ui = await kbScreenUi(db.app.db);
    expect(Object.keys(ui.tabs ?? {})).toContain('staff.list');
  });

  it('шаг засчитывается один раз и навсегда: способ и момент не меняются', async () => {
    expect(await asOwner(a, (tx) => kbMarkDone(tx, 'profile', 'action'))).toBe(true);
    expect(await asOwner(a, (tx) => kbMarkDone(tx, 'profile', 'data'))).toBe(false);
    const marks = await asOwner(a, (tx) => kbMarksOf(tx, [a.ownerUserId]));
    expect(marks.get(a.ownerUserId)?.get('profile')).toEqual({
      done: { how: 'action', at: expect.any(String) },
      skipped: false,
    });
    const [row] = await db.admin.db
      .select()
      .from(kbProgress)
      .where(eq(kbProgress.stepId, 'profile'));
    expect(row).toMatchObject({ orgId: a.orgId, userId: a.ownerUserId, doneHow: 'action' });
  });

  it('«Пропустить» — только не выполненный шаг; выполнение снимает пропуск; «Вернуть»', async () => {
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'policy', true))).toBe(true);
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'policy', true))).toBe(false);
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'profile', true))).toBe(false);
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'remind', true))).toBe(true);
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'remind', false))).toBe(true);
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'remind', false))).toBe(false);
    expect(await asOwner(a, (tx) => kbMarkDone(tx, 'policy', 'data'))).toBe(true);
    const marks = (await asOwner(a, (tx) => kbMarksOf(tx, [a.ownerUserId]))).get(a.ownerUserId)!;
    expect(marks.get('policy')).toEqual({
      done: { how: 'data', at: expect.any(String) },
      skipped: false,
    });
    expect(marks.get('remind')).toEqual({ done: null, skipped: false });
  });

  it('(прототип v74) шаг, отмеченный вручную: «Отменить» и «Снять отметку», выполненный — меняет способ', async () => {
    const marksOf = async () =>
      (await asOwner(a, (tx) => kbMarksOf(tx, [a.ownerUserId]))).get(a.ownerUserId)!;
    expect(await asOwner(a, (tx) => kbSetSkipped(tx, 'cols', true))).toBe(true);
    expect(await asOwner(a, (tx) => kbMarkDone(tx, 'cols', 'hand'))).toBe(true);
    expect((await marksOf()).get('cols')).toEqual({
      done: { how: 'hand', at: expect.any(String) },
      skipped: false,
    });
    // «Отменить» сразу после отметки пропущенного шага — снова пропущен.
    expect(await asOwner(a, (tx) => kbUnmarkHand(tx, 'cols', true))).toBe(true);
    expect((await marksOf()).get('cols')).toEqual({ done: null, skipped: true });
    expect(await asOwner(a, (tx) => kbUnmarkHand(tx, 'cols', false))).toBe(false);
    // Отмечен снова и выполнен на самом деле: способ меняется, снять отметку уже нельзя.
    expect(await asOwner(a, (tx) => kbMarkDone(tx, 'cols', 'hand'))).toBe(true);
    expect(await asOwner(a, (tx) => kbReplaceHand(tx, 'cols', 'hand'))).toBe(false);
    expect(await asOwner(a, (tx) => kbReplaceHand(tx, 'cols', 'use'))).toBe(true);
    expect((await marksOf()).get('cols')?.done?.how).toBe('use');
    expect(await asOwner(a, (tx) => kbUnmarkHand(tx, 'cols', false))).toBe(false);
    // Шаг, засчитанный другим способом, не трогается.
    expect(await asOwner(a, (tx) => kbReplaceHand(tx, 'profile', 'data'))).toBe(false);
    expect(await asOwner(a, (tx) => kbUnmarkHand(tx, 'profile', false))).toBe(false);
    expect((await marksOf()).get('profile')?.done?.how).toBe('action');
  });

  it('уровни записываются один раз, статья читается один раз', async () => {
    await asOwner(a, (tx) => kbRecordLevels(tx, [0, 1, 2]));
    await asOwner(a, (tx) => kbRecordLevels(tx, [2, 3]));
    await asOwner(a, (tx) => kbRecordLevels(tx, []));
    const reached = await asOwner(a, (tx) => kbReachedOf(tx, [a.ownerUserId, accUserId]));
    expect(reached.get(a.ownerUserId)?.map((r) => r.level)).toEqual([0, 1, 2, 3]);
    expect(reached.get(accUserId)).toEqual([]);
    expect(await asOwner(a, (tx) => kbMarkArticleRead(tx, 'a15'))).toBe(true);
    expect(await asOwner(a, (tx) => kbMarkArticleRead(tx, 'a15'))).toBe(false);
    const read = await asOwner(a, (tx) => kbReadArticles(tx, a.ownerUserId));
    expect([...read.keys()]).toEqual(['a15']);
  });

  it('чужая организация не видна', async () => {
    await asOwner(b, (tx) => kbMarkDone(tx, 'tg', 'data'));
    for (const table of [kbProgress, kbArticleReads, kbLevels]) {
      const rows = await asOwner(b, (tx) => tx.select({ userId: table.userId }).from(table));
      expect(rows.every((r) => r.userId === b.ownerUserId)).toBe(true);
    }
    expect(
      (await asOwner(b, (tx) => kbMarksOf(tx, [a.ownerUserId]))).get(a.ownerUserId)?.size,
    ).toBe(0);
    expect((await asOwner(b, (tx) => kbReachedOf(tx, [a.ownerUserId]))).get(a.ownerUserId)).toEqual(
      [],
    );
    expect((await asOwner(b, (tx) => kbReadArticles(tx, a.ownerUserId))).size).toBe(0);
    // Указать чужую организацию или чужого пользователя нельзя.
    await expect(
      asOwner(b, (tx) =>
        tx.insert(kbProgress).values({ orgId: a.orgId, userId: b.ownerUserId, stepId: 'x' }),
      ),
    ).rejects.toEqual(permissionDenied);
    const changed = await asOwner(b, (tx) =>
      tx
        .update(kbProgress)
        .set({ skippedAt: sql`now()` })
        .where(eq(kbProgress.userId, a.ownerUserId))
        .returning(),
    );
    expect(changed).toEqual([]);
  });

  it('в своей организации прогресс виден всем, а пишется только свой', async () => {
    await inOrg(a, accUserId, (tx) => kbMarkDone(tx, 'search', 'use'));
    const marks = await asOwner(a, (tx) => kbMarksOf(tx, [a.ownerUserId, accUserId]));
    expect(marks.get(accUserId)?.get('search')?.done?.how).toBe('use');
    expect(marks.get(a.ownerUserId)?.get('profile')?.done?.how).toBe('action');
    await expect(
      inOrg(a, accUserId, (tx) =>
        tx.insert(kbProgress).values({ userId: a.ownerUserId, stepId: 'tg' }),
      ),
    ).rejects.toEqual(permissionDenied);
    await expect(
      inOrg(a, accUserId, (tx) => tx.insert(kbLevels).values({ userId: a.ownerUserId, level: 5 })),
    ).rejects.toEqual(permissionDenied);
    const changed = await inOrg(a, accUserId, (tx) =>
      tx
        .update(kbProgress)
        .set({ skippedAt: sql`now()` })
        .where(eq(kbProgress.userId, a.ownerUserId))
        .returning(),
    );
    expect(changed).toEqual([]);
  });

  it('отметки не удаляются, а у шага меняются только способ, момент и пропуск', async () => {
    await expect(asOwner(a, (tx) => tx.delete(kbProgress))).rejects.toEqual(permissionDenied);
    await expect(asOwner(a, (tx) => tx.delete(kbLevels))).rejects.toEqual(permissionDenied);
    await expect(asOwner(a, (tx) => tx.delete(kbArticleReads))).rejects.toEqual(permissionDenied);
    await expect(
      asOwner(a, (tx) => tx.update(kbProgress).set({ stepId: 'other' })),
    ).rejects.toEqual(permissionDenied);
    await expect(
      asOwner(a, (tx) => tx.update(kbLevels).set({ reachedAt: sql`now()` })),
    ).rejects.toEqual(permissionDenied);
    await expect(
      asOwner(a, (tx) => tx.update(kbArticleReads).set({ readAt: sql`now()` })),
    ).rejects.toEqual(permissionDenied);
  });

  it('прогресс администратора платформы — без организации, виден только ему', async () => {
    const mark = (userId: string) =>
      withUserContext(db.app.db, userId, (tx) => kbMarkDone(tx, 'theme', 'use'));
    expect(await mark(adminId)).toBe(true);
    const [row] = await db.admin.db.select().from(kbProgress).where(eq(kbProgress.userId, adminId));
    expect(row).toMatchObject({ orgId: null, stepId: 'theme' });
    const own = await withUserContext(db.app.db, adminId, (tx) =>
      kbMarksOf(tx, [adminId, a.ownerUserId]),
    );
    expect([...own.get(adminId)!.keys()]).toEqual(['theme']);
    expect(own.get(a.ownerUserId)?.size).toBe(0);
    expect((await asOwner(a, (tx) => kbMarksOf(tx, [adminId]))).get(adminId)?.size).toBe(0);
  });

  it('сценарии показов и тексты облачков — из refDB.json, только активные', async () => {
    const { ui, shows } = await kbShowContent(db.app.db);
    expect(shows.find((s) => s.id === 'sh-profile')).toMatchObject({
      step: 'profile',
      scr: 'org.main',
    });
    expect(shows.every((s) => s.active !== false)).toBe(true);
    expect(ui.ui?.finLookT).toBe('Готово');
    expect(ui.fields?.['nc-inn']).toMatchObject({ n: 'ИНН', req: 1 });
    expect(ui.els?.length).toBeGreaterThan(5);
  });

  it('знакомые элементы: свои, без повторов, «Показывать всё заново» удаляет все', async () => {
    expect(await asOwner(a, (tx) => kbAddKnown(tx, ['g:max', 's:org.main|ИНН', 'g:max']))).toBe(2);
    expect(await asOwner(a, (tx) => kbAddKnown(tx, ['g:max', 'g:cols']))).toBe(3);
    expect(await asOwner(a, (tx) => kbKnownKeys(tx))).toEqual(
      expect.arrayContaining(['g:max', 's:org.main|ИНН', 'g:cols']),
    );
    // Сотрудник своей организации и владелец чужой чужого списка не видят и не меняют.
    expect(await inOrg(a, accUserId, (tx) => kbKnownKeys(tx))).toEqual([]);
    expect(await inOrg(a, accUserId, (tx) => tx.select().from(kbKnown))).toEqual([]);
    expect(await asOwner(b, (tx) => tx.select().from(kbKnown))).toEqual([]);
    await expect(
      inOrg(a, accUserId, (tx) => tx.insert(kbKnown).values({ userId: a.ownerUserId, key: 'g:x' })),
    ).rejects.toEqual(permissionDenied);
    await expect(
      asOwner(b, (tx) =>
        tx.insert(kbKnown).values({ orgId: a.orgId, userId: b.ownerUserId, key: 'g:x' }),
      ),
    ).rejects.toEqual(permissionDenied);
    expect(await asOwner(b, (tx) => tx.delete(kbKnown).returning())).toEqual([]);
    expect(await inOrg(a, accUserId, (tx) => kbResetKnown(tx))).toBe(0);
    // Менять строки нельзя, неверный ключ база не примет.
    await expect(asOwner(a, (tx) => tx.update(kbKnown).set({ key: 'g:y' }))).rejects.toEqual(
      permissionDenied,
    );
    await expect(asOwner(a, (tx) => kbAddKnown(tx, ['x:bad']))).rejects.toBeDefined();
    expect(await asOwner(a, (tx) => kbResetKnown(tx))).toBe(3);
    expect(await asOwner(a, (tx) => kbKnownKeys(tx))).toEqual([]);
  });

  it('знакомые элементы администратора платформы — без организации, только у него', async () => {
    const asAdmin = <T>(fn: Parameters<typeof withUserContext<T>>[2]) =>
      withUserContext(db.app.db, adminId, fn);
    expect(await asAdmin((tx) => kbAddKnown(tx, ['g:search']))).toBe(1);
    const [row] = await db.admin.db.select().from(kbKnown).where(eq(kbKnown.userId, adminId));
    expect(row).toMatchObject({ orgId: null, key: 'g:search' });
    expect(await asOwner(a, (tx) => tx.select().from(kbKnown))).toEqual([]);
    // Пользователь организации вне её контекста строку «без организации» не создаёт и не видит чужих.
    const asUser = <T>(fn: Parameters<typeof withUserContext<T>>[2]) =>
      withUserContext(db.app.db, a.ownerUserId, fn);
    await expect(
      asUser((tx) => tx.insert(kbKnown).values({ userId: a.ownerUserId, key: 'g:x' })),
    ).rejects.toEqual(permissionDenied);
    expect(await asUser((tx) => tx.select().from(kbKnown))).toEqual([]);
    expect(await asAdmin((tx) => kbResetKnown(tx))).toBe(1);
  });

  it('факты «Сделать» — из своей истории изменений и своего Telegram', async () => {
    await asOwner(a, (tx) =>
      writeHistory(
        tx,
        {
          entity: 'organization',
          entityId: a.orgId,
          action: 'update',
          changes: [{ field: 'name', from: 'А', to: 'Б' }],
        },
        {
          entity: 'org_settings',
          entityId: a.orgId,
          action: 'update',
          changes: [{ field: 'features', from: { fee: false }, to: { fee: true } }],
        },
        {
          entity: 'org_report_type',
          entityId: 'ОТЧ-01',
          action: 'update',
          changes: [{ field: 'needFile', from: false, to: true }],
        },
        {
          entity: 'org_account',
          entityId: '00000000-0000-4000-8000-000000000001',
          action: 'create',
          changes: [{ field: 'bank', from: null, to: 'M-Bank' }],
        },
      ),
    );
    await db.admin.db
      .insert(telegramLinks)
      .values({ userId: a.ownerUserId, orgId: a.orgId, chatId: 7001 });
    const steps = ['profile', 'accs', 'policy', 'remind', 'types', 'typecfg', 'tg', 'emps'].map(
      (id) => ({
        id,
        rule: KB_STEP_RULES[id]!.done!,
      }),
    );
    const owner = await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps));
    expect([...owner.keys()].sort()).toEqual([
      'accs',
      'emps',
      'policy',
      'profile',
      'tg',
      'typecfg',
    ]);
    expect(owner.get('tg')).toBeInstanceOf(Date);
    // Действия владельца сотруднику не засчитываются; правка счёта (не «Добавлен») — тоже нет.
    await inOrg(a, accUserId, (tx) =>
      writeHistory(tx, {
        entity: 'org_account',
        entityId: '00000000-0000-4000-8000-000000000001',
        action: 'update',
        changes: [{ field: 'holder', from: 'А', to: 'Б' }],
      }),
    );
    const acc = await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps));
    expect(acc.size).toBe(0);
    // Другая организация не видит ни истории, ни Telegram владельца «Альфы».
    expect((await asOwner(b, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).size).toBe(0);
    expect(await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, []))).toEqual(new Map());
  });

  it('факты «Сделать» контрагентов: ответственный, разовый, страница', async () => {
    const cp = '00000000-0000-4000-8000-0000000000c1';
    const steps = ['resp', 'oneoff', 'cppage'].map((id) => ({
      id,
      rule: KB_STEP_RULES[id]!.done!,
    }));
    // Постоянный контрагент без ответственного в записи и правка другого поля шагов не засчитывают.
    await inOrg(a, accUserId, (tx) =>
      writeHistory(
        tx,
        {
          entity: 'contractor',
          entityId: cp,
          action: 'create',
          changes: [{ field: 'kind', to: 'regular' }],
        },
        {
          entity: 'contractor',
          entityId: cp,
          action: 'update',
          changes: [{ field: 'head', from: 'А', to: 'Б' }],
        },
        { entity: 'contractor_page', entityId: cp, action: 'page_code' },
      ),
    );
    expect((await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps))).size).toBe(0);
    // Разовый с ответственным, смена ответственного («Передать контрагентов»), включённая страница.
    await inOrg(a, accUserId, (tx) =>
      writeHistory(
        tx,
        {
          entity: 'contractor',
          entityId: cp,
          action: 'create',
          changes: [
            { field: 'kind', to: 'oneoff' },
            { field: 'responsibleEmployeeId', to: accUserId },
          ],
        },
        { entity: 'contractor_page', entityId: cp, action: 'page_on' },
      ),
    );
    const acc = await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps));
    expect([...acc.keys()].sort()).toEqual(['cppage', 'oneoff', 'resp']);
    await asOwner(a, (tx) =>
      writeHistory(tx, {
        entity: 'contractor',
        entityId: cp,
        action: 'update',
        changes: [{ field: 'responsibleEmployeeId', from: accUserId, to: a.ownerUserId }],
      }),
    );
    expect([...(await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).keys()]).toEqual([
      'resp',
    ]);
    expect((await asOwner(b, (tx) => kbDoneFacts(tx, accUserId, steps))).size).toBe(0);
  });

  it('Н-105: факты «Сделать» денег и платы за обслуживание — поступление, на несколько отчётов, оплата, тариф', async () => {
    const op = '00000000-0000-4000-8000-0000000000d1';
    const cp = '00000000-0000-4000-8000-0000000000d2';
    const steps = ['tariff', 'in', 'split', 'pay', 'svc', 'feepay'].map((id) => ({
      id,
      rule: KB_STEP_RULES[id]!.done!,
    }));
    // Поступление на один отчёт, списание в бонус, правка суммы оплаты в бюджет без «payment» и
    // правка другого поля контрагента — только «Принять первые деньги».
    await inOrg(a, accUserId, (tx) =>
      writeHistory(
        tx,
        {
          entity: 'money_operation',
          entityId: op,
          action: 'create',
          changes: [
            { field: 'kind', to: 'in' },
            { field: 'allocations', to: [{ report: 'ЕН', amount: 100 }] },
          ],
        },
        {
          entity: 'money_operation',
          entityId: op,
          action: 'create',
          changes: [
            { field: 'kind', to: 'bonus' },
            { field: 'allocations', to: 'не список' },
          ],
        },
        {
          entity: 'report',
          entityId: op,
          action: 'update',
          changes: [{ field: 'paid', from: 0, to: 100 }],
        },
        {
          entity: 'contractor',
          entityId: cp,
          action: 'update',
          changes: [{ field: 'head', from: 'А', to: 'Б' }],
        },
      ),
    );
    expect([
      ...(await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps))).keys(),
    ]).toEqual(['in']);
    // Исправленное распределение на два отчёта, оплата в бюджет, новая ставка, услуга, оплата
    // за обслуживание.
    await inOrg(a, accUserId, (tx) =>
      writeHistory(
        tx,
        {
          entity: 'money_operation',
          entityId: op,
          action: 'update',
          changes: [
            {
              field: 'allocations',
              from: [{ report: 'ЕН', amount: 100 }],
              to: [
                { report: 'ЕН', amount: 60 },
                { report: 'Соцфонд', amount: 40 },
              ],
            },
          ],
        },
        {
          entity: 'report',
          entityId: op,
          action: 'update',
          changes: [
            { field: 'payment', to: { amount: 100, date: '2026-10-01', self: false, over: 0 } },
          ],
        },
        {
          entity: 'contractor',
          entityId: cp,
          action: 'update',
          changes: [{ field: 'tariffAdded', to: { amount: 500000, period: 'm', from: '2026-10' } }],
        },
        {
          entity: 'one_off_service',
          entityId: op,
          action: 'create',
          changes: [{ field: 'name', to: 'Аудит' }],
        },
        {
          entity: 'fee_payment',
          entityId: op,
          action: 'create',
          changes: [{ field: 'amount', to: 500000 }],
        },
      ),
    );
    const acc = await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps));
    expect([...acc.keys()].sort()).toEqual(['feepay', 'in', 'pay', 'split', 'svc', 'tariff']);
    // Чужие действия владельцу не засчитываются, другая организация их не видит.
    expect((await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).size).toBe(0);
    expect((await asOwner(b, (tx) => kbDoneFacts(tx, accUserId, steps))).size).toBe(0);
  });

  it('факты «Сделать» задач — из своей «Истории статусов»', async () => {
    const entityId = '00000000-0000-4000-8000-0000000000aa';
    const steps = ['tdone', 'tconf'].map((id) => ({ id, rule: KB_STEP_RULES[id]!.done! }));
    await inOrg(a, accUserId, (tx) =>
      writeStatusChange(
        tx,
        { scale: 'task', entityId, from: 'todo', to: 'in_progress' },
        { scale: 'task', entityId, from: 'in_progress', to: 'on_confirm' },
      ),
    );
    const acc = await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps));
    expect([...acc.keys()]).toEqual(['tdone']);
    // Смены статусов сотрудника владельцу не засчитываются; подтверждение — засчитывается ему.
    expect((await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).size).toBe(0);
    await asOwner(a, (tx) =>
      writeStatusChange(tx, { scale: 'task', entityId, from: 'on_confirm', to: 'confirmed' }),
    );
    const owner = await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps));
    expect([...owner.keys()]).toEqual(['tconf']);
    expect((await asOwner(b, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).size).toBe(0);
  });

  it('факты «Сделать» — из своей истории статусов: «Проверить месяц» показателей', async () => {
    const steps = [{ id: 'kchk', rule: KB_STEP_RULES.kchk!.done! }];
    const month = '00000000-0000-4000-8000-0000000000a1';
    // Другой статус той же шкалы не засчитывается, «Заполнено» → «Проверено» — да.
    await asOwner(a, (tx) =>
      writeStatusChange(tx, { scale: 'indicator', entityId: month, from: null, to: 'filled' }),
    );
    expect((await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).size).toBe(0);
    await asOwner(a, (tx) =>
      writeStatusChange(tx, { scale: 'indicator', entityId: month, from: 'filled', to: 'checked' }),
    );
    expect(
      (await asOwner(a, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).get('kchk'),
    ).toBeInstanceOf(Date);
    // Проверку владельца сотруднику не засчитывают, чужая организация её не видит.
    expect((await inOrg(a, accUserId, (tx) => kbDoneFacts(tx, accUserId, steps))).size).toBe(0);
    expect((await asOwner(b, (tx) => kbDoneFacts(tx, a.ownerUserId, steps))).size).toBe(0);
  });

  it('шаг Админки «Создать организацию и её владельца» — по организации, созданной самим администратором', async () => {
    const steps = [{ id: 'a-org', rule: KB_STEP_RULES['a-org']!.done! }];
    const asAdmin = () =>
      withUserContext(db.app.db, adminId, (tx) => kbDoneFacts(tx, adminId, steps));
    // «Альфу» и «Бету» создало наполнение, не администратор.
    expect((await asAdmin()).size).toBe(0);
    await createOrganization(db.app.db, {
      name: 'ОсОО «Гамма»',
      inn: '03811201810458',
      slug: 'gamma',
      owner: { fullName: 'Гапарова Гульнара', login: 'gaparova', passwordHash: '!' },
      createdBy: adminId,
    });
    expect((await asAdmin()).get('a-org')).toBeInstanceOf(Date);
    // Сотруднику организации представление Админки пусто.
    expect((await asOwner(a, (tx) => kbDoneFacts(tx, adminId, steps))).size).toBe(0);
  });

  it('«Подключили функцию» — дата последнего включения по истории учётной политики', async () => {
    const since = new Date(Date.now() - 60_000);
    const on = await asOwner(a, (tx) => kbFeatureOnDates(tx, since));
    expect(Object.keys(on)).toEqual(['fee']);
    expect(on.fee).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await asOwner(a, (tx) => kbFeatureOnDates(tx, new Date(Date.now() + 60_000)))).toEqual(
      {},
    );
    expect(await asOwner(b, (tx) => kbFeatureOnDates(tx, since))).toEqual({});
  });

  it('сотрудники организации с ролями', async () => {
    const members = await asOwner(a, (tx) => kbMembers(tx));
    expect(members.map((m) => [m.fullName, m.isOwner])).toEqual([
      ['Асанов Асан Асанович', true],
      ['Усенова Айгуль', false],
    ]);
    const one = await asOwner(a, (tx) => kbMembers(tx, [accEmployeeId]));
    expect(one).toEqual([expect.objectContaining({ userId: accUserId, active: true })]);
    expect(await asOwner(b, (tx) => kbMembers(tx, [accEmployeeId]))).toEqual([]);
  });
});
