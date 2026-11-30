import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildTechDocs, sourceVersion, withProductSections } from './build-techdocs.mjs';

// Данные «Технической документации» собираются по исходникам этого репозитория скриптом прототипа
// (spec/prototype/db/api_snapshot.py). Тест сверяет, что сборка даёт то, что читает сайт: описание API
// с методами и их таблицами, описание базы и страницу схемы с местом для встраивания данных.

test('сборка: снимок API по исходникам продукта, описание базы и страница схемы', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'techdocs-test-'));
  try {
    const made = buildTechDocs(dir);
    assert.equal(made.source, 'repo', `снимок не собран: ${made.note}`);

    const api = JSON.parse(readFileSync(path.join(dir, 'api.json'), 'utf8'));
    assert.ok(api.methods.length > 400, `методов: ${api.methods.length}`);
    assert.equal(api.meta.methods, api.methods.length);
    assert.match(api.meta.repo, /^[\w.-]+\/[\w.-]+$/);
    assert.match(api.meta.date, /^\d{4}-\d{2}-\d{2}$/);
    for (const key of ['sections', 'views', 'fns', 'schemas', 'sql']) {
      assert.ok(key in api, `в снимке нет раздела ${key}`);
    }

    // Список учётных записей Админки читает пользователей через представление и ничего не меняет.
    const users = api.methods.find((m) => m.id === 'GET /admin/users');
    assert.ok(users, 'в снимке нет GET /admin/users');
    assert.equal(users.acc, 'admin');
    assert.ok(users.r.includes('users'));
    assert.deepEqual(users.w, []);
    assert.ok(
      users.q.every((i) => api.sql[i]),
      'запрос метода указывает мимо списка SQL',
    );
    assert.ok(users.code.some((c) => c.file.startsWith('packages/api/src/modules/admin/')));

    // Сам модуль тоже описан: его методы доступны только администратору платформы.
    const own = api.methods.filter((m) => m.p.startsWith('/admin/tech-docs'));
    assert.ok(own.length >= 8, `методов модуля: ${own.length}`);
    assert.ok(own.every((m) => m.acc === 'admin'));

    // У каждого метода — раздел с названием, доступ из известных, таблицы — списками имён.
    const access = new Set(['public', 'session', 'employee', 'perm', 'admin']);
    for (const m of api.methods) {
      assert.ok(api.sections[m.sec], `нет названия раздела ${m.sec} (${m.id})`);
      assert.ok(access.has(m.acc), `неизвестный доступ ${m.acc} (${m.id})`);
      assert.ok(Array.isArray(m.r) && Array.isArray(m.w), m.id);
      // Адрес — как требует схема ApiDocs (packages/shared): иначе сайт не прочитает снимок целиком и
      // покажет «нет данных». Адрес из составной константы скрипт не разбирает (этап 5 плана 29.11).
      assert.match(
        `${m.m} ${m.p}`,
        /^(GET|POST|PUT|PATCH|DELETE) \/[\w\-{}/.:]*$/,
        `адрес метода: ${m.id}`,
      );
      if (m.acc === 'perm') assert.ok(m.perm.length > 0, `метод с правом без прав: ${m.id}`);
    }

    // Раздел модуля, которого ещё нет в скрипте прототипа, берёт название продукта.
    const tokens = api.methods.find((m) => m.id === 'GET /admin/dm/tokens');
    assert.ok(tokens, 'в снимке нет GET /admin/dm/tokens');
    assert.equal(api.sections[tokens.sec], 'Витрина данных');

    const schema = JSON.parse(readFileSync(path.join(dir, 'schema.json'), 'utf8'));
    assert.ok(schema.tables.length > 50);
    assert.ok(schema.tables.some((t) => t.name === 'users' && t.ru));

    // Перед этим местом сайт встраивает данные страницы (schemaPageHtml в packages/api).
    const page = readFileSync(path.join(dir, 'page.html'), 'utf8');
    assert.ok(page.includes("<script>\n'use strict';"), 'в странице схемы нет начала скрипта');
    assert.ok(page.includes('window.TDX_IN'), 'страница схемы не читает встроенные данные');
    // Страница работает без сети: внешних скриптов, стилей и запросов в ней нет.
    assert.doesNotMatch(page, /<script[^>]+src=|<link[^>]+href=["']https?:/i);
    // Холст «Схема связей» прототипа v170: таблицы, значения и функции открывает окнами программы
    // (сообщения {table|enum|fn|tab}, доработки 29.11.2026, блок 1).
    assert.equal(
      page,
      readFileSync(new URL('../spec/prototype/db/index.html', import.meta.url), 'utf8'),
      'страница схемы не из spec/prototype/db/index.html',
    );
    assert.ok(page.includes('table:'), 'холст не просит открыть окно таблицы');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('названия разделов продукта только дополняют скрипт прототипа', () => {
  const api = { meta: {}, sections: { admin: 'Админка', datamart: 'Из прототипа' } };
  const out = withProductSections(api);
  assert.equal(out.sections.datamart, 'Из прототипа');
  assert.equal(out.sections.admin, 'Админка');
  assert.equal(withProductSections({ sections: {} }).sections.datamart, 'Витрина данных');
});

test('версия: коммит и дата из git, без git — из переменной сборки и сегодня', () => {
  const v = sourceVersion({});
  assert.match(v.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(v.commit, /^([0-9a-f]{7,40})?$/);
  // Сборка образа Docker: папки .git нет, коммит приходит переменной сборки.
  const dir = mkdtempSync(path.join(tmpdir(), 'techdocs-nogit-'));
  try {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    assert.equal(sourceVersion({ SOURCE_COMMIT: sha }, dir).commit, '0123456');
    assert.equal(sourceVersion({ GITHUB_SHA: sha }, dir).commit, '0123456');
    assert.equal(sourceVersion({ SOURCE_COMMIT: 'main; rm -rf' }, dir).commit, '');
    assert.equal(sourceVersion({}, dir).commit, '');
    assert.match(sourceVersion({}, dir).date, /^\d{4}-\d{2}-\d{2}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
