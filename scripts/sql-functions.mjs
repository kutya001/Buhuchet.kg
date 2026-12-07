#!/usr/bin/env node
// Реестр функций базы (аудит 06.12, Н-77; docs/decisions.md п. Ф-16): какие функции SQL есть после всех
// миграций, в какой миграции их последнее определение, модуль-владелец, повышенные права
// (`SECURITY DEFINER`), сверка с контекстом входа (Н-58) и тесты, которые их зовут.
//   node scripts/sql-functions.mjs --write  — пересобрать docs/sql-functions.md;
//   node scripts/sql-functions.mjs --check  — реестр совпадает с миграциями (входит в pnpm test:scripts).
// Новая функция с новым началом имени — строка в MODULE_RULES; правило — в packages/domain, в SQL только
// то, что требует узкого обхода RLS (docs/architecture.md, «Где класть новый код»).

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Модуль-владелец по началу имени функции; первое совпадение. */
export const MODULE_RULES = [
  [
    /^app\.(current_org_id|current_user_id|current_user_created_at|org_ids|is_platform_admin|history_actor_allowed|revoke_api_roles)$/,
    'общее: RLS и роли',
  ],
  [/^app\.rate_limit_/, 'общее: пределы попыток'],
  [/^app\.(maintenance_until|job_org_times)$/, 'общее: выпуск и расписание'],
  [/^app\.(auth_|password_|session_log_sync$|login_lock_stats$)/, 'auth'],
  [
    /^app\.admin_(dict|calendar|benefit|avg_wage|ip_self_rate|law_|report_type_counts|mark_gns)/,
    'platform-dicts',
  ],
  [/^app\.(admin_|platform_alert|platform_notice)/, 'admin'],
  [/^app\.law_/, 'platform-dicts'],
  [/^app\.dict_change_requests_/, 'dicts'],
  [/^app\.request_/, 'requests'],
  [/^app\.contractor_(page_|pay_claim|sent_file|telegram_)/, 'contractor-page'],
  [/^app\.contractor_/, 'contractors'],
  [/^app\.money_/, 'money'],
  [/^app\.projects_/, 'projects'],
  [/^app\.task_/, 'tasks'],
  [/^app\.(file_|storage_|org_bytes_used$|org_usage$)/, 'files'],
  [/^app\.lead_/, 'admin: заявки'],
  [/^app\.(telegram_|bell_)/, 'telegram'],
  [/^app\.video_/, 'kb'],
  [/^app\.subscription/, 'admin: подписки'],
  [/^(app\.dm_|dm\.)/, 'datamart'],
];

const CREATE = /create\s+(?:or\s+replace\s+)?function\s+([a-z_]+)\.([a-z0-9_]+)\s*\(/gi;
const DROP = /drop\s+function\s+(?:if\s+exists\s+)?([a-z_]+)\.([a-z0-9_]+)/gi;

/** Тело определения от `create … function` до конца оператора (`$$ … $$` или `$fn$ … $fn$`). */
function definitionAt(text, start) {
  const rest = text.slice(start);
  const tag = /\$[a-z_]*\$/i.exec(rest);
  if (!tag) return rest.slice(0, 2000);
  const close = rest.indexOf(tag[0], tag.index + tag[0].length);
  const end = close < 0 ? rest.length : rest.indexOf(';', close);
  return rest.slice(0, end < 0 ? rest.length : end);
}

/** Функции после всех миграций: имя → { migration, definer, guard }. */
export function functionsFromMigrations(files) {
  const live = new Map();
  for (const { name, text } of files) {
    const events = [];
    for (const m of text.matchAll(CREATE))
      events.push({ at: m.index, kind: 'create', fn: `${m[1]}.${m[2]}`.toLowerCase() });
    for (const m of text.matchAll(DROP))
      events.push({ at: m.index, kind: 'drop', fn: `${m[1]}.${m[2]}`.toLowerCase() });
    events.sort((a, b) => a.at - b.at);
    for (const e of events) {
      if (e.kind === 'drop') {
        live.delete(e.fn);
        continue;
      }
      const def = definitionAt(text, e.at);
      live.set(e.fn, {
        migration: name.replace(/\.sql$/, ''),
        definer: /security\s+definer/i.test(def),
        guard: /app\.current_(org|user)_id\(\)/i.test(def),
      });
    }
  }
  return live;
}

export function moduleOf(fn) {
  return MODULE_RULES.find(([re]) => re.test(fn))?.[1] ?? null;
}

/** Таблица реестра (Markdown). `tests` — имя функции → файлы тестов, где она названа. */
export function renderRegistry(live, tests) {
  const rows = [...live.entries()]
    .map(([fn, f]) => ({ fn, ...f, module: moduleOf(fn) ?? '—', tests: tests.get(fn) ?? [] }))
    .sort((a, b) => a.module.localeCompare(b.module, 'ru') || a.fn.localeCompare(b.fn));
  const definer = rows.filter((r) => r.definer);
  const noGuard = definer.filter((r) => !r.guard).length;
  const noTest = rows.filter((r) => !r.tests.length).length;
  const out = [
    '# Реестр функций базы',
    '',
    'Собран `node scripts/sql-functions.mjs --write` из `packages/db/migrations` (аудит 06.12, Н-77; `docs/decisions.md` п. Ф-16) — руками не правится; проверка, что реестр не отстал, — `pnpm test:scripts`. Модуль — по началу имени (`MODULE_RULES` скрипта). Новую логику класть в `packages/domain`; в SQL — только узкий обход RLS. Новая функция с повышенными правами сверяет параметр с контекстом входа (скилл `db-migration`, п. 3а; Н-58).',
    '',
    `Функций: ${rows.length}; с повышенными правами (SECURITY DEFINER): ${definer.length}, из них без обращения к контексту входа (\`app.current_org_id()\` / \`app.current_user_id()\`): ${noGuard} — вход, бот, расписание или справочники платформы, где сверять не с чем, либо проверка в коде сайта; без теста, который зовёт функцию по имени: ${noTest} (их проверяют тесты методов API, которые функцию используют).`,
    '',
    '| Функция | Модуль | Последнее определение | Права | Контекст | Тесты |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| \`${r.fn}\` | ${r.module} | ${r.migration} | ${r.definer ? 'definer' : 'invoker'} | ${r.definer ? (r.guard ? 'да' : 'нет') : '—'} | ${r.tests.length ? r.tests.map((t) => `\`${t}\``).join(', ') : 'нет'} |`,
    ),
    '',
  ];
  return out.join('\n');
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(root, 'packages/db/migrations');
export const REGISTRY = path.join(root, 'docs/sql-functions.md');

export function readMigrations() {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, text: readFileSync(path.join(MIGRATIONS, name), 'utf8') }));
}

/** Файлы тестов, где функция названа по имени (без схемы — так её зовут и в `sql\`…\``). */
export function testsOf(live) {
  const out = new Map();
  for (const fn of live.keys()) {
    const bare = fn.split('.')[1];
    let files;
    try {
      files = execFileSync(
        'git',
        ['grep', '-lw', bare, '--', '*.test.ts', '*.test.mjs', 'e2e/*.ts'],
        {
          cwd: root,
          encoding: 'utf8',
        },
      )
        .split('\n')
        .filter(Boolean);
    } catch {
      files = [];
    }
    out.set(fn, files.slice(0, 3));
  }
  return out;
}

/**
 * Что сверяет `--check`: функции, модули, миграции и права. Столбец «Тесты» и строка счёта — справка:
 * новый тест, назвавший функцию, не должен ронять чужой PR.
 */
export function comparable(text) {
  return text
    .split('\n')
    .filter((l) => !l.startsWith('Функций: '))
    .map((l) => (l.startsWith('| `') ? l.replace(/\|[^|]*\|\s*$/, '|') : l))
    .join('\n');
}

export function buildRegistry() {
  const live = functionsFromMigrations(readMigrations());
  return { live, text: renderRegistry(live, testsOf(live)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { live, text } = buildRegistry();
  const unowned = [...live.keys()].filter((fn) => !moduleOf(fn));
  if (unowned.length) {
    console.error(
      `Нет модуля-владельца (MODULE_RULES в scripts/sql-functions.mjs): ${unowned.join(', ')}`,
    );
    process.exit(1);
  }
  if (process.argv.includes('--write')) {
    writeFileSync(REGISTRY, text);
    console.log(`docs/sql-functions.md: ${live.size} функций.`);
  } else if (process.argv.includes('--check')) {
    if (comparable(readFileSync(REGISTRY, 'utf8')) !== comparable(text)) {
      console.error(
        'docs/sql-functions.md отстал от миграций: node scripts/sql-functions.mjs --write',
      );
      process.exit(1);
    }
    console.log(`docs/sql-functions.md: ${live.size} функций, реестр совпадает с миграциями.`);
  }
}
