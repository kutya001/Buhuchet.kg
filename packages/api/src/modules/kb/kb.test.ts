import { schema, withOrgContext, writeHistory, writeStatusChange } from '@buhuchet/db';
import { databaseAvailable, seedKbReference } from '@buhuchet/db/testing';
import {
  ApiError,
  EmployeeList,
  KbArticle,
  KbArticleList,
  KbArticleReadResult,
  KbKnownCount,
  KbKnownList,
  KbMarkResult,
  KbMemberProgress,
  KbShowContent,
  KbState,
  KbTeamList,
  ListValues,
  listQueryParams,
  type ListQuery,
} from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD, unzipTexts } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

describe.skipIf(!databaseAvailable())('«База знаний»: API', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let hr: string;
  let ownerB: string;
  let admin: string;

  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, cookie?: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  const ok = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return res.json();
  };
  const state = async (cookie: string) =>
    KbState.parse(await ok(await call('GET', '/api/kb/me', cookie)));
  const steps = (s: KbState) => s.lessons.flatMap((l) => l.steps);
  const step = (s: KbState, id: string) => steps(s).find((x) => x.id === id);
  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error.code;
  /** Запись истории от имени сотрудника — как после сохранения на экране. */
  const saved = (userId: string, entity: 'org_settings' | 'organization', field: string) =>
    withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId }, (tx) =>
      writeHistory(tx, {
        entity,
        entityId: f.a.orgId,
        action: 'update',
        changes: [{ field, from: null, to: 'x' }],
      }),
    );

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedKbReference(f.t.admin.db);
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    hr = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('программа из прав: владелец — модули организации, бухгалтер — без них; без входа — 401', async () => {
    const own = await state(owner);
    expect(own.admin).toBe(false);
    expect(own.lessons.map((l) => l.id)).toEqual([
      'org',
      'me',
      'dicts',
      'staff',
      'cps',
      'reports',
      'tasks',
      'files',
      // «Витрина данных» (общий план 20.11, этап 3, П3): 4 шага, «Выпустить API-токен» — не в демо.
      'dm',
      'home',
      'lists',
    ]);
    // «Сообщить об ошибке или опечатке» (пакет 28.11, этап 3, П19) — 48-й шаг; уроки прототипа v185
    // (календари, «Ждут моих действий», «По месяцам», «Подробнее о виде», повтор задачи) — ещё 7;
    // «Баланс контрагента и история в карточке» (Н-105 аудита 06.12, без функции и права) — 56-й;
    // уроки прототипа v217 без лишних функций (календарь, массовое изменение, места учёта, папки, дашборд и
    // ссылка на него) — ещё 6: обращениям, файлам от контрагентов и месяцу без обслуживания нужны функции;
    // «Включить подключение ИИ» (v221) — 63-й, «Подключить свой Claude» — пока ИИ выключен, скрыт;
    // «Сделать постоянного контрагента разовым…» (v222) — 64-й; версия 223: «Передать дела», заместитель,
    // пауза прошлым месяцем, «Действует с», перерегистрация — ещё 5.
    expect(own.progress).toMatchObject({ total: 69, done: 0, pct: 0, level: 0, next: 1, need: 18 });
    expect(own.lessons.find((l) => l.id === 'dm')!.steps.map((x) => x.id)).toEqual([
      'dmshow',
      'dmxl',
      'dmdash',
      'dmcat',
      'dmtok',
      'dmlnk',
    ]);
    expect(steps(own).map((s) => s.id)).toEqual(
      expect.arrayContaining(['pcal', 'cpbulk', 'places', 'fold']),
    );
    for (const id of ['appeals', 'feemon', 'fsent']) expect(step(own, id)).toBeUndefined();
    expect(step(own, 'dmxl')).toMatchObject({
      learn: true,
      screens: ['dm.out'],
      articleId: 'a_dm',
    });
    expect(own.progress.levels.map((l) => l.name)).toEqual([
      'Новичок',
      'Ученик',
      'Уверенный пользователь',
      'Профи',
      'Эксперт',
    ]);
    expect(own.nextStepId).toBe('profile');
    expect(step(own, 'roles')).toMatchObject({
      learn: true,
      screens: ['staff.roles'],
      articleId: 'a3',
    });
    expect(step(own, 'profile')).toMatchObject({
      star: true,
      learn: false,
      screens: [],
      done: null,
    });
    // «Можно включить» — выключенные функции с работающим уроком (правило стыков): «Проекты
    // контрагентов» (2.26), «Показатели контрагентов» (2.27) и «Страница контрагента по ссылке» — урок
    // «Контрагенты» (2.09); с шагами денег (Н-105 аудита 06.12) — «Плата за обслуживание», «Учёт оплаты
    // налогов», «Счета сотрудников» и «Финансовые операции»; прототип v217 — «Сайт организации».
    expect(own.offers.map((o) => o.feature)).toEqual([
      'fee',
      'taxpay',
      'accounts',
      'finops',
      'projects',
      'indicators',
      'cppage',
      'site',
      'mgmt',
    ]);
    // «Пройти урок» есть только у функции, чей урок уже в программе: «Напоминания в Telegram» — «Мой
    // профиль», «Задачи» — урок «Задачи» (задача 2.23), «Файлы в карточках» — урок «Файловый менеджер»
    // (задача 2.29), «Страница контрагента» — «Контрагенты», «Сайт организации» — «Моя организация», «Календарь отчётов» — урок «Отчеты для
    // сдачи» (задача 2.13).
    expect(own.featureLessons).toEqual({
      calendar: 'reports',
      tasks: 'tasks',
      telegram: 'me',
      files: 'files',
      cppage: 'cps',
      site: 'org',
    });

    const mine = await state(acc);
    // У сотрудника урок «Главная и аналитика» — первым (прототип `ckGroups`); «Аналитика выручки» — с
    // правом и функцией «Плата за обслуживание», их нет.
    expect(mine.lessons.map((l) => l.id)).toEqual([
      'home',
      'me',
      'dicts',
      'cps',
      'reports',
      'tasks',
      'files',
      'lists',
    ]);
    // Уроки v185 — по своим местам в группах; «Изменить или остановить повтор» — с правом «Ставить задачи».
    expect(steps(mine).map((s) => s.id)).toEqual([
      'today',
      'hcal',
      'hact',
      'tg',
      'theme',
      'pdicts',
      'pcal',
      'cp1',
      'oneoff',
      // «Постоянный ↔ разовый» (v222).
      'tokind',
      // «Действует с» (v223).
      'regplan',
      // «Баланс контрагента и история в карточке» (Н-105 аудита 06.12) — без функции и права.
      'balance',
      'places',
      'matrix',
      'rtabs',
      'rmon',
      'rcal',
      'submit',
      'bulk',
      'ver',
      'na',
      'scale',
      'rtype',
      'daymonth',
      'tcal',
      'tdone',
      'upload',
      'ffind',
      'fold',
      'search',
      'cols',
      'grp',
      'xls',
      'stats',
      'swipe',
      'rqbug',
    ]);
    expect((await call('GET', '/api/kb/me')).status).toBe(401);
  });

  it('«Выпустить API-токен» — не в демо-организации, остальные шаги «Витрины данных» остаются', async () => {
    const ids = async () => steps(await state(ownerB)).map((x) => x.id);
    expect(await ids()).toEqual(expect.arrayContaining(['dmshow', 'dmxl', 'dmcat', 'dmtok']));
    // Та же настройка — у «Уровней сотрудников»: шагов владельца в демо на один меньше.
    const params = new URLSearchParams(
      listQueryParams({ sort: undefined, page: 1, size: 25, filters: {} }),
    );
    const ownerTotal = async () =>
      KbTeamList.parse(await ok(await call('GET', `/api/kb/team?${params}`, ownerB))).items.find(
        (r) => r.fullName === 'Владелец owner-b',
      )?.total;
    const before = await ownerTotal();
    expect(before).toBeGreaterThan(0);
    const demo = (isDemo: boolean) =>
      f.t.admin.db
        .update(schema.organizations)
        .set({ isDemo })
        .where(eq(schema.organizations.id, f.b.orgId));
    await demo(true);
    try {
      const inDemo = await ids();
      expect(inDemo).not.toContain('dmtok');
      expect(inDemo).toEqual(expect.arrayContaining(['dmshow', 'dmxl', 'dmcat']));
      // «Сообщить об ошибке или опечатке» в демо остаётся, как в прототипе.
      expect(inDemo).toContain('rqbug');
      expect(await ownerTotal()).toBe(before! - 1);
    } finally {
      await demo(false);
    }
    expect(await ownerTotal()).toBe(before);
  });

  it('администратор платформы — своя программа: шаги сделанных модулей Админки', async () => {
    const s = await state(admin);
    expect(s).toMatchObject({ admin: true, offers: [], featureLessons: {} });
    expect(s.progress.levels).toHaveLength(5);
    // «Каталог видов отчётов», календарь, шаблоны и загрузка из Excel — с их вкладками.
    expect(steps(s).map((x) => [x.id, x.module, x.learn])).toEqual([
      ['a-dicts', 'pdicts', true],
      ['a-types', 'pdicts', true],
      ['a-xls', 'pdicts', false],
      ['a-cal', 'pdicts', true],
      ['a-tpl', 'pdicts', true],
      ['a-l10n', 'l10n', true],
      ['a-org', 'orgs', false],
      // Шаблоны «Витрины данных» (общий план 20.11, этап 3, П3).
      ['a-dm', 'dm', true],
      // Модуль «ИИ» (доработки 25.12.2026, П12).
      ['a-ai', 'ai', true],
    ]);
    expect(step(s, 'a-dicts')!.screens).toContain('pdicts.regimes');
    expect(step(s, 'a-cal')!.screens).toEqual(['pdicts.calendar']);
    // Статьи Админки — только о сделанных модулях («Справочники платформы» — с задачей 2.37, «Telegram»
    // — ещё нет).
    const arts = KbArticleList.parse(await ok(await call('GET', '/api/kb/articles', admin)));
    const ids = arts.items.map((a) => a.id);
    expect(ids).toEqual(
      expect.arrayContaining(['a19_1', 'a19_2', 'a19_3', 'a19_4', 'a19_6', 'a19_11']),
    );
    expect(ids).not.toContain('a19_5');

    // «Проверить справочники платформы» — 3 секунды на экране шага (docs/deviations.md п. Д-7).
    const looked = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/steps/a-dicts/look', admin)),
    );
    expect(step(looked.state, 'a-dicts')?.done?.how).toBe('visit');
    const l10n = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/steps/a-l10n/look', admin)),
    );
    expect(step(l10n.state, 'a-l10n')?.done?.how).toBe('visit');
    // Шаг «Сделать» просмотром не засчитывается.
    expect((await call('POST', '/api/kb/steps/a-org/look', admin)).status).toBe(400);
    // «Создать организацию и её владельца» — организацией, созданной им самим.
    const created = await call('POST', '/api/admin/organizations', admin, {
      name: 'ОсОО «Урок»',
      inn: '03811201810458',
      ownerFullName: 'Урокова Айпери',
      ownerLogin: 'urokova',
      temporaryPassword: 'Bh-7K4M-Q9TX',
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const synced = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/sync', admin, { reason: 'saved' })),
    );
    expect(synced.fresh).toEqual([
      { id: 'a-org', title: 'Создать организацию и её владельца', learn: false, how: 'action' },
    ]);
  });

  it('«Сделать» засчитывается по истории своих действий: недавнее — «действием», поздравление с уровнем', async () => {
    await saved(f.a.ownerUserId, 'org_settings', 'features');
    const first = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/sync', owner, { reason: 'saved' })),
    );
    expect(first.fresh).toEqual([
      { id: 'policy', title: expect.any(String), learn: false, how: 'action' },
    ]);
    // Первый уровень записывается без поздравления.
    expect(first.congrats).toBeNull();
    expect(first.state.progress.levels[0]!.reachedAt).not.toBeNull();
    expect(step(first.state, 'policy')?.done?.how).toBe('action');

    // Действие другого сотрудника не засчитывается.
    const other = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/sync', acc, { reason: 'saved' })),
    );
    expect(other.fresh).toEqual([]);

    // Шаг с событием в истории вызовом «первого использования» не засчитывается.
    const remindHit = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/hits/remind', owner)),
    );
    expect(remindHit.fresh).toEqual([]);
    // «Сохранить» без изменений («Настройки», «Профиль») — тоже действие, но только у своего шага.
    const savedAsIs = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/hits/settings', ownerB)),
    );
    expect(savedAsIs.fresh.map((x) => [x.id, x.how])).toEqual([['settings', 'action']]);
    const notMine = KbMarkResult.parse(await ok(await call('POST', '/api/kb/hits/profile', acc)));
    expect(notMine.fresh).toEqual([]);

    // Ещё 17 шагов — 18 из 69 (26 %): уровень «Ученик». «Календарь на «Главной»» (урок v185),
    // «Производственный календарь», «Папки…», места учёта и массовое изменение (уроки v217) —
    // «Перейти» и 3 секунды на «Сводке». «Добавить первого контрагента» (задача 2.09) —
    // по истории создания контрагента, «Закрепить ответственных» (задача 2.10) — ответственный в той же
    // записи, «Загрузка из Excel» (задача 2.16) — запись о загрузке, «Создать уточнённый отчёт»
    // (задача 2.14) — у прежней версии
    // `superseded` → true, «Отметить первый отчёт «Сдан»» — «Сдан» в «Истории статусов» (и прошлый
    // период, сразу отмеченный сданным при назначении: запись без прежнего статуса); подтверждение
    // при выключении его в учётной политике (смена системой) шаг «Подтвердить» не засчитывает.
    await saved(f.a.ownerUserId, 'organization', 'name');
    await withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId: f.a.ownerUserId }, (tx) =>
      writeHistory(
        tx,
        {
          entity: 'contractor',
          entityId: crypto.randomUUID(),
          action: 'create',
          changes: [{ field: 'responsibleEmployeeId', to: f.a.ownerUserId }],
        },
        {
          entity: 'contractor_import',
          entityId: crypto.randomUUID(),
          action: 'import',
          changes: [{ field: 'created', to: 0 }],
        },
        {
          entity: 'report',
          entityId: crypto.randomUUID(),
          action: 'update',
          changes: [{ field: 'superseded', from: false, to: true }],
        },
      ).then(() =>
        writeStatusChange(
          tx,
          { scale: 'report', entityId: crypto.randomUUID(), from: null, to: 'submitted' },
          {
            scale: 'report',
            entityId: crypto.randomUUID(),
            from: 'submitted',
            to: 'confirmed',
            cause: 'policy',
          },
        ),
      ),
    );
    await saved(f.a.ownerUserId, 'org_settings', 'remindDays');
    await saved(f.a.ownerUserId, 'org_settings', 'timezone');
    const cal = KbMarkResult.parse(await ok(await call('POST', '/api/kb/steps/hcal/look', owner)));
    expect(cal.fresh.map((x) => [x.id, x.how])).toEqual([['hcal', 'visit']]);
    for (const id of ['pcal', 'fold', 'places', 'cpbulk']) {
      const look = KbMarkResult.parse(
        await ok(await call('POST', `/api/kb/steps/${id}/look`, owner)),
      );
      expect(look.fresh.map((x) => [x.id, x.how])).toEqual([[id, 'visit']]);
    }
    const hit = KbMarkResult.parse(await ok(await call('POST', '/api/kb/hits/search', owner)));
    expect(hit.fresh.map((x) => [x.id, x.how])).toEqual([['search', 'use']]);
    const cols = KbMarkResult.parse(await ok(await call('POST', '/api/kb/hits/cols', owner)));
    expect(cols.fresh.map((x) => [x.id, x.how])).toEqual([['cols', 'use']]);
    // «Показать отчёт во вкладке «Вывод»» — нажатием «Показать» (прототип `ckHit('dm.run')`),
    // «Выпустить API-токен» — записью истории выпуска токена (прототип `KB_EV['dm.tok']`).
    const run = KbMarkResult.parse(await ok(await call('POST', '/api/kb/hits/dm.run', owner)));
    expect(run.fresh.map((x) => [x.id, x.how])).toEqual([['dmshow', 'use']]);
    await withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId: f.a.ownerUserId }, (tx) =>
      writeHistory(tx, { entity: 'dm_token', entityId: crypto.randomUUID(), action: 'create' }),
    );
    const second = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/sync', owner, { reason: 'saved' })),
    );
    expect(second.fresh.map((x) => x.id).sort()).toEqual([
      'cp1',
      'dmtok',
      'import',
      'profile',
      'remind',
      'resp',
      'settings',
      'submit',
      'ver',
    ]);
    expect(second.congrats).toBe('Ученик');
    expect(second.state.progress).toMatchObject({ done: 18, pct: 26, level: 1 });
    // Повтор ничего не меняет.
    const again = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/sync', owner, { reason: 'open' })),
    );
    expect(again).toMatchObject({ fresh: [], congrats: null });
    expect((await call('POST', '/api/kb/sync', owner, { reason: 'x' })).status).toBe(400);
  });

  it('«Посмотреть» после «Перейти»: только шаг программы с экраном', async () => {
    const look = KbMarkResult.parse(await ok(await call('POST', '/api/kb/steps/pdicts/look', acc)));
    expect(look.fresh).toEqual([
      { id: 'pdicts', title: expect.any(String), learn: true, how: 'visit' },
    ]);
    const twice = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/steps/pdicts/look', acc)),
    );
    expect(twice.fresh).toEqual([]);
    const notLearn = await call('POST', '/api/kb/steps/tg/look', acc);
    expect(notLearn.status).toBe(400);
    expect(await errorOf(await call('POST', '/api/kb/steps/roles/look', acc))).toBe('not_found');
    expect((await call('POST', '/api/kb/steps/nope/look', acc)).status).toBe(404);
    expect((await call('POST', '/api/kb/steps/BAD!/look', acc)).status).toBe(400);
    // Первое использование засчитывает «Посмотреть» только в разделе «Работа со списками».
    const card = KbMarkResult.parse(await ok(await call('POST', '/api/kb/hits/empcard', owner)));
    expect(card.fresh).toEqual([]);
  });

  it('«Аналитика выручки» — с функцией и правом «Плата за обслуживание» (урок «Главная и аналитика»)', async () => {
    const where = eq(schema.orgSettings.orgId, f.a.orgId);
    const [row] = await f.t.admin.db
      .select({ features: schema.orgSettings.features })
      .from(schema.orgSettings)
      .where(where);
    const homeSteps = (s: KbState) =>
      s.lessons.find((l) => l.id === 'home')?.steps.map((x) => [x.id, x.module, x.learn]);
    // «Календарь на «Главной»» и «Ждут моих действий» (уроки v185) — у всех, кому видна «Главная».
    const look = [
      ['today', 'home', true],
      ['hcal', 'home', true],
      ['hact', 'home', true],
    ];
    expect(homeSteps(await state(owner))).toEqual(look);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { ...row!.features, fee: true } })
      .where(where);
    try {
      expect(homeSteps(await state(owner))).toEqual([...look, ['anl', 'home', true]]);
      // У «Бухгалтера» права «Видеть плату за обслуживание» нет — шага нет.
      expect(homeSteps(await state(acc))).toEqual(look);
    } finally {
      await f.t.admin.db.update(schema.orgSettings).set({ features: row!.features }).where(where);
    }
  });

  it('«Пропустить» и «Вернуть»: следующий шаг идёт мимо пропущенного; выполненный не пропускается', async () => {
    // Первым у сотрудника идёт «Сводка на сегодня» (урок «Главная и аналитика»), за ней — «Календарь
    // на «Главной»» и «Ждут моих действий» (уроки v185).
    const first = KbState.parse(await ok(await call('POST', '/api/kb/steps/today/skip', acc)));
    expect(first.nextStepId).toBe('hcal');
    const skipped = KbState.parse(await ok(await call('POST', '/api/kb/steps/hcal/skip', acc)));
    expect(step(skipped, 'hcal')?.skipped).toBe(true);
    expect(skipped.nextStepId).toBe('hact');
    const done = KbState.parse(await ok(await call('POST', '/api/kb/steps/pdicts/skip', acc)));
    expect(step(done, 'pdicts')).toMatchObject({ skipped: false, done: { how: 'visit' } });
    const back = KbState.parse(await ok(await call('DELETE', '/api/kb/steps/hcal/skip', acc)));
    expect(step(back, 'hcal')?.skipped).toBe(false);
    expect(back.nextStepId).toBe('hcal');
    await ok(await call('DELETE', '/api/kb/steps/today/skip', acc));
    expect((await call('POST', '/api/kb/steps/roles/skip', acc)).status).toBe(404);
  });

  it('статьи: только видные пользователю; блоки без разметки; прочтение засчитывает шаг статьи', async () => {
    const own = KbArticleList.parse(await ok(await call('GET', '/api/kb/articles', owner)));
    const ids = own.items.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(['a3', 'a15']));
    const mine = KbArticleList.parse(await ok(await call('GET', '/api/kb/articles', acc)));
    // «Сотрудников» нет в меню бухгалтера — статьи о них нет.
    expect(mine.items.find((a) => a.module === 'staff')).toBeUndefined();
    expect((await call('GET', '/api/kb/articles/a15', acc)).status).toBe(404);

    const article = KbArticle.parse(await ok(await call('GET', '/api/kb/articles/a15', owner)));
    expect(article.blocks.length).toBeGreaterThan(0);
    expect(JSON.stringify(article.blocks)).not.toMatch(/<[a-z]/);
    for (const b of article.blocks.filter((x) => x.type === 'screen')) {
      expect(article.screens[b.module]).toBeDefined();
    }

    const read = KbArticleReadResult.parse(
      await ok(await call('POST', '/api/kb/articles/a3/read', owner, { stepId: 'roles' })),
    );
    expect(read.first).toBe(true);
    expect(read.fresh.map((x) => [x.id, x.how])).toEqual([['roles', 'art']]);
    expect(read.state.articles.read).toBe(1);
    const reread = KbArticleReadResult.parse(
      await ok(await call('POST', '/api/kb/articles/a3/read', owner, {})),
    );
    expect(reread).toMatchObject({ first: false, fresh: [] });
    // Чужая статья шага не засчитывает шаг.
    const wrong = KbArticleReadResult.parse(
      await ok(await call('POST', '/api/kb/articles/a15/read', owner, { stepId: 'pdicts' })),
    );
    // Шаги самой прочитанной статьи (версия 223) засчитаны, чужой — нет.
    expect(wrong.fresh.map((x) => x.id)).toEqual(['handover', 'deputy']);
    expect((await call('POST', '/api/kb/articles/zz/read', owner, {})).status).toBe(404);
  });

  it('«Уровни сотрудников»: право «Видеть уровни сотрудников», только своя организация', async () => {
    const list = async (cookie: string, query: Partial<ListQuery> = {}) => {
      const params = new URLSearchParams(
        listQueryParams({ sort: undefined, page: 1, size: 25, filters: {}, ...query }),
      );
      return call('GET', `/api/kb/team?${params}`, cookie);
    };
    const team = KbTeamList.parse(await ok(await list(owner)));
    expect(team.total).toBe(5);
    // По умолчанию — от высшего уровня: у владельца «Ученик».
    expect(team.items[0]).toMatchObject({
      fullName: 'Владелец owner-a',
      level: 1,
      levelName: 'Ученик',
      of: 5,
      done: 21,
      total: 69,
      levelAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    const accRow = team.items.find((r) => r.fullName === 'Сотрудник acc-a');
    // У бухгалтера из уроков v185 нет «Изменить или остановить повтор» (право «Ставить задачи»).
    expect(accRow).toMatchObject({ level: 0, done: 1, total: 36, pct: 2 });
    const values = ListValues.parse(
      await ok(await call('GET', '/api/kb/team/values?col=level', owner)),
    );
    expect(values.items.map((v) => v.value).sort()).toEqual(['Новичок', 'Ученик']);
    const file = await call('GET', '/api/kb/team/export?cols=fullName,level', owner);
    expect(file.status).toBe(200);
    expect(Object.values(unzipTexts(new Uint8Array(await file.arrayBuffer()))).join('')).toContain(
      'Ученик',
    );

    expect((await list(acc)).status).toBe(403);
    expect((await list(admin)).status).toBe(403);
    const other = KbTeamList.parse(await ok(await list(ownerB)));
    expect(other.items.map((r) => r.fullName).sort()).toEqual([
      'Владелец owner-b',
      'Сотрудник acc-b',
    ]);
    expect((await list(owner, { sort: { key: 'secret', dir: 'asc' } })).status).toBe(400);
  });

  it('уровень сотрудника: свой — всегда, чужой — с правом; другая организация — 404', async () => {
    const id = f.people['acc-a']!.employeeId;
    const self = KbMemberProgress.parse(
      await ok(await call('GET', `/api/kb/employees/${id}`, acc)),
    );
    expect(self).toMatchObject({ employeeId: id, progress: { done: 1, total: 36 } });
    expect(self.progress.groups.map((g) => g.id)).toEqual([
      'home',
      'me',
      'dicts',
      'cps',
      'reports',
      'tasks',
      'files',
      'lists',
    ]);
    expect((await call('GET', `/api/kb/employees/${id}`, owner)).status).toBe(200);
    expect((await call('GET', `/api/kb/employees/${id}`, hr)).status).toBe(403);
    expect((await call('GET', `/api/kb/employees/${id}`, ownerB)).status).toBe(404);
  });

  it('столбец «Уровень знаний» в «Сотрудниках» — только с правом «Видеть уровни сотрудников»', async () => {
    const staff = async (cookie: string, qs = 'size=25') => {
      const res = await call('GET', `/api/staff?${qs}`, cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return EmployeeList.parse(await res.json());
    };
    const own = await staff(owner);
    expect(own.items.find((e) => e.login === 'owner-a')?.kb).toEqual({
      level: 1,
      name: 'Ученик',
      // 21 из 69 шагов.
      pct: 30,
      of: 5,
    });
    const sorted = await staff(
      owner,
      new URLSearchParams(
        listQueryParams({ sort: { key: 'kb', dir: 'desc' }, page: 1, size: 25, filters: {} }),
      ).toString(),
    );
    expect(sorted.items[0]?.login).toBe('owner-a');
    expect((await staff(hr)).items.every((e) => e.kb === null)).toBe(true);
    const denied = await call(
      'GET',
      `/api/staff?${new URLSearchParams(listQueryParams({ sort: { key: 'kb', dir: 'desc' }, page: 1, size: 25, filters: {} }))}`,
      hr,
    );
    expect(denied.status).toBe(400);
  });

  it('прогресс у каждого свой: другая организация не видит отметок', async () => {
    // У владельца Б — только своя отметка «Настроек» (сохранение без изменений выше).
    const b = await state(ownerB);
    expect(b.progress.done).toBe(1);
    expect(
      steps(b)
        .filter((s) => s.done)
        .map((s) => s.id),
    ).toEqual(['settings']);
  });
  it('«Показать как»: сценарии и тексты облачков — любому вошедшему; без входа — 401', async () => {
    const content = KbShowContent.parse(await ok(await call('GET', '/api/kb/shows', acc)));
    expect(content.shows.find((x) => x.step === 'profile')?.items[0]).toMatchObject({
      t: 'Кнопка «Изменить»',
    });
    expect(content.ui.ui?.skipped).toBe('Пропущено знакомых элементов: {n}');
    KbShowContent.parse(await ok(await call('GET', '/api/kb/shows', admin)));
    expect((await call('GET', '/api/kb/shows')).status).toBe(401);
  });

  it('знакомые элементы: свои у каждого, общие для ПК и телефона; «Показывать всё заново»', async () => {
    const known = async (cookie: string) =>
      KbKnownList.parse(await ok(await call('GET', '/api/kb/known', cookie)));
    const add = (cookie: string, keys: unknown) => call('POST', '/api/kb/known', cookie, { keys });
    expect(KbKnownCount.parse(await ok(await add(acc, ['g:max', 's:org.main|ИНН'])))).toEqual({
      count: 2,
    });
    expect(KbKnownCount.parse(await ok(await add(acc, ['g:max'])))).toEqual({ count: 2 });
    expect((await known(acc)).keys.sort()).toEqual(['g:max', 's:org.main|ИНН']);
    expect((await known(acc)).limit).toBeGreaterThan(100);
    // Список у каждого свой: владелец своей и чужой организации его не видит.
    expect((await known(owner)).keys).toEqual([]);
    expect((await known(ownerB)).keys).toEqual([]);
    // Неверные ключи и пустой список — 400.
    for (const keys of [[], ['x:bad'], ['g:'], [`g:${'я'.repeat(400)}`], 'g:max']) {
      const res = await add(acc, keys);
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe('validation_failed');
    }
    expect(
      (
        await add(
          acc,
          Array.from({ length: 101 }, (_, i) => `g:k${i}`),
        )
      ).status,
    ).toBe(400);
    // Администратор платформы — свой список без организации.
    expect(KbKnownCount.parse(await ok(await add(admin, ['g:search'])))).toEqual({ count: 1 });
    expect(KbKnownCount.parse(await ok(await call('DELETE', '/api/kb/known', acc)))).toEqual({
      count: 0,
      removed: 2,
    });
    expect((await known(acc)).keys).toEqual([]);
    expect((await known(admin)).keys).toEqual(['g:search']);
    expect((await call('GET', '/api/kb/known')).status).toBe(401);
    expect((await call('DELETE', '/api/kb/known')).status).toBe(401);
  });

  it('«Показать как» до «Готово» засчитывает шаг «Посмотреть» показом; «Сделать» — нет', async () => {
    const r = KbMarkResult.parse(await ok(await call('POST', '/api/kb/steps/theme/show', acc)));
    expect(r.fresh).toEqual([{ id: 'theme', title: expect.any(String), learn: true, how: 'show' }]);
    expect(step(r.state, 'theme')?.done?.how).toBe('show');
    // Повторно — уже засчитан.
    expect(
      KbMarkResult.parse(await ok(await call('POST', '/api/kb/steps/theme/show', acc))).fresh,
    ).toEqual([]);
    const doStep = await call('POST', '/api/kb/steps/tdone/show', acc);
    expect(doStep.status).toBe(400);
    expect(await errorOf(doStep)).toBe('validation_failed');
    // Шага нет в программе бухгалтера (роли — только с правом) — 404; чужой код — 400.
    expect((await call('POST', '/api/kb/steps/roles/show', acc)).status).toBe(404);
    expect((await call('POST', '/api/kb/steps/Bad!/show', acc)).status).toBe(400);
    expect((await call('POST', '/api/kb/steps/theme/show')).status).toBe(401);
  });

  it('«Обзор экрана» до «Готово» засчитывает только шаги «Посмотреть» этого экрана', async () => {
    // У кадровика шаг «Посмотреть роли и права» ещё не засчитан.
    const before = await state(hr);
    expect(step(before, 'roles')?.done).toBeNull();
    const screen = (body: unknown) => call('POST', '/api/kb/screens/show', hr, body);
    const r = KbMarkResult.parse(await ok(await screen({ screen: 'staff.roles' })));
    expect(r.fresh.map((x) => [x.id, x.how])).toEqual([['roles', 'show']]);
    // «Сделать» того же экрана осмотр не засчитывает, «Посмотреть» (версия 223) — да.
    const none = KbMarkResult.parse(await ok(await screen({ screen: 'staff.list' })));
    expect(none.fresh.map((x) => x.id)).toEqual(['handover', 'deputy']);
    expect(step(none.state, 'emps')?.done).toBeNull();
    for (const body of [{ screen: 'Staff' }, { screen: 'a.b.c' }, {}]) {
      expect((await screen(body)).status).toBe(400);
    }
    // Чужая организация отметки не видит.
    expect(step(await state(ownerB), 'roles')?.done).toBeNull();
  });

  it('(прототип v74) «Отметить выполненным»: шаг засчитан вручную, процент и уровень растут; «Отменить» и «Снять отметку» уровень не понижают', async () => {
    const accB = await signIn(f.app, 'acc-b', TEST_PASSWORD);
    const hand = async (id: string, cookie = accB) =>
      KbMarkResult.parse(await ok(await call('POST', `/api/kb/steps/${id}/hand`, cookie)));
    const unhand = async (id: string, query = '') =>
      KbState.parse(await ok(await call('DELETE', `/api/kb/steps/${id}/hand${query}`, accB)));
    const start = await state(accB);
    expect(start.progress).toMatchObject({ done: 0, level: 0 });
    const ids = steps(start)
      .map((s) => s.id)
      .filter((id) => id !== 'pdicts' && id !== 'cols');
    const need = Math.ceil(start.progress.total / 4);

    // Пропущенный шаг тоже отмечается; «Отменить» возвращает его в пропущенные.
    await ok(await call('POST', `/api/kb/steps/${ids[0]}/skip`, accB));
    const first = await hand(ids[0]!);
    expect(first.fresh).toEqual([
      { id: ids[0], title: expect.any(String), learn: expect.any(Boolean), how: 'hand' },
    ]);
    expect(step(first.state, ids[0]!)).toMatchObject({ skipped: false, done: { how: 'hand' } });
    const undone = await unhand(ids[0]!, '?skipped=true');
    expect(step(undone, ids[0]!)).toMatchObject({ skipped: true, done: null });
    expect(undone.progress.done).toBe(0);

    // Четверть шагов — уровень «Ученик» с поздравлением, как у выполненных.
    let last = first;
    for (const id of ids.slice(0, need)) {
      expect(last.congrats).toBeNull();
      last = await hand(id);
    }
    expect(last.congrats).toBe('Ученик');
    expect(last.state.progress).toMatchObject({ done: need, level: 1 });
    expect((await hand(ids[0]!)).fresh).toEqual([]);

    // «Снять отметку»: шаг снова не выполнен, процент ниже порога, уровень остаётся.
    const off = await unhand(ids[need - 1]!);
    expect(step(off, ids[need - 1]!)?.done).toBeNull();
    expect(off.progress.done).toBe(need - 1);
    expect(off.progress.pct).toBeLessThan(25);
    expect(off.progress.level).toBe(1);

    // Отмеченный вручную шаг, потом выполненный (3 секунды на экране), меняет способ без отклика;
    // снять отметку у него уже нельзя.
    await hand('pdicts');
    const look = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/steps/pdicts/look', accB)),
    );
    expect(look.fresh).toEqual([]);
    expect(step(look.state, 'pdicts')?.done?.how).toBe('visit');
    expect(step(await unhand('pdicts'), 'pdicts')?.done?.how).toBe('visit');

    // И первое использование: «Столбцы» после ручной отметки — «первым использованием».
    expect(step(start, 'cols')).toBeDefined();
    await hand('cols');
    const used = KbMarkResult.parse(await ok(await call('POST', '/api/kb/hits/cols', accB)));
    expect(used.fresh).toEqual([]);
    expect(step(used.state, 'cols')?.done?.how).toBe('use');

    // Сверка с историей тоже меняет способ: «Учётная политика» владельца Б.
    await hand('policy', ownerB);
    await withOrgContext(f.t.app.db, { orgId: f.b.orgId, userId: f.b.ownerUserId }, (tx) =>
      writeHistory(tx, {
        entity: 'org_settings',
        entityId: f.b.orgId,
        action: 'update',
        changes: [{ field: 'features', from: null, to: 'x' }],
      }),
    );
    const sync = KbMarkResult.parse(
      await ok(await call('POST', '/api/kb/sync', ownerB, { reason: 'saved' })),
    );
    expect(sync.fresh).toEqual([]);
    expect(step(sync.state, 'policy')?.done?.how).toBe('action');

    // «Уровни сотрудников»: сколько шагов отмечено вручную.
    const params = new URLSearchParams(
      listQueryParams({ sort: undefined, page: 1, size: 25, filters: {} }),
    );
    const team = KbTeamList.parse(await ok(await call('GET', `/api/kb/team?${params}`, ownerB)));
    expect(team.items.find((r) => r.fullName === 'Сотрудник acc-b')).toMatchObject({
      done: need + 1,
      hand: need - 1,
    });
    expect(team.items.find((r) => r.fullName === 'Владелец owner-b')?.hand).toBe(0);

    // Только шаг своей программы; без входа — 401.
    expect((await call('POST', '/api/kb/steps/roles/hand', accB)).status).toBe(404);
    expect((await call('DELETE', '/api/kb/steps/roles/hand', accB)).status).toBe(404);
    expect((await call('POST', '/api/kb/steps/Bad!/hand', accB)).status).toBe(400);
    expect((await call('DELETE', `/api/kb/steps/${ids[1]}/hand?skipped=x`, accB)).status).toBe(400);
    expect((await call('POST', `/api/kb/steps/${ids[1]}/hand`)).status).toBe(401);
    // Чужая организация отметок не видит.
    expect(steps(await state(acc)).find((s) => s.done?.how === 'hand')).toBeUndefined();
  });
});
