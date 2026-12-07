#!/usr/bin/env node
// Порог размера скрипта сайта (аудит 06.12, Н-59): после `next build` проверяет части скрипта
// в apps/web/.next/static/chunks. Запускается в конце сборки сайта (`pnpm --filter @buhuchet/web build`),
// поэтому сборка в docker-e2e у PR красная, если часть скрипта или весь скрипт выросли за порог.
//
// Размер — после сжатия gzip, как его получает браузер. Пороги взяты с запасом от сборки 07.12.2026:
// крупнейшая часть 159 КБ (zod и схемы shared, общие для программы), всего 1,53 МБ.
// Порог превышен — сначала искать, что попало в общую часть (словарь по умолчанию, целый модуль через
// общий index.ts, библиотека без `sideEffects: false`), и только потом поднимать порог с записью в
// docs/decisions.md (п. Э-4).
//
// На Vercel с Next.js 16.5 сборку раскладывает его переходник («Applying modifyConfig from Vercel»,
// «Running onBuildComplete from Vercel»), и папки apps/web/.next/static/chunks после `next build` там нет
// (выкладка стенда после #427, 07.12.2026). Где переходник держит части скрипта, проверка ищет по списку;
// не нашла — на Vercel пишет предупреждение с содержимым .next и не останавливает выкладку: порог у каждого PR
// проверяет сборка в docker-e2e (docs/typical-mistakes.md № 129).
//
// Запуск: node scripts/check-bundle-size.mjs [папка частей скрипта].

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const CHUNKS_DIR = 'apps/web/.next/static/chunks';
/** Где ещё могут лежать части скрипта после переходника Vercel (выход сборки Vercel — .vercel/output). */
export const VERCEL_CHUNKS_DIRS = [
  'apps/web/.vercel/output/static/_next/static/chunks',
  '.vercel/output/static/_next/static/chunks',
];
/** Одна часть скрипта, байт после gzip. */
export const MAX_CHUNK_GZIP = 200_000;
/** Все части вместе, байт после gzip. */
export const MAX_TOTAL_GZIP = 1_900_000;

/** Все файлы .js в папке и вложенных папках. */
export function chunkFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.js'))
    .sort();
}

/** Размеры частей: [{ file, bytes, gzip }], крупные первыми. */
export function measure(dir) {
  return chunkFiles(dir)
    .map((file) => {
      const body = readFileSync(path.join(dir, file));
      return { file, bytes: body.length, gzip: gzipSync(body).length };
    })
    .sort((a, b) => b.gzip - a.gzip);
}

/** Первая существующая папка из списка (пути — от `root`); `null` — ни одной нет. */
export function findChunksDir(root, candidates, exists = existsSync) {
  for (const c of candidates) {
    const dir = path.resolve(root, c);
    if (exists(dir)) return dir;
  }
  return null;
}

/** Что делать, если папки частей скрипта нет: на Vercel — предупредить, иначе (CI, Docker) — ошибка. */
export function missingDirOutcome(env, explicitDir) {
  return env.VERCEL && !explicitDir ? 'warn' : 'fail';
}

/** Нарушения порогов — пустой список, если всё в пределах. */
export function overLimits(sizes, limits = { chunk: MAX_CHUNK_GZIP, total: MAX_TOTAL_GZIP }) {
  const problems = [];
  for (const s of sizes) {
    if (s.gzip > limits.chunk) {
      problems.push(
        `${s.file}: ${kb(s.gzip)} после gzip — больше порога ${kb(limits.chunk)} на одну часть`,
      );
    }
  }
  const total = sizes.reduce((sum, s) => sum + s.gzip, 0);
  if (total > limits.total) {
    problems.push(`всего ${kb(total)} после gzip — больше порога ${kb(limits.total)}`);
  }
  return problems;
}

const kb = (n) => `${Math.round(n / 1000)} КБ`;

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const explicitDir = process.argv[2];
  const candidates = explicitDir
    ? [path.resolve(explicitDir)]
    : [CHUNKS_DIR, ...VERCEL_CHUNKS_DIRS];
  const dir = findChunksDir(root, candidates);
  if (dir === null) {
    const where = candidates.map((c) => path.resolve(root, c)).join(', ');
    if (missingDirOutcome(process.env, explicitDir) === 'warn') {
      const dist = path.join(root, 'apps/web/.next');
      const seen = existsSync(dist) ? readdirSync(dist).join(', ') : 'папки нет';
      console.warn(
        `check-bundle-size: на Vercel частей скрипта нет ни в одной из папок (${where}); в apps/web/.next: ${seen}. ` +
          'Порог не проверен здесь — его проверяет сборка в docker-e2e у PR (Н-59, typical-mistakes № 129).',
      );
      return;
    }
    console.error(`check-bundle-size: нет папки частей скрипта (${where}) — сначала next build`);
    process.exit(1);
  }
  const sizes = measure(dir);
  if (sizes.length === 0) {
    console.error(`check-bundle-size: в ${dir} нет частей скрипта — сборка не прошла?`);
    process.exit(1);
  }
  const total = sizes.reduce((sum, s) => sum + s.gzip, 0);
  console.log(
    `check-bundle-size: ${sizes.length} частей, всего ${kb(total)} после gzip; крупнейшие: ` +
      sizes
        .slice(0, 3)
        .map((s) => `${s.file} ${kb(s.gzip)}`)
        .join(', '),
  );
  const problems = overLimits(sizes);
  if (problems.length > 0) {
    console.error(
      'check-bundle-size: скрипт сайта больше порога (Н-59):\n- ' + problems.join('\n- '),
    );
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
