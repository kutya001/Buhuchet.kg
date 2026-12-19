import { createDb, schema, type Db, type DbHandle } from '@buhuchet/db';
import { createTestDatabase, databaseAvailable, type TestDatabase } from '@buhuchet/db/testing';
import { UI_TEXTS } from '@buhuchet/domain';
import { ApiError, UiDictionary } from '@buhuchet/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { createTestDeps } from '../../testing';
import { serverTexts, textsCheckSilent } from './texts';
import { renewableTexts, type RenewableTexts } from './texts-connection';

const { uiTexts } = schema;

async function dictionary(res: Response) {
  expect(res.status, await res.clone().text()).toBe(200);
  return UiDictionary.parse(await res.json());
}

/** База, которая падает на запросе: цепочка drizzle строится, а ожидание ответа — ошибка. */
function failingDb(): Db {
  const chain: object = new Proxy(() => chain, {
    get: (_target, prop) =>
      prop === 'then'
        ? (_resolve: unknown, reject: (err: Error) => void) => reject(new Error('база недоступна'))
        : chain,
    apply: () => chain,
  });
  return chain as Db;
}

/**
 * База без строк, которая считает запросы; ответ приходит не сразу — запросы успевают совпасть.
 * Транзакция — та же база: сверка идёт короткой транзакцией с пределами (первый запрос — пределы).
 */
function countingDb(): { db: Db; queries: () => number } {
  let count = 0;
  const chain: object = new Proxy(() => chain, {
    get: (_target, prop) => {
      if (prop === 'transaction') return (work: (tx: unknown) => unknown) => work(chain);
      if (prop !== 'then') return chain;
      return (resolve: (rows: unknown[]) => void) => {
        count += 1;
        setTimeout(() => resolve([]), 5);
      };
    },
    apply: () => chain,
  });
  return { db: chain as Db, queries: () => count };
}

/** База, которая не отвечает никогда (запрос, оборванный вместе с базой, п. О-82). */
function silentDb(): Db {
  const never: object = new Proxy(() => never, {
    get: (_target, prop) => (prop === 'then' ? () => {} : never),
    apply: () => never,
  });
  return never as Db;
}

/** Соединение словаря, как у сайта (`renewableTexts`), на поддельных базах: первая — `first`. */
function fakeConnection(first: Db, next: () => Db) {
  let current = first;
  const renewedFrom: Db[] = [];
  const connection: RenewableTexts = {
    get db() {
      return current;
    },
    renew(failed) {
      if (failed !== current) return current;
      renewedFrom.push(failed);
      current = next();
      return current;
    },
    close: async () => {},
  };
  return { connection, renewed: () => renewedFrom.length };
}

describe('словарь текстов: сверка с базой', () => {
  it('одновременные запросы ждут одну общую сверку, а не каждый свою', async () => {
    const { db, queries } = countingDb();
    const deps = createTestDeps({ db });
    const texts = await Promise.all([serverTexts(deps), serverTexts(deps), serverTexts(deps)]);
    // Пределы, отметка текстов, отметка цветов, тексты и цвета — один раз на троих.
    expect(queries()).toBe(5);
    for (const t of texts) expect(t('health.title')).toBe(UI_TEXTS['health.title'].ru);
    // Следующая сверка — пределы и отметки: словарь не изменился.
    await serverTexts(deps);
    expect(queries()).toBe(8);
  });

  it('сверка идёт по своему соединению словаря, пул методов не занят', async () => {
    const pool = countingDb();
    const own = countingDb();
    const text = await serverTexts(createTestDeps({ db: pool.db, textsDb: own.db }));
    expect(text('health.title')).toBe(UI_TEXTS['health.title'].ru);
    expect(pool.queries()).toBe(0);
    expect(own.queries()).toBe(5);
  });

  it('сверка упала — ошибку получают все, кто её ждал, а следующая идёт заново', async () => {
    const { db, queries } = countingDb();
    let broken = true;
    const flaky = new Proxy(db, {
      get: (target, prop, receiver) => {
        if (broken) throw new Error('база недоступна');
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const deps = createTestDeps({ db: flaky });
    const failed = await Promise.allSettled([serverTexts(deps), serverTexts(deps)]);
    expect(failed.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    broken = false;
    expect((await serverTexts(deps))('health.title')).toBe(UI_TEXTS['health.title'].ru);
    expect(queries()).toBe(5);
  });
});

describe('словарь текстов: база не отвечает на сверку', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ошибка сверки — отдаётся словарь из памяти, новая попытка — после паузы', async () => {
    vi.useFakeTimers();
    const { db, queries } = countingDb();
    let broken = false;
    const flaky = new Proxy(db, {
      get: (target, prop, receiver) => {
        if (broken) throw new Error('база недоступна');
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const deps = createTestDeps({ db: flaky });
    const first = serverTexts(deps);
    await vi.advanceTimersByTimeAsync(50);
    expect((await first)('health.title')).toBe(UI_TEXTS['health.title'].ru);
    expect(queries()).toBe(5);

    broken = true;
    expect((await serverTexts(deps))('health.title')).toBe(UI_TEXTS['health.title'].ru);
    // Пока пауза — к базе не ходит совсем, даже когда она уже ожила.
    broken = false;
    await serverTexts(deps);
    expect(queries()).toBe(5);
    await vi.advanceTimersByTimeAsync(15_000);
    const again = serverTexts(deps);
    await vi.advanceTimersByTimeAsync(50);
    await again;
    expect(queries()).toBe(8);
  });

  it('база молчит дольше предела — словарь из памяти, запросы не ждут её', async () => {
    vi.useFakeTimers();
    const { db } = countingDb();
    let hung = false;
    const never: object = new Proxy(() => never, {
      get: (_target, prop) => (prop === 'then' ? () => {} : never),
      apply: () => never,
    });
    const slow = new Proxy(db, {
      get: (target, prop, receiver) =>
        hung ? (never as Db)[prop as keyof Db] : (Reflect.get(target, prop, receiver) as unknown),
    });
    const deps = createTestDeps({ db: slow });
    const first = serverTexts(deps);
    await vi.advanceTimersByTimeAsync(50);
    await first;

    hung = true;
    let answered = false;
    const waiting = Promise.all([serverTexts(deps), serverTexts(deps)]).then((texts) => {
      answered = true;
      return texts;
    });
    await vi.advanceTimersByTimeAsync(4000);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    const texts = await waiting;
    expect(texts.map((t) => t('health.title'))).toEqual([
      UI_TEXTS['health.title'].ru,
      UI_TEXTS['health.title'].ru,
    ]);
  });

  it('база не ответила — соединение словаря открывается заново один раз, копии зависимостей идут по новому', async () => {
    vi.useFakeTimers();
    const pool = countingDb();
    const fresh = countingDb();
    let opened = 0;
    const { connection, renewed } = fakeConnection(silentDb(), () => {
      opened += 1;
      return fresh.db;
    });
    const deps = createTestDeps({ db: pool.db, textsConnection: connection });
    // Копия зависимостей — как у задачи `tasks.series-notify` (`jobDeps`): свой словарь, общее соединение.
    const copy = { ...deps };
    const failed = Promise.all(
      [serverTexts(deps), serverTexts(deps), serverTexts(copy)].map((p) =>
        p.then(
          () => 'ответил',
          (err: Error) => err.message,
        ),
      ),
    );
    await vi.advanceTimersByTimeAsync(5100);
    expect(await failed).toEqual(Array(3).fill('словарь текстов: база не ответила за 5000 мс'));
    // Сверки двух словарей упали на одном соединении — открыто заново одно, а не два.
    expect(renewed()).toBe(1);
    expect(opened).toBe(1);

    const next = Promise.all([serverTexts(deps), serverTexts(copy)]);
    await vi.advanceTimersByTimeAsync(50);
    for (const t of await next) expect(t('health.title')).toBe(UI_TEXTS['health.title'].ru);
    expect(fresh.queries()).toBe(10);
    expect(pool.queries()).toBe(0);
    expect(opened).toBe(1);
  });

  it('словарь в памяти и база не ответила — словарь из памяти, после паузы сверка по новому соединению', async () => {
    vi.useFakeTimers();
    const first = countingDb();
    let hung = false;
    const flaky = new Proxy(first.db, {
      get: (target, prop, receiver) =>
        hung ? silentDb()[prop as keyof Db] : (Reflect.get(target, prop, receiver) as unknown),
    });
    const fresh = countingDb();
    const { connection, renewed } = fakeConnection(flaky, () => fresh.db);
    const deps = createTestDeps({ db: countingDb().db, textsConnection: connection });
    const warm = serverTexts(deps);
    await vi.advanceTimersByTimeAsync(50);
    await warm;

    hung = true;
    const waiting = serverTexts(deps);
    await vi.advanceTimersByTimeAsync(5100);
    expect((await waiting)('health.title')).toBe(UI_TEXTS['health.title'].ru);
    expect(renewed()).toBe(1);
    // Пауза: к базе не ходит; после неё — по новому соединению.
    expect(fresh.queries()).toBe(0);
    await vi.advanceTimersByTimeAsync(15_000);
    const again = serverTexts(deps);
    await vi.advanceTimersByTimeAsync(50);
    await again;
    expect(fresh.queries()).toBe(3);
    expect(renewed()).toBe(1);
  });

  /** Ошибка, как у postgres.js под drizzle: исходная — в `cause`. */
  const failedQuery = (cause: object) =>
    Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('сбой'), cause) });

  // Последнее значение — «база не ответила» для запуска задач (доработки 19.12.2026, П3): простая сверка
  // отметки не уложилась в предел или соединение оборвалось; ошибка в коде — нет.
  it.each([
    [
      'база прислала ошибку (предел запроса)',
      failedQuery({ severity: 'ERROR', code: '57014' }),
      0,
      true,
    ],
    ['ошибка в коде, не от базы', new TypeError('сбой разбора'), 0, false],
    ['соединение оборвалось', failedQuery({ code: 'CONNECTION_CLOSED' }), 1, true],
    ['ошибка сети', failedQuery({ code: 'ECONNRESET' }), 1, true],
    ['база закрыла соединение', failedQuery({ severity: 'FATAL', code: '08006' }), 1, true],
  ])('%s — соединение открывается заново: %i раз', async (_name, err, times, silent) => {
    const chain: object = new Proxy(() => chain, {
      get: (_target, prop) => {
        if (prop === 'transaction') return (work: (tx: unknown) => unknown) => work(chain);
        return prop === 'then'
          ? (_resolve: unknown, reject: (e: unknown) => void) => reject(err)
          : chain;
      },
      apply: () => chain,
    });
    const { connection, renewed } = fakeConnection(chain as Db, () => countingDb().db);
    const deps = createTestDeps({ db: countingDb().db, textsConnection: connection });
    await expect(serverTexts(deps)).rejects.toBe(err);
    expect(renewed()).toBe(times);
    expect(textsCheckSilent(new Error('организаций с ошибкой: 1', { cause: err }))).toBe(silent);
  });
});

describe('соединение словаря: открыть заново', () => {
  /** Соединение-подделка: считает закрытия и с каким пределом закрыто. */
  function handle(name: string, ended: string[]): DbHandle {
    return {
      db: { name } as unknown as Db,
      sql: {
        end: async ({ timeout }: { timeout?: number } = {}) => {
          ended.push(`${name}:${timeout}`);
        },
      } as unknown as DbHandle['sql'],
      close: async () => {
        ended.push(`${name}:close`);
      },
    };
  }

  it('текущее соединение закрывается сразу и заменяется, уже заменённое — нет', async () => {
    const ended: string[] = [];
    let n = 0;
    const texts = renewableTexts(
      () => handle(`c${++n}`, ended),
      () => {},
    );
    const first = texts.db;
    const second = texts.renew(first);
    expect(second).not.toBe(first);
    expect(texts.db).toBe(second);
    // Сверка другого словаря на прежнем соединении упала позже — новое не трогается.
    expect(texts.renew(first)).toBe(second);
    expect(n).toBe(2);
    await texts.close();
    expect(ended).toEqual(['c1:0', 'c2:close']);
  });

  it('прежнее соединение не закрылось — ошибка уходит в журнал, новое работает', async () => {
    const errors: unknown[] = [];
    let n = 0;
    const texts = renewableTexts(
      () => {
        n += 1;
        return {
          db: { n } as unknown as Db,
          sql: { end: () => Promise.reject(new Error('закрыть не удалось')) },
          close: async () => {},
        } as unknown as DbHandle;
      },
      (err) => errors.push(err),
    );
    const next = texts.renew(texts.db);
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toHaveLength(1);
    expect(texts.db).toBe(next);
  });
});

describe('словарь текстов: без базы', () => {
  const app = createApp(createTestDeps({ db: failingDb() }));

  it('база недоступна — тексты по умолчанию, ответ не кэшируется', async () => {
    const res = await app.request('/api/l10n');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('etag')).toBeNull();
    const body = await dictionary(res);
    expect(body).toMatchObject({ lang: 'ru', version: 'default' });
    expect(body.texts['health.title']).toBe(UI_TEXTS['health.title'].ru);
  });

  it('язык, которого нет, — 400', async () => {
    const res = await app.request('/api/l10n?lang=en');
    expect(res.status).toBe(400);
    expect(ApiError.parse(await res.json()).error.code).toBe('validation_failed');
  });
});

describe.skipIf(!databaseAvailable())('словарь текстов интерфейса', () => {
  let t: TestDatabase;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    t = await createTestDatabase();
    await t.admin.db.insert(uiTexts).values([
      { key: 'nav.home', text: 'Главная', section: 'Меню' },
      { key: 'health.title', text: 'Проверка системы', section: 'Система' },
    ]);
    app = createApp(createTestDeps({ db: t.app.db }));
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('тексты на сервере: ключ словаря — текст, остальное — как есть, и `constructor` тоже', async () => {
    const text = await serverTexts(createTestDeps({ db: t.app.db }));
    expect(text('health.title')).toBe('Проверка системы');
    expect(text('Выручка')).toBe('Выручка');
    expect(text('constructor')).toBe('constructor');
    expect(text('toString')).toBe('toString');
  });

  it('открыт без входа: тексты базы поверх текстов по умолчанию, версия в ETag', async () => {
    const res = await app.request('/api/l10n');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const body = await dictionary(res);
    expect(res.headers.get('etag')).toBe(`"${body.version}"`);
    expect(body.lang).toBe('ru');
    expect(body.texts['nav.home']).toBe('Главная');
    // Из базы, а не из UI_TEXTS.
    expect(body.texts['health.title']).toBe('Проверка системы');
    // Ключа ещё нет в базе (наполнение не запускали) — текст по умолчанию.
    expect(body.texts['health.state']).toBe(UI_TEXTS['health.state'].ru);
    expect(await dictionary(await app.request('/api/l10n?lang=ru'))).toEqual(body);
  });

  it('та же версия в If-None-Match — 304 без тела', async () => {
    const etag = (await app.request('/api/l10n')).headers.get('etag')!;
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const res = await app.request('/api/l10n', { headers: { 'if-none-match': header } });
      expect(res.status, header).toBe(304);
      expect(await res.text()).toBe('');
    }
    const other = await app.request('/api/l10n', { headers: { 'if-none-match': '"other"' } });
    expect(other.status).toBe(200);
  });

  it('текст, изменённый в таблице словаря, виден со следующего запроса — с новой версией', async () => {
    const before = await dictionary(await app.request('/api/l10n'));
    await t.admin.db
      .update(uiTexts)
      .set({ text: 'Проверка работы' })
      .where(eq(uiTexts.key, 'health.title'));
    const after = await dictionary(await app.request('/api/l10n'));
    expect(after.texts['health.title']).toBe('Проверка работы');
    expect(after.version).not.toBe(before.version);
    const stale = await app.request('/api/l10n', {
      headers: { 'if-none-match': `"${before.version}"` },
    });
    expect(stale.status).toBe(200);

    // Новый ключ и удалённый текст — тоже новая версия; без текста в базе — снова текст по умолчанию.
    await t.admin.db.insert(uiTexts).values({ key: 'x.new', text: 'Новый', section: 'Тест' });
    const added = await dictionary(await app.request('/api/l10n'));
    expect(added.texts['x.new']).toBe('Новый');
    await t.admin.db.delete(uiTexts).where(eq(uiTexts.key, 'health.title'));
    const removed = await dictionary(await app.request('/api/l10n'));
    expect(removed.version).not.toBe(added.version);
    expect(removed.texts['health.title']).toBe(UI_TEXTS['health.title'].ru);
  });

  it('тексты внутри транзакций, занявших весь пул: словарь идёт по своему соединению и не зависает', async () => {
    const pool = createDb(t.appUrl, { max: 2, applicationName: 'buhuchet-test-pool' });
    const own = createDb(t.appUrl, { max: 1, applicationName: 'buhuchet-test-l10n' });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deps = createTestDeps({ db: pool.db, textsDb: own.db });
      // Обе транзакции открыты и держат оба соединения пула — и только тогда им нужны тексты. По
      // соединению пула сверка словаря не дождалась бы свободного никогда.
      let opened = 0;
      let release!: () => void;
      const bothOpen = new Promise<void>((resolve) => (release = resolve));
      const inTransaction = () =>
        pool.db.transaction(async (tx) => {
          await tx.execute(sql`select 1`);
          opened += 1;
          if (opened === 2) release();
          await bothOpen;
          return (await serverTexts(deps))('health.title');
        });
      const stuck = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('словарь ждёт соединение пула')), 10_000);
      });
      const texts = await Promise.race([Promise.all([inTransaction(), inTransaction()]), stuck]);
      expect(texts).toHaveLength(2);
      expect(texts[0]).toBe(texts[1]);
    } finally {
      clearTimeout(timer);
      await Promise.all([pool.close(), own.close()]);
    }
  }, 30_000);

  /** Запросы соединения `app` во временной базе теста, которые выполняются или ждут блокировку. */
  async function activeOf(app: string): Promise<number> {
    const rows = await t.admin.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and application_name = ${app} and state = 'active'`,
    );
    return rows[0]?.n ?? 0;
  }

  it('запрос на соединении словаря завис — сверка ждёт предел, соединение открывается заново, тексты — по новому', async () => {
    const app = 'buhuchet-test-l10n-renew';
    const texts = renewableTexts(
      () => createDb(t.appUrl, { max: 1, applicationName: app }),
      () => {},
    );
    try {
      // Запрос, который не ответит до предела сверки: сверка словаря встаёт в очередь за ним.
      const hung = texts.db.execute(sql`select pg_sleep(20)`).then(
        () => 'ответил',
        // Drizzle оборачивает ошибку postgres.js: её код — в `cause`.
        (err: { code?: string; cause?: { code?: string } }) => err.cause?.code ?? err.code,
      );
      await expect.poll(() => activeOf(app), { timeout: 10_000, interval: 50 }).toBe(1);
      const deps = createTestDeps({ db: t.app.db, textsConnection: texts });
      await expect(serverTexts(deps)).rejects.toThrow(
        'словарь текстов: база не ответила за 5000 мс',
      );
      expect(await hung).toBe('CONNECTION_DESTROYED');
      // Следующая сверка идёт по новому соединению: текст из базы, без ожидания предела.
      await t.admin.db.insert(uiTexts).values({ key: 'x.renew', text: 'Новое', section: 'Тест' });
      const text = await serverTexts(deps);
      expect(text('x.renew')).toBe('Новое');
    } finally {
      await texts.close();
      await t.admin.db.delete(uiTexts).where(eq(uiTexts.key, 'x.renew'));
    }
  }, 30_000);

  it('таблица словаря заблокирована — база сама снимает запрос сверки, соединение остаётся прежним', async () => {
    const app = 'buhuchet-test-l10n-lock';
    let opened = 0;
    const texts = renewableTexts(
      () => {
        opened += 1;
        return createDb(t.appUrl, { max: 1, applicationName: app });
      },
      () => {},
    );
    // Соединение открыто заранее: в запасе до предела сайта — только обмен с базой.
    await texts.db.execute(sql`select 1`);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    // Долгая блокировка, как у миграции выпуска с ALTER TABLE.
    const lock = t.admin.db.transaction(async (tx) => {
      await tx.execute(sql`lock table ui_texts in access exclusive mode`);
      locked();
      await held;
    });
    try {
      await isLocked;
      const deps = createTestDeps({ db: t.app.db, textsConnection: texts });
      const err = await serverTexts(deps).then(
        () => null,
        (e: { cause?: { code?: string } }) => e,
      );
      // Запрос сняла сама база (предел блокировки или запроса), а не предел сайта: брошенного
      // запроса в базе нет.
      expect(['55P03', '57014']).toContain(err?.cause?.code);
      expect(await activeOf(app)).toBe(0);
      expect(opened).toBe(1);
    } finally {
      release();
      await lock;
      await texts.close();
    }
  }, 30_000);

  it('с базой словарь сверяется не чаще заданного: в промежутке отдаётся из памяти', async () => {
    const slow = createApp(createTestDeps({ db: t.app.db, l10nRecheckMs: 60_000 }));
    const before = await dictionary(await slow.request('/api/l10n'));
    await t.admin.db.update(uiTexts).set({ text: 'Главная 2' }).where(eq(uiTexts.key, 'nav.home'));
    expect(await dictionary(await slow.request('/api/l10n'))).toEqual(before);
    expect((await dictionary(await app.request('/api/l10n'))).texts['nav.home']).toBe('Главная 2');
  });
});
