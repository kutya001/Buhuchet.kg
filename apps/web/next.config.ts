import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { WELL_KNOWN_REWRITES } from './src/ai/well-known';
import {
  AI_CONNECT_HEADERS,
  AI_CONNECT_PATH,
  DEMO_HEADERS,
  DEMO_PATHS,
  DLINK_HEADERS,
  DLINK_PATH,
  LEAD_DOCS_HEADERS,
  LEAD_DOCS_PATH,
  SECURITY_HEADERS,
  SETPASS_HEADERS,
  SETPASS_PATH,
  SITE_PAGES,
} from './src/site-headers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PNPM = '../../node_modules/.pnpm';

// Локально настройки лежат в корневом .env (как у пакетов); на Vercel и в Docker — в окружении.
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const config: NextConfig = {
  // Один и тот же Next.js запускается на Vercel и в Docker на VPS.
  output: 'standalone',
  outputFileTracingRoot: root,
  poweredByHeader: false,
  // Картинки сайт отдаёт как есть: `next/image` не используется. Маршрут оптимизации `/_next/image`
  // включён в Next.js по умолчанию и без входа скачивает, разбирает и складывает на диск картинки сайта.
  // `unoptimized` отключает его там, где маршрут обслуживает сам Next.js (Docker на VPS, `pnpm dev`): 404.
  // На Vercel маршрут обслуживает служба площадки, и `unoptimized` её не выключает (замер на стенде 07.12.2026).
  // Пустой список `localPatterns` Next.js дополняет до «только картинки из сборки» (`/_next/static/media/**`),
  // которых у сайта нет: файлы из `public` и адреса API под него не подходят. Что служба площадки этот список
  // применяет — ожидается по коду её адаптера и проверяется запросом к стенду после выкладки
  // (docs/decisions.md п. О-86).
  images: { unoptimized: true, localPatterns: [] },
  // `next dev` с версии 16.5.0 сам пишет в рабочую папку файл `apps/web/AGENTS.md`: «правила для ИИ-агентов»
  // и просьбу выполнять напоминания об обновлении Next.js. Правила агентам у нас дают только свои CLAUDE.md
  // и скиллы, обновления приходят только через Dependabot — отключено (docs/decisions.md п. О-87).
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      { source: SITE_PAGES, headers: SECURITY_HEADERS },
      ...DEMO_PATHS.map((source) => ({ source, headers: DEMO_HEADERS })),
      { source: SETPASS_PATH, headers: SETPASS_HEADERS },
      { source: DLINK_PATH, headers: DLINK_HEADERS },
      { source: LEAD_DOCS_PATH, headers: LEAD_DOCS_HEADERS },
      { source: AI_CONNECT_PATH, headers: AI_CONNECT_HEADERS },
    ];
  },
  async rewrites() {
    return [{ source: '/demo', destination: '/demo.html' }, ...WELL_KNOWN_REWRITES];
  },
  // Типы сайта проверяет задание «check» (`pnpm typecheck`) — без него PR не сливается. Второй раз то же в
  // `next build` с модулем «Учёт» занимало 4,6 ГБ и роняло сборку образов и стенда по памяти
  // (docs/decisions.md п. О-128).
  typescript: { ignoreBuildErrors: true },
  reactStrictMode: true,
  transpilePackages: [
    '@buhuchet/api',
    '@buhuchet/adapters',
    '@buhuchet/db',
    '@buhuchet/domain',
    '@buhuchet/shared',
    '@buhuchet/ui',
  ],
  serverExternalPackages: [
    'pino',
    'postgres',
    '@aws-sdk/client-s3',
    '@aws-sdk/s3-request-presigner',
    // «Из свидетельства и выписки» (задача 2.17): чтение PDF и распознавание сканов на сервере.
    'pdfjs-dist',
    'tesseract.js',
    '@tesseract.js-data/rus',
    '@tesseract.js-data/kir',
    // Разборщик SQL консоли «Витрины данных» (доработки 27.11.2026, П2): грузит wasm по пути.
    'libpg-query',
  ],
  // Распознаватель сканов запускает свой поток из файла и загружает wasm и языковые данные по пути —
  // сборка их сама не находит, а образ web содержит только найденное. Ключ — путь маршрута API
  // (квадратные скобки экранированы: ключ — шаблон). Ядро — без вариантов «.wasm.js» для браузера.
  outputFileTracingIncludes: {
    '/api/\\[\\[...route\\]\\]': [
      `${PNPM}/tesseract.js@*/node_modules/tesseract.js/{package.json,src/**/*}`,
      `${PNPM}/tesseract.js@*/node_modules/{bmp-js,is-url,regenerator-runtime,wasm-feature-detect}/**/*`,
      `${PNPM}/tesseract.js@*/node_modules/tesseract.js-core/{package.json,index.js,tesseract-core{,-simd,-relaxedsimd}{,-lstm}.{js,wasm}}`,
      `${PNPM}/@tesseract.js-data+{rus,kir}@*/node_modules/@tesseract.js-data/*/{package.json,index.js,4.0.0_best_int/*}`,
      `${PNPM}/pdfjs-dist@*/node_modules/pdfjs-dist/legacy/build/{pdf,pdf.worker}.mjs`,
      `${PNPM}/libpg-query@*/node_modules/libpg-query/{package.json,wasm/index.cjs,wasm/libpg-query.{js,wasm}}`,
      // Данные «Технической документации» (scripts/build-techdocs.mjs): API читает их с диска.
      './techdocs/*',
    ],
  },
  // Быстрые (менее точные) языковые данные, на которые указывают сами пакеты языков, не нужны. Пакеты
  // языков попадают и в следы страниц (общий серверный код с API), поэтому ключ — все маршруты.
  outputFileTracingExcludes: {
    '**': [`${PNPM}/@tesseract.js-data+*/node_modules/@tesseract.js-data/*/4.0.0/**`],
  },
};

export default config;
