import { defineConfig, devices } from '@playwright/test';
import { welcomeSeenState } from './page-help';

const DESKTOP = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
const MOBILE = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } };
/**
 * Файлы тестов — только `e2e/<имя>.spec.ts`, без подпапок: столько же видит раскладка по машинам CI
 * (scripts/e2e-shard.mjs), иначе тест в подпапке шёл бы локально, а в CI — никогда (аудит 06.12, Н-74).
 * Другие имена ловит `pnpm check:e2e-list`.
 */
const SPEC = /[\\/]e2e[\\/][^\\/]+\.spec\.ts$/;
/** Тесты, которые меняют общую запись демо-организации. */
const SHARED = /[\\/]e2e[\\/][^\\/]+\.shared\.spec\.ts$/;

/**
 * Имя запуска для отчётов. В CI машина запускает Playwright трижды подряд со своим списком файлов
 * (`.github/workflows/ci.yml`, scripts/e2e-shard.mjs):
 * у каждого запуска свои папки, иначе следующий запуск стирает отчёт и следы предыдущего.
 */
const RUN = process.env.E2E_RUN ?? 'all';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

// Сквозные тесты идут против уже запущенного приложения: в CI — docker-compose (как на VPS),
// локально — `pnpm dev` или `docker compose --profile app up`. Адрес — E2E_BASE_URL.
export default defineConfig({
  testDir: '.',
  testMatch: SPEC,
  outputDir: `../test-results/${RUN}`,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // Вторая попытка в CI — чтобы отличить «падает всегда» от «падает через раз»; тест, прошедший только
  // со второй попытки, всё равно красит машину и docker-e2e (scripts/e2e-summary.mjs; аудит 06.12, Н-65).
  retries: process.env.CI ? 1 : 0,
  // В CI ещё и json: по нему scripts/e2e-summary.mjs пишет сводку прогона — что упало, что прошло только
  // со второй попытки и что не запускалось (docs/typical-mistakes.md № 10, 18).
  reporter: process.env.CI
    ? [
        ['github'],
        ['html', { outputFolder: `../playwright-report/${RUN}`, open: 'never' }],
        ['json', { outputFile: `../playwright-report/${RUN}.json` }],
      ]
    : 'list',
  use: {
    baseURL: BASE_URL,
    // «Добро пожаловать» страницы контрагента у всех тестов уже видено (e2e/page-help.ts).
    storageState: welcomeSeenState(BASE_URL),
    locale: 'ru-RU',
    timezoneId: 'Asia/Bishkek',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Подделка Telegram Bot API (fake-telegram.ts): бот сайта из .env.example шлёт сообщения ей.
  webServer: {
    command: 'node fake-telegram.ts',
    url: 'http://127.0.0.1:8091/health',
    reuseExistingServer: true,
    stdout: 'ignore',
  },
  // Каждый пункт приёмки проверяется на ПК (1280 px) и телефоне (390 px). Тесты, которые меняют общую
  // запись демо-организации (учётная политика, адрес страницы, настройки), — в файлах *.shared.spec.ts:
  // они идут после всех остальных и по одному (сначала ПК, потом телефон), чтобы выключенный на время
  // модуль не попал в чужую проверку меню или прав.
  projects: [
    { name: 'desktop', use: DESKTOP, testIgnore: SHARED },
    { name: 'mobile', use: MOBILE, testIgnore: SHARED },
    {
      name: 'desktop-shared',
      use: DESKTOP,
      testMatch: SHARED,
      dependencies: ['desktop', 'mobile'],
    },
    { name: 'mobile-shared', use: MOBILE, testMatch: SHARED, dependencies: ['desktop-shared'] },
  ],
});
