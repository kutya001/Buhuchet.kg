import {
  isValidLogin,
  normalizeLogin,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@buhuchet/domain';
import { z } from 'zod';

/**
 * Все настройки приложения — только из переменных окружения и только через этот файл.
 * Список переменных с пояснениями — в `.env.example`.
 */

// «True», «TRUE » из панели настроек тоже понимаются: регистр и пробелы по краям не важны.
const bool = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(['true', 'false', '1', '0']))
  .transform((v) => v === 'true' || v === '1');

/**
 * Ключи окна выбора Google Диска (доработки 08.12.2026): вид каждого значения. Кавычки вокруг
 * значения, вставленного из инструкции, и пробелы по краям снимаются.
 */
const GOOGLE_PICKER_FORMS = {
  GOOGLE_PICKER_CLIENT_ID: /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/,
  GOOGLE_PICKER_API_KEY: /^AIza[0-9A-Za-z_-]{35}$/,
  GOOGLE_PICKER_APP_ID: /^\d{6,20}$/,
} as const;
type GooglePickerKey = keyof typeof GOOGLE_PICKER_FORMS;

const unquote = (v: string) =>
  v
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
    .trim();

const googlePickerField = (key: GooglePickerKey) =>
  z
    .string()
    .transform(unquote)
    .pipe(z.string().regex(GOOGLE_PICKER_FORMS[key]))
    .optional()
    .catch(undefined);

/**
 * Что не так с ключами Google Диска — только имена переменных и вид ошибки, без значений: для
 * журнала, когда кнопки «С Google Диска» нет (значение не того вида считается не заданным).
 */
export type GooglePickerIssue = { name: GooglePickerKey; problem: 'missing' | 'format' };

export function googlePickerEnvIssues(env: Env = process.env): GooglePickerIssue[] {
  return (Object.keys(GOOGLE_PICKER_FORMS) as GooglePickerKey[]).flatMap(
    (name): GooglePickerIssue[] => {
      const raw = env[name];
      if (!raw?.trim()) return [{ name, problem: 'missing' }];
      return GOOGLE_PICKER_FORMS[name].test(unquote(raw)) ? [] : [{ name, problem: 'format' }];
    },
  );
}

export const AppEnvironment = z.enum(['local', 'test', 'staging', 'production']);
export type AppEnvironment = z.infer<typeof AppEnvironment>;

const DatabaseFields = z.object({
  /** Обязательна: без неё стенд или рабочий сайт мог бы получить поведение «local» (демо, FIXED_NOW). */
  APP_ENV: AppEnvironment,
  /** Подключение приложения: роль без права обходить RLS. */
  DATABASE_URL: z.string().min(1),
  /** Подключение владельца схемы: только миграции и начальное наполнение. */
  DATABASE_ADMIN_URL: z.string().min(1).optional(),
  /**
   * Соединений пула у одного экземпляра сайта (ещё одно своё — у словаря текстов, п. О-46). Долгие запуски
   * «Витрины» держат до пяти на весь сайт — два «Показать», один токен, одна консоль, одно место ссылок
   * (п. О-96, О-62, О-97); шестое остаётся обычным запросам, даже если все пять пришли в один экземпляр
   * (docs/decisions.md п. О-98).
   */
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(6),
  /**
   * Только для тестов: соединений пула роли приложения у временной базы (`createTestDatabase`). В CI
   * тесты API идут с одним: запрос к пулу из открытой транзакции тогда сразу виснет и тест падает,
   * а не вешает сайт на стенде (docs/decisions.md п. О-46, О-53).
   */
  TEST_DATABASE_POOL_MAX: z.coerce.number().int().positive().default(2),
  /**
   * Корневой сертификат сервера базы (PEM, у Supabase — «SSL Configuration → Download certificate»).
   * Задан — соединения проверяют сертификат и имя сервера (как sslmode=verify-full), без него —
   * только шифруют (sslmode из адреса; ревью безопасности 06.11.2026, п. Р-14). Строку можно вставить
   * одной строкой с «\n» вместо переводов строки.
   */
  DATABASE_CA_CERT: z
    .string()
    .transform((v) => v.replaceAll('\\n', '\n').trim())
    .refine((v) => v === '' || v.includes('-----BEGIN CERTIFICATE-----'), {
      message: 'нужен сертификат в формате PEM (-----BEGIN CERTIFICATE-----)',
    })
    .transform((v) => v || undefined)
    .optional(),
  /** Пароль демо-сотрудников для `pnpm db:seed`; без него войти в демо-организацию нельзя. */
  DEMO_PASSWORD: z.string().min(1).optional(),
});

/**
 * Логины демо-сотрудников открыты (demoDB.json), поэтому на стенде пароль демо — своя строка от
 * 12 символов, не из .env.example; на рабочем сайте демо-организации нет и пароль не задаётся.
 */
function checkDemoPassword(
  env: { APP_ENV: AppEnvironment; DEMO_PASSWORD?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  if (!env.DEMO_PASSWORD) return;
  if (env.APP_ENV === 'production') {
    ctx.addIssue({
      code: 'custom',
      path: ['DEMO_PASSWORD'],
      message: 'на рабочем сайте демо-организации нет — не задаётся',
    });
  } else if (
    env.APP_ENV === 'staging' &&
    (env.DEMO_PASSWORD.length < 12 || env.DEMO_PASSWORD === 'demo')
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['DEMO_PASSWORD'],
      message: 'на стенде — своя строка от 12 символов, не из .env.example',
    });
  }
}

/**
 * Администратор платформы, которого создаёт `pnpm db:seed`, если его ещё нет (стенд: секреты
 * TEST_ADMIN_LOGIN и TEST_ADMIN_PASSWORD в migrate-test.yml). Пароль временный: при первом входе его
 * нужно сменить; повторное наполнение пароль не меняет. Только для инструментов базы, не для сайта;
 * на рабочем сайте не задаётся.
 */
const SeedFields = z.object({
  PLATFORM_ADMIN_LOGIN: z
    .string()
    .transform(normalizeLogin)
    .refine(isValidLogin, 'латиница, цифры, точка, дефис; от 3 символов'),
  // Перевод строки, вставленный в секрет вместе с паролем, дал бы пароль, который нельзя набрать, —
  // а созданного администратора наполнение уже не поправит.
  PLATFORM_ADMIN_PASSWORD: z
    .string()
    .min(PASSWORD_MIN_LENGTH)
    .max(PASSWORD_MAX_LENGTH)
    .refine((v) => v === v.trim(), 'без пробелов и переводов строки по краям'),
});

const DatabaseEnv = DatabaseFields.extend(SeedFields.partial().shape).superRefine((env, ctx) => {
  checkDemoPassword(env, ctx);
  // Рабочему сайту — нет: наполнение воссоздавало бы удалённого администратора с паролем, который
  // лежит в секретах. Первого администратора рабочего сайта создаёт `pnpm db:create-admin` с
  // ADMIN_TEMP_PASSWORD при выпуске (release-production.yml, отметка «Создать администратора»).
  if (env.APP_ENV === 'production' && (env.PLATFORM_ADMIN_LOGIN || env.PLATFORM_ADMIN_PASSWORD)) {
    ctx.addIssue({
      code: 'custom',
      path: [env.PLATFORM_ADMIN_LOGIN ? 'PLATFORM_ADMIN_LOGIN' : 'PLATFORM_ADMIN_PASSWORD'],
      message: 'на рабочем сайте администратора наполнение не создаёт — не задаётся',
    });
  }
  if (Boolean(env.PLATFORM_ADMIN_LOGIN) !== Boolean(env.PLATFORM_ADMIN_PASSWORD)) {
    ctx.addIssue({
      code: 'custom',
      path: [env.PLATFORM_ADMIN_LOGIN ? 'PLATFORM_ADMIN_PASSWORD' : 'PLATFORM_ADMIN_LOGIN'],
      message: 'PLATFORM_ADMIN_LOGIN и PLATFORM_ADMIN_PASSWORD задаются вместе',
    });
  }
});

/**
 * Временный пароль для `pnpm db:create-admin` без вывода пароля: так создаётся первый администратор
 * рабочего сайта при выпуске (release-production.yml, секрет PRODUCTION_ADMIN_PASSWORD) — журнал GitHub
 * Actions открыт, а придуманный командой пароль она печатает. Правила — как у PLATFORM_ADMIN_PASSWORD.
 * Только для инструментов базы, не для сайта; не задан — команда придумывает пароль сама.
 */
const AdminPasswordEnv = z.object({
  ADMIN_TEMP_PASSWORD: SeedFields.shape.PLATFORM_ADMIN_PASSWORD.optional(),
});

// Ключи, регион и корзину вставляют копированием: лишний пробел или перевод строки в конце ломает подпись S3.
const StorageEnv = z.object({
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().trim().min(1).default('us-east-1'),
  S3_BUCKET: z.string().trim().min(3),
  S3_ACCESS_KEY_ID: z.string().trim().min(1),
  S3_SECRET_ACCESS_KEY: z.string().trim().min(1),
  S3_FORCE_PATH_STYLE: bool.default(true),
  /**
   * Адрес хранилища для браузера, если он не тот, что у сервера: в docker-compose сервер ходит в
   * http://minio:9000, а браузер — в http://localhost:9000; на VPS — свой поддомен через Caddy. По нему
   * подписываются ссылки на скачивание и загрузку файлов. Не задан — тот же S3_ENDPOINT.
   */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
});

/** Имя бота-подделки из .env.example (локально и в CI). */
const EXAMPLE_BOT_USERNAME = 'buhuchet_local_bot';

const AppEnv = z
  .object({
    APP_VERSION: z.string().min(1).default('0.0.0-dev'),
    APP_BASE_URL: z.url().default('http://localhost:3000'),
    /** Порт отдельного сервера API на VPS (packages/api/src/standalone.ts). */
    API_PORT: z.coerce.number().int().positive().default(3001),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Секрет, с которым планировщик (Vercel Cron, worker, cron) вызывает /api/cron/*. */
    CRON_SECRET: z.string().min(16),
    /** Токен от BotFather: «цифры:строка» (проверка формата — как в прототипе admin/telegram.js). */
    TELEGRAM_BOT_TOKEN: z
      .string()
      .trim()
      .regex(/^\d{6,12}:[\w-]{30,}$/, 'токен бота: «123456789:…» из BotFather')
      .optional(),
    /** Секрет вебхука: Telegram принимает только латиницу, цифры, _ и - (до 256 символов). */
    TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{16,256}$/, 'секрет вебхука: от 16 латинских букв, цифр, _ и -')
      .optional(),
    /** Имя бота без «@» (buhuchet_bot): из него строится ссылка привязки t.me/<имя>?start=<токен>. */
    TELEGRAM_BOT_USERNAME: z
      .string()
      .trim()
      .transform((v) => v.replace(/^@/, ''))
      .pipe(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{3,31}$/, 'имя бота: латиница, цифры и _'))
      .optional(),
    /**
     * Адрес Bot API вместо https://api.telegram.org — только локально и в тестах: сквозные тесты
     * подменяют Telegram своим сервером-подделкой (e2e/fake-telegram.ts).
     */
    TELEGRAM_API_BASE: z.url().optional(),
    /**
     * «Прикрепить файл с Google Диска» (доработки 08.12.2026): OAuth-клиент, ключ API окна выбора
     * (Google Picker) и номер проекта Google Cloud. Все три открыты браузеру (ограничены сайтами
     * в Google Cloud), секретов здесь нет. Неверный или пустой — как не задан; кнопки нет, пока
     * не заданы все три.
     */
    GOOGLE_PICKER_CLIENT_ID: googlePickerField('GOOGLE_PICKER_CLIENT_ID'),
    GOOGLE_PICKER_API_KEY: googlePickerField('GOOGLE_PICKER_API_KEY'),
    GOOGLE_PICKER_APP_ID: googlePickerField('GOOGLE_PICKER_APP_ID'),
    SENTRY_DSN: z.string().min(1).optional(),
    /** Зафиксировать «сейчас» (демо-стенд, сквозные тесты). На рабочем сайте запрещено. */
    FIXED_NOW: z.iso.datetime().optional(),
  })
  .extend(DatabaseFields.shape)
  .extend(StorageEnv.shape)
  .superRefine((env, ctx) => {
    if (env.APP_ENV === 'production' && env.FIXED_NOW) {
      ctx.addIssue({
        code: 'custom',
        path: ['FIXED_NOW'],
        message: 'на рабочем сайте время не фиксируется',
      });
    }
    if (
      (env.APP_ENV === 'staging' || env.APP_ENV === 'production') &&
      (env.CRON_SECRET.length < 32 || /change-me/i.test(env.CRON_SECRET))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['CRON_SECRET'],
        message:
          'на стенде и рабочем сайте — своя случайная строка от 32 символов, не из .env.example',
      });
    }
    if (
      (env.APP_ENV === 'staging' || env.APP_ENV === 'production') &&
      env.S3_PUBLIC_ENDPOINT &&
      !env.S3_PUBLIC_ENDPOINT.startsWith('https://')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_PUBLIC_ENDPOINT'],
        message:
          'на стенде и рабочем сайте — адрес хранилища по https (подписанная ссылка даёт доступ к файлу)',
      });
    }
    if (
      (env.APP_ENV === 'staging' || env.APP_ENV === 'production') &&
      !env.APP_BASE_URL.startsWith('https://')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_BASE_URL'],
        message:
          'на стенде и рабочем сайте — адрес сайта по https (по нему сверяется Origin и ставится cookie входа)',
      });
    }
    if (env.APP_ENV === 'staging' || env.APP_ENV === 'production') {
      if (env.TELEGRAM_API_BASE) {
        ctx.addIssue({
          code: 'custom',
          path: ['TELEGRAM_API_BASE'],
          message: 'на стенде и рабочем сайте бот говорит только с api.telegram.org — не задаётся',
        });
      }
      // Имя бота из примера может занять кто угодно: ссылка привязки с токеном ушла бы чужому боту
      // (регистр в именах Telegram не важен).
      if (env.TELEGRAM_BOT_USERNAME?.toLowerCase() === EXAMPLE_BOT_USERNAME) {
        ctx.addIssue({
          code: 'custom',
          path: ['TELEGRAM_BOT_USERNAME'],
          message: 'на стенде и рабочем сайте — имя своего бота, не из .env.example',
        });
      }
      if (env.TELEGRAM_BOT_TOKEN && /change-me/i.test(env.TELEGRAM_BOT_TOKEN)) {
        ctx.addIssue({
          code: 'custom',
          path: ['TELEGRAM_BOT_TOKEN'],
          message: 'на стенде и рабочем сайте — токен своего бота от BotFather, не из .env.example',
        });
      }
      // Секрет из .env.example открыт всем: с ним кто угодно прислал бы сайту поддельное сообщение бота.
      const secret = env.TELEGRAM_WEBHOOK_SECRET;
      if (secret && (secret.length < 32 || /change-me/i.test(secret))) {
        ctx.addIssue({
          code: 'custom',
          path: ['TELEGRAM_WEBHOOK_SECRET'],
          message:
            'на стенде и рабочем сайте — своя случайная строка от 32 символов, не из .env.example',
        });
      }
    }
    for (const key of ['TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_BOT_USERNAME'] as const) {
      if (Boolean(env.TELEGRAM_BOT_TOKEN) !== Boolean(env[key])) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message:
            'TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET и TELEGRAM_BOT_USERNAME задаются вместе',
        });
      }
    }
    checkDemoPassword(env, ctx);
  });

export type AppConfig = z.infer<typeof AppEnv>;
export type DatabaseConfig = z.infer<typeof DatabaseEnv>;
export type StorageConfig = z.infer<typeof StorageEnv>;
export type AdminPasswordConfig = z.infer<typeof AdminPasswordEnv>;

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(
      `Не хватает настроек окружения или они неверны:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
    this.name = 'ConfigError';
  }
}

function parse<T extends z.ZodType>(schema: T, env: Env): z.infer<T> {
  // Пустая строка в .env означает «не задано».
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(корень)'}: ${i.message}`),
    );
  }
  return result.data;
}

/** Полная конфигурация веб-приложения, API и worker. */
export function loadConfig(env: Env = process.env): AppConfig {
  return parse(AppEnv, env);
}

/** Настройки для инструментов базы (миграции, наполнение, тесты базы). */
export function loadDatabaseConfig(env: Env = process.env): DatabaseConfig {
  return parse(DatabaseEnv, env);
}

/** Временный пароль администратора платформы для `pnpm db:create-admin` (без вывода пароля). */
export function loadAdminPasswordConfig(env: Env = process.env): AdminPasswordConfig {
  return parse(AdminPasswordEnv, env);
}

/** Настройки хранилища (тесты хранилища, подготовка корзины). */
export function loadStorageConfig(env: Env = process.env): StorageConfig {
  return parse(StorageEnv, env);
}

/**
 * Откуда брать готовые ролики стенда (docs/deviations.md п. О-231): временная ветка
 * `claude/stand-videos` этого же репозитория. Адрес есть только в запуске GitHub «Migrate test» тестового
 * стенда (переменные GITHUB_* ставит сам GitHub) — на рабочем сайте, локально и в тестах его нет.
 */
export function loadStandVideosUrl(env: Env = process.env): string | null {
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (env.GITHUB_WORKFLOW !== 'Migrate test' || env.APP_ENV !== 'staging') return null;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  return `https://raw.githubusercontent.com/${repo}/refs/heads/claude/stand-videos`;
}

/**
 * Откуда брать готовые ролики рабочего сайта (docs/deviations.md п. О-236): коммит той же ветки, который
 * назван при запуске GitHub «Videos production» (SHA — в названии запуска, его одобряет заказчик).
 * Адрес — по полному SHA, а не по ветке: после одобрения файлы и список подменить нельзя. В остальных
 * запусках и локально — null.
 */
export function loadProductionVideosUrl(commit: string, env: Env = process.env): string | null {
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (env.GITHUB_WORKFLOW !== 'Videos production' || env.APP_ENV !== 'production') return null;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{40}$/.test(commit)) return null;
  return `https://raw.githubusercontent.com/${repo}/${commit}`;
}

/** Есть ли в окружении всё для хранилища — для необязательных интеграционных тестов. */
export function hasStorageEnv(env: Env = process.env): boolean {
  return StorageEnv.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v))).success;
}

/** Есть ли в окружении всё для базы. */
export function hasDatabaseEnv(env: Env = process.env): boolean {
  return Boolean(env.DATABASE_URL && env.DATABASE_ADMIN_URL);
}

/** Тесты идут в GitHub Actions (`CI=true`): там у тестов API пул из одного соединения (п. О-53). */
export function runningInCi(env: Env = process.env): boolean {
  return env.CI === 'true';
}

/** В CI интеграционные тесты обязательны: без окружения они падают, а не пропускаются. */
export function integrationTestsRequired(env: Env = process.env): boolean {
  return env.REQUIRE_INTEGRATION_TESTS === '1';
}
