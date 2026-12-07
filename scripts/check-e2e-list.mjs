// Сквозные тесты загружаются: Playwright собирает список тестов (без браузера, сайта и базы).
// Ловит до CI то, что раньше находили только сквозные тесты через полчаса: пропавший при слиянии
// помощник, неверный импорт, повтор названия теста (docs/typical-mistakes.md № 16, 17; п. О-53).
// Типы папки e2e/ проверяет `pnpm typecheck` (`typecheck:e2e`).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Тест — только `e2e/<имя>.spec.ts`: раскладка по машинам CI (scripts/e2e-shard.mjs) и testMatch конфига
// видят только их. Файл с другим именем или в подпапке не шёл бы в CI никогда (аудит 06.12, Н-74).
const TEST_LIKE = /\.(spec|test)\.[cm]?[jt]sx?$/;
const stray = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (
      TEST_LIKE.test(entry.name) &&
      !(dir === join(ROOT, 'e2e') && entry.name.endsWith('.spec.ts'))
    )
      stray.push(relative(ROOT, path));
  }
};
walk(join(ROOT, 'e2e'));
if (stray.length) {
  console.error(
    `Сквозной тест — только e2e/<имя>.spec.ts, без подпапок (иначе он не идёт в CI): ${stray.join(', ')}.`,
  );
  process.exit(1);
}
const res = spawnSync(
  'pnpm',
  ['-s', 'exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', '--list'],
  { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' },
);
const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
const total = out.split('\n').find((l) => l.startsWith('Total:'));
if (res.status !== 0 || !total) {
  process.stderr.write(out.split('\n').slice(-60).join('\n'));
  console.error('\nСквозные тесты не загружаются — исправьте ошибку выше (pnpm test:e2e --list).');
  process.exit(1);
}
console.log(`Сквозные тесты загружаются: ${total.replace('Total:', '').trim()}.`);
