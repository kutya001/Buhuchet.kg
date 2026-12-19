import { inflateRawSync } from 'node:zlib';
import {
  createFakeTelegram,
  createLogger,
  createMemoryStorage,
  fixedClock,
} from '@buhuchet/adapters';
import { hashPassword } from '@buhuchet/adapters/password';
import { createDb, schema, type Db } from '@buhuchet/db';
import { createOrganization, type CreatedOrganization } from '@buhuchet/db/organizations';
import {
  createTestDatabase,
  seedAccessReference,
  seedPhoneCodes,
  testTextsDbOf,
} from '@buhuchet/db/testing';
import { SCOPE_GROUPS, type ScopeGroupId } from '@buhuchet/domain';
import { and, eq } from 'drizzle-orm';
import { createApp } from './app';
import type { ApiDeps } from './deps';

/** База-заглушка для тестов без PostgreSQL: любой запрос падает с понятной ошибкой. */
export function unavailableDb(): Db {
  return new Proxy({} as Db, {
    get() {
      return () => Promise.reject(new Error('база недоступна в этом тесте'));
    },
  });
}

/** Секрет вебхука бота в тестах (заголовок X-Telegram-Bot-Api-Secret-Token). */
export const TEST_WEBHOOK_SECRET = 'test-webhook-secret-0000';

/** Зависимости API для тестов: память вместо S3, часы 18.10.2026 09:00 по Бишкеку, бот-подделка. */
export function createTestDeps(overrides: Partial<ApiDeps> = {}): ApiDeps {
  return {
    config: {
      APP_ENV: 'test',
      APP_VERSION: '0.0.0-test',
      APP_BASE_URL: 'http://localhost:3000',
      CRON_SECRET: 'test-cron-secret-0000',
      TELEGRAM_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      TELEGRAM_BOT_USERNAME: 'buhuchet_test_bot',
    },
    db: unavailableDb(),
    storage: createMemoryStorage(),
    clock: fixedClock('2026-10-18T03:00:00Z'),
    logger: createLogger({ level: 'silent', environment: 'test', version: 'test', service: 'web' }),
    telegram: createFakeTelegram(),
    jobs: [],
    resetResponseFloorMs: 0,
    l10nRecheckMs: 0,
    // Словарь — на своём соединении, как у сайта (п. О-46): иначе при пуле из одного соединения
    // (TEST_DATABASE_POOL_MAX=1 в CI, п. О-53) словарь внутри транзакции ждал бы занятый пул.
    ...(overrides.db && testTextsDbOf(overrides.db)
      ? { textsDb: testTextsDbOf(overrides.db) }
      : {}),
    ...overrides,
  };
}

/**
 * Приложение с теми же настройками на своём пуле из четырёх соединений — для теста одновременных
 * запросов (гонка, взаимная блокировка). Пул тестов в CI — одно соединение (`TEST_DATABASE_POOL_MAX=1`,
 * п. О-53): на нём транзакции идут строго по очереди, и гонку тест бы не увидел. Словарь — на
 * соединении словаря основного пула. `max` — другой размер пула (тест нагрузки — как у сайта, 5);
 * `deps` ответа — те же настройки на этом пуле. После теста — `await race.close()`.
 */
export function createRaceApp(
  appUrl: string,
  deps: ApiDeps,
  { max = 4, applicationName = 'buhuchet-test-race' } = {},
) {
  const pool = createDb(appUrl, { max, applicationName });
  const textsDb = deps.textsDb ?? testTextsDbOf(deps.db);
  const raceDeps: ApiDeps = { ...deps, db: pool.db, ...(textsDb ? { textsDb } : {}) };
  const app = createApp(raceDeps);
  return { app, deps: raceDeps, close: () => pool.close() };
}

/** Origin, с которым тесты шлют изменяющие запросы (`app.request` идёт на http://localhost). */
export const TEST_ORIGIN = 'http://localhost';

/** Cookie сеанса из ответа входа или смены пароля — «bh_session=…» для следующих запросов. */
export function cookieOf(res: Response): string {
  const header = res.headers.get('set-cookie') ?? '';
  const match = /(?:^|,\s*)((?:__Host-)?bh_session=[A-Za-z0-9_-]+)/.exec(header);
  if (!match) throw new Error(`нет cookie сеанса: ${header}`);
  return match[1]!;
}

/** Войти и получить cookie: `const cookie = await signIn(app, 'chief-a', пароль)`. */
export async function signIn(
  app: { request: (path: string, init: RequestInit) => Response | Promise<Response> },
  login: string,
  password: string,
): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  if (res.status !== 200) throw new Error(`вход ${login}: ${res.status} ${await res.text()}`);
  return cookieOf(res);
}

type RequestApp = { request: (path: string, init: RequestInit) => Response | Promise<Response> };

let nextUpdateId = 1;

/** Обновление Telegram с текстом в личном чате — как его присылает вебхук. */
export function telegramUpdate(
  text: string | null,
  chatId: number,
  options: {
    username?: string;
    firstName?: string;
    chatType?: string;
    isBot?: boolean;
    fromId?: number;
    /** Ответ на сообщение бота с этим номером. */
    replyTo?: number;
    /** Документ: номер файла у Telegram, имя и размер со слов Telegram. */
    document?: { fileId: string; name?: string; size?: number };
    /** Фото: размеры одной картинки, как их присылает Telegram. */
    photo?: { fileId: string; size: number }[];
    caption?: string;
  } = {},
) {
  return {
    update_id: nextUpdateId++,
    message: {
      message_id: nextUpdateId,
      date: 1_792_972_800,
      ...(text === null ? {} : { text }),
      ...(options.caption ? { caption: options.caption } : {}),
      ...(options.replyTo ? { reply_to_message: { message_id: options.replyTo } } : {}),
      ...(options.document
        ? {
            document: {
              file_id: options.document.fileId,
              ...(options.document.name ? { file_name: options.document.name } : {}),
              ...(options.document.size === undefined ? {} : { file_size: options.document.size }),
            },
          }
        : {}),
      ...(options.photo
        ? { photo: options.photo.map((p) => ({ file_id: p.fileId, file_size: p.size })) }
        : {}),
      chat: { id: chatId, type: options.chatType ?? 'private' },
      from: {
        id: options.fromId ?? chatId,
        is_bot: options.isBot ?? false,
        first_name: options.firstName ?? 'Тест',
        ...(options.username ? { username: options.username } : {}),
      },
    },
  };
}

/**
 * Нажатие кнопки под сообщением бота (`callback_query`): данные кнопки, чат и номер сообщения (у
 * подставного бота — `tg.messageIds[i]` для `tg.sent[i]`). `fromId` — кто нажал (по умолчанию хозяин чата).
 */
export function telegramPress(
  data: string,
  chatId: number,
  messageId: number,
  options: { chatType?: string; fromId?: number; callbackId?: string } = {},
) {
  const id = nextUpdateId++;
  return {
    update_id: id,
    callback_query: {
      id: options.callbackId ?? `cb-${id}`,
      from: { id: options.fromId ?? chatId, is_bot: false, first_name: 'Тест' },
      chat_instance: 'test',
      data,
      message: {
        message_id: messageId,
        date: 1_792_972_800,
        chat: { id: chatId, type: options.chatType ?? 'private' },
      },
    },
  };
}

/** Прислать обновление в вебхук бота (без Origin, как Telegram), с секретом вебхука. */
export function sendToBot(
  app: RequestApp,
  update: unknown,
  secret: string | null = TEST_WEBHOOK_SECRET,
) {
  return app.request('/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(secret === null ? {} : { 'x-telegram-bot-api-secret-token': secret }),
    },
    body: JSON.stringify(update),
  });
}

/** Привязать Telegram вошедшему пользователю: ссылка из профиля → «/start токен» в бот. */
export async function linkTelegram(
  app: RequestApp,
  cookie: string,
  chatId: number,
  username?: string,
): Promise<void> {
  const res = await app.request('/api/telegram/link', {
    method: 'POST',
    headers: { origin: TEST_ORIGIN, cookie },
  });
  if (res.status !== 200) throw new Error(`ссылка Telegram: ${res.status} ${await res.text()}`);
  const { url } = (await res.json()) as { url: string };
  const token = new URL(url).searchParams.get('start')!;
  const bot = await sendToBot(app, telegramUpdate(`/start ${token}`, chatId, { username }));
  if (bot.status !== 200) throw new Error(`вебхук: ${bot.status} ${await bot.text()}`);
}

/** Запрос к API от вошедшего пользователя: Origin нашего сайта, тело — JSON. */
export function apiRequest(
  app: RequestApp,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  cookie?: string,
  body?: unknown,
) {
  return app.request(path, {
    method,
    headers: {
      origin: TEST_ORIGIN,
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Подписка организаций `createStaffFixture`: 1 000 мест, оплачено до 2099 года. */
export const TEST_SUBSCRIPTION = {
  seats: 1000,
  paidUntil: '2099-12-31',
  free: false,
  reason: 'Подписка тестовой организации',
} as const;

/** Пароль всех учётных записей `createStaffFixture`. */
export const TEST_PASSWORD = 'Верный-пароль-1';

/**
 * База для тестов модулей «Сотрудники» и «Роли»: организации А и Б с владельцами owner-a и owner-b
 * (временный пароль уже сменён), администратор платформы platform-admin; в А — chief-a и acc-a по
 * шаблонам ролей, роли «Кадры» (права «Бухгалтера», staffView и staff — их выдал владелец; область
 * «Свои») с hr-a и «Старший» (cpView и rollback) с senior-a; в Б — acc-b. «Главный бухгалтер» шире
 * «Кадров» (финансы без своих прав, «Видеть все…»), «Бухгалтер» — нет. Справочник «Коды телефонов»
 * загружен.
 */
export async function createStaffFixture() {
  const t = await createTestDatabase();
  await seedAccessReference(t.admin.db);
  await seedPhoneCodes(t.admin.db);
  const passwordHash = await hashPassword(TEST_PASSWORD);
  await t.admin.db
    .insert(schema.users)
    .values({ login: 'platform-admin', passwordHash, isPlatformAdmin: true });
  const org = (name: string, inn: string, slug: string, owner: string) =>
    createOrganization(t.app.db, {
      name,
      inn,
      slug,
      owner: { fullName: `Владелец ${owner}`, login: owner, passwordHash },
      // Подписка без пределов на время тестов (доработки 20.11.2026): закрытие доступа и пакет
      // проверяют свои тесты на своих организациях.
      subscription: TEST_SUBSCRIPTION,
    });
  const a = await org('Организация А', '01811201810456', 'org-a', 'owner-a');
  const b = await org('Организация Б', '02811201810457', 'org-b', 'owner-b');
  await t.admin.db.update(schema.users).set({ mustChangePassword: false });

  const templateRole = (o: CreatedOrganization, code: string) =>
    o.roles.find((r) => r.templateCode === code)!.id;
  const accPermissions = (
    await t.admin.db
      .select({ id: schema.rolePermissions.permissionId })
      .from(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, templateRole(a, 'acc')))
  ).map((r) => r.id);

  const roleIds: Record<'hr' | 'senior', string> = { hr: '', senior: '' };
  const custom: ['hr' | 'senior', string, string[]][] = [
    ['hr', 'Кадры', [...accPermissions, 'staffView', 'staff']],
    ['senior', 'Старший', ['cpView', 'rollback']],
  ];
  for (const [key, name, permissions] of custom) {
    const [role] = await t.admin.db
      .insert(schema.roles)
      .values({ orgId: a.orgId, name })
      .returning({ id: schema.roles.id });
    roleIds[key] = role!.id;
    await t.admin.db
      .insert(schema.rolePermissions)
      .values(
        permissions.map((permissionId) => ({ orgId: a.orgId, roleId: role!.id, permissionId })),
      );
    await t.admin.db.insert(schema.roleScopes).values(
      SCOPE_GROUPS.map((g) => ({
        orgId: a.orgId,
        roleId: role!.id,
        permGroup: g,
        scope: 'own' as const,
      })),
    );
  }

  const people: Record<string, { userId: string; employeeId: string }> = {};
  for (const [o, login, roleId] of [
    [a, 'chief-a', templateRole(a, 'chief')],
    [a, 'acc-a', templateRole(a, 'acc')],
    [a, 'hr-a', roleIds.hr],
    [a, 'senior-a', roleIds.senior],
    [b, 'acc-b', templateRole(b, 'acc')],
  ] as const) {
    const [user] = await t.admin.db
      .insert(schema.users)
      .values({ orgId: o.orgId, login, passwordHash })
      .returning({ id: schema.users.id });
    const [employee] = await t.admin.db
      .insert(schema.employees)
      .values({
        orgId: o.orgId,
        userId: user!.id,
        fullName: `Сотрудник ${login}`,
        shortName: login,
        roleId,
      })
      .returning({ id: schema.employees.id });
    people[login] = { userId: user!.id, employeeId: employee!.id };
  }
  const deps = createTestDeps({ db: t.app.db });
  return { t, deps, app: createApp(deps), a, b, roleIds, templateRole, people };
}

/**
 * Файлы архива ZIP (выгрузка .xlsx) — текстом по имени: тесты читают из файла Excel лист и проверяют
 * ячейки. Читает центральный каталог, как Excel.
 */
export function unzipTexts(file: Uint8Array): Record<string, string> {
  const buf = Buffer.from(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('ascii', at + 46, at + 46 + nameLength);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

/** Номер адреса для черновиков документов заявки: у каждого черновика свой (пределы — по адресу). */
let leadDraftNo = 0;

/**
 * Черновик документов формы «Оставить заявку» (доработки 14.11.2026, блок 1), как его готовит браузер:
 * начать загрузку, положить файл в хранилище по ссылке, прочитать. `content` — содержимое файла
 * (подделка чтения PDF в `deps.documents` отдаёт по нему текст; не с «%PDF-» — не PDF), `bytes` —
 * двоичное содержимое (фото, П11) вместо `content`; `format` и `part` — вид файла и номер фото, как их
 * называет браузер (без них — PDF и 1). Ответ последнего чтения — итог по всему черновику.
 */
export async function leadDocDraft(
  app: RequestApp,
  storage: ApiDeps['storage'],
  docs: readonly {
    kind: string;
    content?: string;
    bytes?: Uint8Array;
    name?: string;
    size?: number;
    format?: string;
    part?: number;
  }[],
  draft: string | null = null,
): Promise<{ draft: string; ids: string[]; read: Response }> {
  leadDraftNo += 1;
  const ip = `10.77.${Math.floor(leadDraftNo / 250)}.${(leadDraftNo % 250) + 1}`;
  const headers = {
    origin: TEST_ORIGIN,
    'content-type': 'application/json',
    'x-forwarded-for': ip,
  };
  const ids: string[] = [];
  let read: Response | null = null;
  let current = draft;
  for (const doc of docs) {
    const bytes = doc.bytes ?? new TextEncoder().encode(doc.content ?? '');
    const started = await app.request('/api/leads/uploads', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        draft: current,
        kind: doc.kind,
        name: doc.name ?? `${doc.kind}.${doc.format ?? 'pdf'}`,
        size: doc.size ?? bytes.length,
        ...(doc.format ? { format: doc.format } : {}),
        ...(doc.part ? { part: doc.part } : {}),
      }),
    });
    if (started.status !== 201) throw new Error(`загрузка не началась: ${await started.text()}`);
    const ticket = (await started.json()) as { id: string; draft: string };
    current = ticket.draft;
    ids.push(ticket.id);
    await storage.put(`leads/upload/${ticket.id}`, bytes, {
      contentType: doc.format && doc.format !== 'pdf' ? 'image/jpeg' : 'application/pdf',
    });
    read = await app.request(`/api/leads/uploads/${ticket.id}/read`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ draft: current }),
    });
  }
  if (!current || !read) throw new Error('черновик без документов');
  return { draft: current, ids, read };
}

/**
 * Роль сотрудника на время `run`: без права «Видеть всех контрагентов» (`viewAll`, оно делает любую
 * область «Все») и с областями `scopes` по группам; после — права и области роли как были.
 */
export async function withRoleScopes(
  db: Db,
  employeeId: string,
  scopes: Partial<Record<ScopeGroupId, 'own' | 'all'>>,
  run: () => Promise<void>,
): Promise<void> {
  const [employee] = await db
    .select({ orgId: schema.employees.orgId, roleId: schema.employees.roleId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  const { orgId, roleId } = employee!;
  const before = await db
    .select()
    .from(schema.roleScopes)
    .where(eq(schema.roleScopes.roleId, roleId));
  const viewAll = and(
    eq(schema.rolePermissions.roleId, roleId),
    eq(schema.rolePermissions.permissionId, 'viewAll'),
  );
  const hadViewAll =
    (await db.delete(schema.rolePermissions).where(viewAll).returning()).length > 0;
  for (const [permGroup, scope] of Object.entries(scopes)) {
    await db
      .insert(schema.roleScopes)
      .values({ orgId, roleId, permGroup, scope })
      .onConflictDoUpdate({
        target: [schema.roleScopes.roleId, schema.roleScopes.permGroup],
        set: { scope },
      });
  }
  try {
    await run();
  } finally {
    await db.delete(schema.roleScopes).where(eq(schema.roleScopes.roleId, roleId));
    if (before.length) await db.insert(schema.roleScopes).values(before);
    if (hadViewAll)
      await db.insert(schema.rolePermissions).values({ orgId, roleId, permissionId: 'viewAll' });
  }
}
