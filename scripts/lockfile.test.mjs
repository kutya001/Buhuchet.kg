import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Уязвимость, которую Dependabot исправить не может (исправленной версии нет в цепочке зависимостей),
// делает красным каждый его запуск, а после 15 красных запусков он перестаёт запускаться по расписанию
// (docs/decisions.md п. О-77, docs/typical-mistakes.md № 98). Такие версии заменяем сами — `overrides`
// в pnpm-workspace.yaml; тест не даёт замене пропасть незаметно.

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

/** Версии пакета, записанные в pnpm-lock.yaml (ключи раздела `packages:` — «  имя@версия:»). */
function lockedVersions(name) {
  const found = new Set();
  for (const line of read('pnpm-lock.yaml').split(/\r?\n/)) {
    const m = /^ {2}'?([^\s'(]+)@(\d+\.\d+\.\d+[^\s'(:]*)'?:\s*$/.exec(line);
    if (m && m[1] === name) found.add(m[2]);
  }
  return [...found];
}

const older = (version, major, minor) => {
  const [a, b] = version.split('.').map(Number);
  return a < major || (a === major && b < minor);
};

test('разбор lock-файла находит версии пакета', () => {
  // Без этой проверки тест ниже был бы зелёным и при пустом списке (сменился вид lock-файла).
  assert.ok(lockedVersions('esbuild').length > 0, 'в pnpm-lock.yaml не найден esbuild');
  // Имя с областью pnpm пишет в кавычках — разбор должен читать и такие ключи (тест про @esbuild-kit ниже).
  assert.ok(lockedVersions('@types/node').length > 0, 'в pnpm-lock.yaml не найден @types/node');
});

test('в lock-файле нет esbuild младше 0.25 (GHSA-67mh-4wv8-2f99): замена для @esbuild-kit на месте', () => {
  // esbuild 0.18 приходит только через drizzle-kit → @esbuild-kit/esm-loader → @esbuild-kit/core-utils.
  assert.deepEqual(
    lockedVersions('esbuild').filter((v) => older(v, 0, 25)),
    [],
    'вернулся старый esbuild: проверь overrides в pnpm-workspace.yaml (docs/decisions.md п. О-77)',
  );
});

test('замена esbuild для @esbuild-kit не осталась лишней', () => {
  // drizzle-kit перестал тянуть @esbuild-kit — строку overrides пора убрать.
  const override = /^\s*["']?@esbuild-kit\/core-utils>esbuild["']?\s*:/m.test(
    read('pnpm-workspace.yaml'),
  );
  const used = lockedVersions('@esbuild-kit/core-utils').length > 0;
  assert.equal(
    override,
    used,
    'overrides для @esbuild-kit и lock-файл расходятся (docs/decisions.md п. О-77)',
  );
});

test('в lock-файле нет vite младше 8.3.7 (GHSA-p4f5-76q4-ffq7): vite в корне на месте', () => {
  // vite приходит только как peer у vitest (auto-install-peers): `pnpm update` и Dependabot его не
  // поднимают (security_update_not_possible, 19.12.2026). Поэтому vite записан в devDependencies корня —
  // по нему pnpm решает peer у vitest во всех пакетах (docs/decisions.md п. О-104). Убрать строку из
  // корня можно, когда Dependabot начнёт поднимать vite сам (vitest перестанет брать его как peer).
  const patchOlder = (version) => {
    const [a, b, c] = version.split('.').map((x) => Number.parseInt(x, 10));
    return a < 8 || (a === 8 && (b < 3 || (b === 3 && c < 7)));
  };
  const versions = lockedVersions('vite');
  assert.ok(versions.length > 0, 'в pnpm-lock.yaml не найден vite');
  assert.deepEqual(
    versions.filter(patchOlder),
    [],
    'вернулся уязвимый vite: проверь строку vite в devDependencies корня (docs/decisions.md п. О-104)',
  );
  const root = JSON.parse(read('package.json'));
  assert.ok(
    root.devDependencies?.vite,
    'в devDependencies корня нет vite (docs/decisions.md п. О-104)',
  );
});

test('разборщик SQL — libpg-query 17: старшая версия пакета — это версия PostgreSQL', () => {
  // 18.x — разборщик PostgreSQL 18, а не обновление (docs/decisions.md п. О-68, О-78): Dependabot его
  // предлагает как обычную старшую версию, и CI с ним зелёный.
  const versions = lockedVersions('libpg-query');
  assert.ok(versions.length > 0, 'в pnpm-lock.yaml не найден libpg-query');
  assert.deepEqual(
    versions.filter((v) => !v.startsWith('17.')),
    [],
    'libpg-query не 17.x: версию разборщика меняют решением, а не PR Dependabot (docs/decisions.md п. О-78)',
  );
});

test('драйвер базы — postgres 3: переход на 4 — отдельной задачей с проверкой на стенде', () => {
  // CI с postgres 4 зелёный, но путь рабочего сайта (пул Supabase, TLS) он не проверяет
  // (docs/decisions.md п. О-78). Тест убрать вместе со строкой ignore в .github/dependabot.yml.
  const versions = lockedVersions('postgres');
  assert.ok(versions.length > 0, 'в pnpm-lock.yaml не найден postgres');
  assert.deepEqual(
    versions.filter((v) => !v.startsWith('3.')),
    [],
    'postgres не 3.x: старшую версию драйвера берём отдельной задачей (docs/decisions.md п. О-78)',
  );
});

test('hono — 4: переход на 5 — отдельной задачей с проверкой на стенде', () => {
  // На hono построен весь API; старшую версию берут вместе с @hono/zod-openapi и @hono/node-server
  // (docs/decisions.md п. О-108). Тест убрать вместе со строкой ignore в .github/dependabot.yml.
  const versions = lockedVersions('hono');
  assert.ok(versions.length > 0, 'в pnpm-lock.yaml не найден hono');
  assert.deepEqual(
    versions.filter((v) => !v.startsWith('4.')),
    [],
    'hono не 4.x: старшую версию берём отдельной задачей (docs/decisions.md п. О-108)',
  );
});

test('редактор SQL — по одной версии @codemirror/state и @codemirror/view', () => {
  // С двумя копиями части CodeMirror не узнают друг друга, и редактор «Витрины данных» не собирается:
  // сквозные тесты упадут, а этот тест назовёт причину одной строкой. Лечится `pnpm dedupe`
  // (скилл dependabot-review, п. 2).
  for (const name of ['@codemirror/state', '@codemirror/view']) {
    const versions = lockedVersions(name);
    assert.equal(
      versions.length,
      1,
      `${name}: в pnpm-lock.yaml версий — ${versions.length} (${versions.join(', ')}), нужна одна: pnpm dedupe`,
    );
  }
});
