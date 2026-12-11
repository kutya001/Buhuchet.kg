import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  googlePickerEnvIssues,
  hasDatabaseEnv,
  hasStorageEnv,
  integrationTestsRequired,
  loadAdminPasswordConfig,
  loadConfig,
  loadDatabaseConfig,
  loadStorageConfig,
  runningInCi,
} from './config';

const base = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgres://app:app@localhost:5432/buhuchet',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'buhuchet',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  CRON_SECRET: 'local-cron-secret-0000',
};
/** Токен в формате BotFather; не настоящий. */
const TOKEN = '123456789:test-token-not-real-0000000000000';

describe('loadConfig', () => {
  it('заполняет значения по умолчанию', () => {
    const cfg = loadConfig(base);
    expect(cfg.APP_ENV).toBe('local');
    expect(cfg.S3_FORCE_PATH_STYLE).toBe(true);
    expect(cfg.DATABASE_POOL_MAX).toBe(6);
    expect(cfg.LOG_LEVEL).toBe('info');
  });

  it('CI — только при CI=true', () => {
    expect(runningInCi({ CI: 'true' })).toBe(true);
    expect(runningInCi({})).toBe(false);
  });

  it('пул тестов: по умолчанию 2, из окружения — число, ноль — ошибка (п. О-53)', () => {
    expect(loadConfig(base).TEST_DATABASE_POOL_MAX).toBe(2);
    expect(loadConfig({ ...base, TEST_DATABASE_POOL_MAX: '1' }).TEST_DATABASE_POOL_MAX).toBe(1);
    expect(() => loadConfig({ ...base, TEST_DATABASE_POOL_MAX: '0' })).toThrow(ConfigError);
  });

  it('перечисляет все недостающие настройки сразу', () => {
    try {
      loadConfig({ DATABASE_URL: '' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const problems = (e as ConfigError).problems.join('\n');
      expect(problems).toContain('DATABASE_URL');
      expect(problems).toContain('S3_BUCKET');
      expect(problems).toContain('CRON_SECRET');
    }
  });

  it('APP_ENV обязательна', () => {
    const { APP_ENV: _omit, ...withoutEnv } = base;
    expect(() => loadConfig(withoutEnv)).toThrow(/APP_ENV/);
  });

  it('на стенде и рабочем сайте секрет планировщика не примерный и не короткий', () => {
    const strong = 'f'.repeat(40);
    for (const APP_ENV of ['staging', 'production']) {
      const site = { ...base, APP_ENV, APP_BASE_URL: 'https://test.buhuchet.kg' };
      expect(() =>
        loadConfig({ ...site, CRON_SECRET: 'local-cron-secret-change-me-0000000000' }),
      ).toThrow(/CRON_SECRET/);
      expect(() => loadConfig({ ...site, CRON_SECRET: 'short-secret-0000' })).toThrow(
        /CRON_SECRET/,
      );
      expect(loadConfig({ ...site, CRON_SECRET: strong }).CRON_SECRET).toBe(strong);
    }
  });

  it('на стенде и рабочем сайте адрес сайта обязателен и только https', () => {
    const site = { ...base, CRON_SECRET: 'f'.repeat(40) };
    for (const APP_ENV of ['staging', 'production']) {
      expect(() => loadConfig({ ...site, APP_ENV })).toThrow(/APP_BASE_URL/);
      expect(() => loadConfig({ ...site, APP_ENV, APP_BASE_URL: 'http://buhuchet.kg' })).toThrow(
        /APP_BASE_URL/,
      );
      expect(
        loadConfig({ ...site, APP_ENV, APP_BASE_URL: 'https://buhuchet.kg' }).APP_BASE_URL,
      ).toBe('https://buhuchet.kg');
    }
    expect(loadConfig(base).APP_BASE_URL).toBe('http://localhost:3000');
  });

  it('на стенде и рабочем сайте адрес хранилища для браузера — только https', () => {
    const site = { ...base, CRON_SECRET: 'f'.repeat(40), APP_BASE_URL: 'https://buhuchet.kg' };
    for (const APP_ENV of ['staging', 'production']) {
      expect(() =>
        loadConfig({ ...site, APP_ENV, S3_PUBLIC_ENDPOINT: 'http://files.buhuchet.kg' }),
      ).toThrow(/S3_PUBLIC_ENDPOINT/);
      expect(
        loadConfig({ ...site, APP_ENV, S3_PUBLIC_ENDPOINT: 'https://files.buhuchet.kg' })
          .S3_PUBLIC_ENDPOINT,
      ).toBe('https://files.buhuchet.kg');
      expect(loadConfig({ ...site, APP_ENV }).S3_PUBLIC_ENDPOINT).toBeUndefined();
    }
    expect(
      loadConfig({ ...base, S3_PUBLIC_ENDPOINT: 'http://localhost:9000' }).S3_PUBLIC_ENDPOINT,
    ).toBe('http://localhost:9000');
  });

  it('запрещает фиксированное время на рабочем сайте', () => {
    expect(() =>
      loadConfig({ ...base, APP_ENV: 'production', FIXED_NOW: '2026-10-18T06:00:00Z' }),
    ).toThrow(/FIXED_NOW/);
    expect(
      loadConfig({
        ...base,
        APP_ENV: 'staging',
        APP_BASE_URL: 'https://test.buhuchet.kg',
        CRON_SECRET: 's'.repeat(32),
        FIXED_NOW: '2026-10-18T06:00:00Z',
      }).FIXED_NOW,
    ).toBe('2026-10-18T06:00:00Z');
  });

  it('токен бота и секрет вебхука задаются вместе', () => {
    expect(() => loadConfig({ ...base, TELEGRAM_BOT_TOKEN: TOKEN })).toThrow(
      /TELEGRAM_WEBHOOK_SECRET/,
    );
    expect(() =>
      loadConfig({
        ...base,
        TELEGRAM_BOT_TOKEN: TOKEN,
        TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-0000',
      }),
    ).toThrow(/TELEGRAM_BOT_USERNAME/);
    expect(() => loadConfig({ ...base, TELEGRAM_BOT_USERNAME: 'buhuchet_bot' })).toThrow(
      /TELEGRAM_BOT_TOKEN/,
    );
    const cfg = loadConfig({
      ...base,
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-0000',
      TELEGRAM_BOT_USERNAME: ' @buhuchet_bot\n',
    });
    expect(cfg.TELEGRAM_BOT_TOKEN).toBe(TOKEN);
    expect(cfg.TELEGRAM_BOT_USERNAME).toBe('buhuchet_bot');
    expect(() =>
      loadConfig({
        ...base,
        TELEGRAM_BOT_TOKEN: TOKEN,
        TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-0000',
        TELEGRAM_BOT_USERNAME: 't.me/buhuchet_bot',
      }),
    ).toThrow(/имя бота/);
    // Токен — в формате BotFather.
    expect(() =>
      loadConfig({
        ...base,
        TELEGRAM_BOT_TOKEN: '1:abc',
        TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-0000',
        TELEGRAM_BOT_USERNAME: 'buhuchet_bot',
      }),
    ).toThrow(/токен бота/);
    // Секрет вебхука — только символы, которые принимает Telegram.
    expect(() =>
      loadConfig({
        ...base,
        TELEGRAM_BOT_TOKEN: TOKEN,
        TELEGRAM_WEBHOOK_SECRET: 'секрет с пробелами и знаками!',
        TELEGRAM_BOT_USERNAME: 'buhuchet_bot',
      }),
    ).toThrow(/секрет вебхука/);
  });

  it('подделка Telegram (TELEGRAM_API_BASE) — только локально и в тестах; секрет вебхука на стенде — свой', () => {
    const bot = {
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_WEBHOOK_SECRET: 'local-webhook-secret-change-me',
      TELEGRAM_BOT_USERNAME: 'buhuchet_local_bot',
    };
    expect(
      loadConfig({ ...base, ...bot, TELEGRAM_API_BASE: 'http://localhost:8091' }).TELEGRAM_API_BASE,
    ).toBe('http://localhost:8091');
    expect(loadConfig({ ...base, ...bot }).TELEGRAM_API_BASE).toBeUndefined();
    expect(() => loadConfig({ ...base, ...bot, TELEGRAM_API_BASE: 'не адрес' })).toThrow(
      /TELEGRAM_API_BASE/,
    );
    const stand = {
      ...base,
      APP_ENV: 'staging',
      APP_BASE_URL: 'https://test.buhuchet.kg',
      CRON_SECRET: 's'.repeat(32),
    };
    const secret = 'w'.repeat(32);
    const own = { TELEGRAM_BOT_USERNAME: 'buhuchet_test_bot' };
    expect(() =>
      loadConfig({
        ...stand,
        ...bot,
        TELEGRAM_WEBHOOK_SECRET: secret,
        TELEGRAM_API_BASE: 'http://localhost:8091',
      }),
    ).toThrow(/TELEGRAM_API_BASE/);
    // Секрет из .env.example и короткий секрет на стенде не подходят.
    expect(() => loadConfig({ ...stand, ...bot })).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
    expect(() =>
      loadConfig({ ...stand, ...bot, TELEGRAM_WEBHOOK_SECRET: 'short-secret-0000' }),
    ).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
    expect(
      loadConfig({ ...stand, ...bot, ...own, TELEGRAM_WEBHOOK_SECRET: secret })
        .TELEGRAM_WEBHOOK_SECRET,
    ).toBe(secret);
    // Поддельные токен и имя бота из .env.example на стенде тоже не подходят.
    expect(() =>
      loadConfig({
        ...stand,
        ...bot,
        ...own,
        TELEGRAM_WEBHOOK_SECRET: secret,
        TELEGRAM_BOT_TOKEN: '100000001:local-fake-bot-token-change-me-0000',
      }),
    ).toThrow(/TELEGRAM_BOT_TOKEN/);
    expect(() => loadConfig({ ...stand, ...bot, TELEGRAM_WEBHOOK_SECRET: secret })).toThrow(
      /TELEGRAM_BOT_USERNAME/,
    );
    expect(() =>
      loadConfig({
        ...stand,
        ...bot,
        TELEGRAM_WEBHOOK_SECRET: secret,
        TELEGRAM_BOT_USERNAME: 'Buhuchet_Local_Bot',
      }),
    ).toThrow(/TELEGRAM_BOT_USERNAME/);
  });

  it('S3_FORCE_PATH_STYLE понимает false и 0, регистр и пробелы не важны', () => {
    expect(loadConfig({ ...base, S3_FORCE_PATH_STYLE: 'false' }).S3_FORCE_PATH_STYLE).toBe(false);
    expect(loadConfig({ ...base, S3_FORCE_PATH_STYLE: '0' }).S3_FORCE_PATH_STYLE).toBe(false);
    expect(loadConfig({ ...base, S3_FORCE_PATH_STYLE: ' True\n' }).S3_FORCE_PATH_STYLE).toBe(true);
    expect(() => loadConfig({ ...base, S3_FORCE_PATH_STYLE: 'да' })).toThrow(ConfigError);
  });

  it('ключи Google Диска: верные читаются, неверные и пустые — как не заданы (сайт стартует)', () => {
    const keys = {
      GOOGLE_PICKER_CLIENT_ID: ' 123456789012-abc123.apps.googleusercontent.com ',
      GOOGLE_PICKER_API_KEY: `AIza${'A1_-'.repeat(8)}xyz`,
      GOOGLE_PICKER_APP_ID: '123456789012',
    };
    expect(loadConfig({ ...base, ...keys })).toMatchObject({
      GOOGLE_PICKER_CLIENT_ID: '123456789012-abc123.apps.googleusercontent.com',
      GOOGLE_PICKER_API_KEY: keys.GOOGLE_PICKER_API_KEY,
      GOOGLE_PICKER_APP_ID: '123456789012',
    });
    const bad = loadConfig({
      ...base,
      GOOGLE_PICKER_CLIENT_ID: 'GOCSPX-secret',
      GOOGLE_PICKER_API_KEY: '',
      GOOGLE_PICKER_APP_ID: 'buhuchet-517114',
    });
    expect(bad.GOOGLE_PICKER_CLIENT_ID).toBeUndefined();
    expect(bad.GOOGLE_PICKER_API_KEY).toBeUndefined();
    expect(bad.GOOGLE_PICKER_APP_ID).toBeUndefined();
  });

  it('ключи Google Диска: кавычки вокруг снимаются; что не так — только имена, без значений', () => {
    const quoted = loadConfig({
      ...base,
      GOOGLE_PICKER_CLIENT_ID: '"123456789012-abc123.apps.googleusercontent.com"',
      GOOGLE_PICKER_APP_ID: " '123456789012' ",
    });
    expect(quoted.GOOGLE_PICKER_CLIENT_ID).toBe('123456789012-abc123.apps.googleusercontent.com');
    expect(quoted.GOOGLE_PICKER_APP_ID).toBe('123456789012');
    const issues = googlePickerEnvIssues({
      GOOGLE_PICKER_CLIENT_ID: '"123456789012-abc123.apps.googleusercontent.com"',
      GOOGLE_PICKER_API_KEY: ' ',
      GOOGLE_PICKER_APP_ID: 'buhuchet-517114',
    });
    expect(issues).toEqual([
      { name: 'GOOGLE_PICKER_API_KEY', problem: 'missing' },
      { name: 'GOOGLE_PICKER_APP_ID', problem: 'format' },
    ]);
    expect(JSON.stringify(issues)).not.toContain('buhuchet-517114');
    expect(
      googlePickerEnvIssues({
        GOOGLE_PICKER_CLIENT_ID: "'123456789012-abc123.apps.googleusercontent.com'",
        GOOGLE_PICKER_API_KEY: `AIza${'A1_-'.repeat(8)}xyz`,
        GOOGLE_PICKER_APP_ID: '123456789012',
      }),
    ).toEqual([]);
    expect(googlePickerEnvIssues({ GOOGLE_PICKER_APP_ID: '""' })).toContainEqual({
      name: 'GOOGLE_PICKER_APP_ID',
      problem: 'format',
    });
  });
});

describe('пароль демо-сотрудников', () => {
  const db = { APP_ENV: 'local', DATABASE_URL: base.DATABASE_URL };

  it('локально может быть простым', () => {
    expect(loadDatabaseConfig({ ...db, DEMO_PASSWORD: 'demo' }).DEMO_PASSWORD).toBe('demo');
  });

  it('на стенде — от 12 символов и не из .env.example', () => {
    for (const DEMO_PASSWORD of ['demo', 'short-one']) {
      expect(() => loadDatabaseConfig({ ...db, APP_ENV: 'staging', DEMO_PASSWORD })).toThrow(
        /DEMO_PASSWORD/,
      );
    }
    expect(
      loadDatabaseConfig({ ...db, APP_ENV: 'staging', DEMO_PASSWORD: 'stend-demo-2026-x' })
        .DEMO_PASSWORD,
    ).toBe('stend-demo-2026-x');
  });

  it('на рабочем сайте не задаётся — ни для наполнения, ни для приложения', () => {
    const prod = { APP_ENV: 'production', DEMO_PASSWORD: 'stend-demo-2026-x' };
    expect(() => loadDatabaseConfig({ ...db, ...prod })).toThrow(/DEMO_PASSWORD/);
    expect(() => loadConfig({ ...base, ...prod, CRON_SECRET: 'x'.repeat(40) })).toThrow(
      /DEMO_PASSWORD/,
    );
  });
});

describe('администратор платформы для наполнения', () => {
  const db = { APP_ENV: 'staging', DATABASE_URL: base.DATABASE_URL };

  it('логин приводится к нижнему регистру, пароль — от 8 символов', () => {
    const config = loadDatabaseConfig({
      ...db,
      PLATFORM_ADMIN_LOGIN: ' KutmanAmin ',
      PLATFORM_ADMIN_PASSWORD: '12345678',
    });
    expect(config.PLATFORM_ADMIN_LOGIN).toBe('kutmanamin');
    expect(config.PLATFORM_ADMIN_PASSWORD).toBe('12345678');
    expect(() =>
      loadDatabaseConfig({
        ...db,
        PLATFORM_ADMIN_LOGIN: 'admin',
        PLATFORM_ADMIN_PASSWORD: '1234567',
      }),
    ).toThrow(/PLATFORM_ADMIN_PASSWORD/);
    // Перевод строки, вставленный в секрет, — ошибка, а не пароль, который нельзя набрать.
    expect(() =>
      loadDatabaseConfig({
        ...db,
        PLATFORM_ADMIN_LOGIN: 'admin',
        PLATFORM_ADMIN_PASSWORD: '12345678\n',
      }),
    ).toThrow(/PLATFORM_ADMIN_PASSWORD/);
    expect(() =>
      loadDatabaseConfig({
        ...db,
        PLATFORM_ADMIN_LOGIN: 'а б',
        PLATFORM_ADMIN_PASSWORD: '12345678',
      }),
    ).toThrow(/PLATFORM_ADMIN_LOGIN/);
  });

  it('логин и пароль задаются вместе; пустые значения — «не задано»', () => {
    expect(() => loadDatabaseConfig({ ...db, PLATFORM_ADMIN_LOGIN: 'admin' })).toThrow(
      /PLATFORM_ADMIN_PASSWORD/,
    );
    expect(() => loadDatabaseConfig({ ...db, PLATFORM_ADMIN_PASSWORD: '12345678' })).toThrow(
      /PLATFORM_ADMIN_LOGIN/,
    );
    const empty = loadDatabaseConfig({
      ...db,
      PLATFORM_ADMIN_LOGIN: '',
      PLATFORM_ADMIN_PASSWORD: '',
    });
    expect(empty.PLATFORM_ADMIN_LOGIN).toBeUndefined();
  });

  it('на рабочем сайте не задаётся', () => {
    const prod = { ...db, APP_ENV: 'production' };
    expect(() =>
      loadDatabaseConfig({
        ...prod,
        PLATFORM_ADMIN_LOGIN: 'admin',
        PLATFORM_ADMIN_PASSWORD: '12345678',
      }),
    ).toThrow(/PLATFORM_ADMIN_LOGIN/);
    expect(loadDatabaseConfig(prod).PLATFORM_ADMIN_LOGIN).toBeUndefined();
  });

  it('сайту не нужен: в настройках приложения его нет', () => {
    const config = loadConfig({
      ...base,
      PLATFORM_ADMIN_LOGIN: 'admin',
      PLATFORM_ADMIN_PASSWORD: '12345678',
    }) as Record<string, unknown>;
    expect(config.PLATFORM_ADMIN_PASSWORD).toBeUndefined();
  });
});

describe('сертификат сервера базы', () => {
  const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
  const dbEnv = { APP_ENV: 'test', DATABASE_URL: 'postgres://x' };

  it('не задан — соединение как в адресе', () => {
    expect(loadDatabaseConfig(dbEnv).DATABASE_CA_CERT).toBeUndefined();
    expect(loadDatabaseConfig({ ...dbEnv, DATABASE_CA_CERT: '' }).DATABASE_CA_CERT).toBeUndefined();
  });

  it('PEM принимается и с переводами строк, и одной строкой с «\\n»', () => {
    expect(loadDatabaseConfig({ ...dbEnv, DATABASE_CA_CERT: `${pem}\n` }).DATABASE_CA_CERT).toBe(
      pem,
    );
    const oneLine = pem.replaceAll('\n', '\\n');
    expect(loadDatabaseConfig({ ...dbEnv, DATABASE_CA_CERT: oneLine }).DATABASE_CA_CERT).toBe(pem);
  });

  it('не сертификат — ошибка настройки', () => {
    expect(() => loadDatabaseConfig({ ...dbEnv, DATABASE_CA_CERT: 'abc' })).toThrow(
      /DATABASE_CA_CERT/,
    );
  });
});

describe('частичные конфигурации', () => {
  it('база и хранилище читаются по отдельности', () => {
    expect(
      loadDatabaseConfig({ APP_ENV: 'test', DATABASE_URL: 'postgres://x' }).DATABASE_POOL_MAX,
    ).toBe(6);
    expect(loadStorageConfig(base).S3_REGION).toBe('us-east-1');
    expect(() => loadStorageConfig({})).toThrow(ConfigError);
  });

  it('ключи и регион S3 без пробелов и перевода строки по краям (вставка копированием)', () => {
    const cfg = loadStorageConfig({
      ...base,
      S3_REGION: ' eu-west-1\n',
      S3_ACCESS_KEY_ID: 'key\n',
      S3_SECRET_ACCESS_KEY: '  secret \r\n',
    });
    expect(cfg.S3_REGION).toBe('eu-west-1');
    expect(cfg.S3_ACCESS_KEY_ID).toBe('key');
    expect(cfg.S3_SECRET_ACCESS_KEY).toBe('secret');
    expect(() => loadStorageConfig({ ...base, S3_SECRET_ACCESS_KEY: ' \n' })).toThrow(ConfigError);
  });

  it('признаки наличия окружения', () => {
    expect(hasStorageEnv(base)).toBe(true);
    expect(hasStorageEnv({})).toBe(false);
    expect(hasDatabaseEnv({ DATABASE_URL: 'a', DATABASE_ADMIN_URL: 'b' })).toBe(true);
    expect(hasDatabaseEnv({ DATABASE_URL: 'a' })).toBe(false);
    expect(integrationTestsRequired({ REQUIRE_INTEGRATION_TESTS: '1' })).toBe(true);
    expect(integrationTestsRequired({})).toBe(false);
  });
});

describe('временный пароль для db:create-admin без вывода пароля', () => {
  it('не задан или пустой — команда придумывает пароль сама', () => {
    expect(loadAdminPasswordConfig({}).ADMIN_TEMP_PASSWORD).toBeUndefined();
    expect(
      loadAdminPasswordConfig({ ADMIN_TEMP_PASSWORD: '' }).ADMIN_TEMP_PASSWORD,
    ).toBeUndefined();
  });

  it('от 8 символов, без пробелов и переводов строки по краям', () => {
    expect(loadAdminPasswordConfig({ ADMIN_TEMP_PASSWORD: '12345678' }).ADMIN_TEMP_PASSWORD).toBe(
      '12345678',
    );
    expect(() => loadAdminPasswordConfig({ ADMIN_TEMP_PASSWORD: '1234567' })).toThrow(
      /ADMIN_TEMP_PASSWORD/,
    );
    expect(() => loadAdminPasswordConfig({ ADMIN_TEMP_PASSWORD: '12345678\n' })).toThrow(
      /ADMIN_TEMP_PASSWORD/,
    );
  });

  it('значение пароля в текст ошибки не попадает', () => {
    try {
      loadAdminPasswordConfig({ ADMIN_TEMP_PASSWORD: ' secret-pass ' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(String(error)).not.toContain('secret-pass');
    }
  });
});
